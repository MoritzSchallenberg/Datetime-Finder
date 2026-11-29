// Supabase Edge Function: verschickt vorgemerkte Benachrichtigungen per E-Mail.
//
// Auslöser:
//  * Database Webhook auf INSERT in public.notifications (empfohlen), und/oder
//  * Aufruf aus dem Verwaltungsbereich ("E-Mail erneut senden").
//
// Versand über die HTTP-API von Resend (kostenloser Tarif reicht).
// Benötigte Secrets (supabase secrets set ...):
//   RESEND_API_KEY, MAIL_FROM, NOTIFY_EMAIL_TO, optional ADMIN_URL
// SUPABASE_URL und SUPABASE_SERVICE_ROLE_KEY stellt Supabase automatisch bereit.
//
// Status: 'sent' wird nur gesetzt, wenn der Mailanbieter die Nachricht
// ausdrücklich angenommen hat (HTTP 2xx mit Nachrichten-ID).

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const MAIL_FROM = Deno.env.get("MAIL_FROM") ?? "";
const NOTIFY_EMAIL_TO = Deno.env.get("NOTIFY_EMAIL_TO") ?? "";
const ADMIN_URL = Deno.env.get("ADMIN_URL") ?? "";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

type Notification = { id: number; title: string; body: string };

async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`${fn}: HTTP ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function sendMail(n: Notification): Promise<void> {
  const text = `${n.body}\n\n${ADMIN_URL ? `Verwaltung: ${ADMIN_URL}\n` : ""}`;
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: MAIL_FROM, to: [NOTIFY_EMAIL_TO], subject: n.title, text }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data?.id) {
    throw new Error(`Mailanbieter: HTTP ${res.status} ${data?.message ?? ""}`.trim());
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405, headers: cors });

  if (!RESEND_API_KEY || !MAIL_FROM || !NOTIFY_EMAIL_TO) {
    // Nichts beanspruchen: Benachrichtigungen bleiben 'pending' und es wird
    // nichts als versendet markiert.
    return Response.json({ ok: false, error: "E-Mail-Versand nicht konfiguriert." }, { status: 503, headers: cors });
  }

  let id: number | null = null;
  try {
    const body = await req.json();
    // Database Webhook liefert { type, table, record }, der Verwaltungsbereich { notification_id }.
    id = Number(body?.record?.id ?? body?.notification_id ?? 0) || null;
  } catch {
    id = null;
  }

  const claimed: Notification[] = (await rpc("email_claim", { p_id: id })) ?? [];
  const results: { id: number; ok: boolean }[] = [];
  for (const n of claimed) {
    try {
      await sendMail(n);
      await rpc("email_finish", { p_id: n.id, p_ok: true, p_error: "" });
      results.push({ id: n.id, ok: true });
    } catch (e) {
      await rpc("email_finish", { p_id: n.id, p_ok: false, p_error: String((e as Error).message ?? e) });
      results.push({ id: n.id, ok: false });
    }
  }
  return Response.json({ ok: true, results }, { headers: cors });
});
