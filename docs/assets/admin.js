// Verwaltungsbereich. Zugriff serverseitig geschützt: Supabase-Anmeldung +
// Prüfung gegen admin_users in jeder admin_*-Funktion.
(function () {
  "use strict";
  const { h, clear, cfg, icon, ICONS, CATEGORIES, fmtDate, fmtRange, fmtStamp, localParts, ApiError } = DT;
  const root = document.getElementById("root");
  const toastEl = document.getElementById("toast");
  const SESSION_KEY = "datetool-admin-session";
  const DEMO_KEY = "datetool-admin-demo";

  const A = { data: null, demo: localStorage.getItem(DEMO_KEY) === "1", open: {}, busy: false };

  // ---------- Anmeldung (Supabase Auth, Passwort) ----------
  function loadSession() { try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null"); } catch (e) { return null; } }
  function storeSession(s) {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      access_token: s.access_token, refresh_token: s.refresh_token,
      expires_at: Math.floor(Date.now() / 1000) + (s.expires_in || 3600),
    }));
  }
  async function authCall(path, body, token) {
    let res;
    try {
      res = await fetch(`${cfg.supabaseUrl}/auth/v1/${path}`, {
        method: "POST",
        headers: { apikey: cfg.supabaseAnonKey, "Content-Type": "application/json", Authorization: `Bearer ${token || cfg.supabaseAnonKey}` },
        body: JSON.stringify(body || {}),
      });
    } catch (e) { throw new ApiError("network", "Keine Verbindung. Bitte erneut versuchen."); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError("auth", res.status === 400 ? "E-Mail oder Passwort falsch." : "Anmeldung fehlgeschlagen.");
    return data;
  }
  async function accessToken() {
    const s = loadSession();
    if (!s) return null;
    if (s.expires_at - 60 > Date.now() / 1000) return s.access_token;
    try {
      const fresh = await authCall("token?grant_type=refresh_token", { refresh_token: s.refresh_token });
      storeSession(fresh);
      return fresh.access_token;
    } catch (e) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
  }
  async function call(fn, args) {
    const t = await accessToken();
    if (!t) { renderLogin("Bitte erneut anmelden."); throw new ApiError("auth", "Bitte erneut anmelden."); }
    try {
      return await DT.rpc(fn, args, t);
    } catch (e) {
      if (e.code === "auth" || e.code === "forbidden") renderLogin(e.message);
      throw e;
    }
  }
  async function logout() {
    const s = loadSession();
    if (s) authCall("logout", {}, s.access_token).catch(() => {});
    localStorage.removeItem(SESSION_KEY);
    A.data = null;
    renderLogin();
  }

  // ---------- UI-Helfer ----------
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.textContent = ""; }, 5000);
  }
  async function act(fn, okMsg) {
    if (A.busy) return;
    A.busy = true;
    try {
      const r = await fn();
      if (okMsg) toast(typeof okMsg === "function" ? okMsg(r) : okMsg);
      A.open = {};
      await refresh(true);
      return r;
    } catch (e) {
      toast(e.message || "Fehler");
    } finally { A.busy = false; }
  }
  const input = (name, label, attrs = {}) => h("div", { class: "field" },
    h("label", { for: name }, label), h("input", { id: name, name, ...attrs }));
  const val = (form, name) => (form.elements[name] ? form.elements[name].value : "");
  const actName = (id) => ((A.data.activities.find((a) => a.id === id) || {}).name || "?");
  const guest = () => A.data.settings.guest_name;
  const hostN = () => A.data.settings.host_name;

  // ---------- Login ----------
  function renderLogin(msg) {
    clear(root);
    document.title = "Verwaltung – Termin finden";
    if (!DT.configured()) {
      root.append(h("h1", {}, "Verwaltung"), h("p", { class: "callout" }, "Supabase-Daten fehlen in assets/config.js."));
      return;
    }
    const form = h("form", { class: "panel", onsubmit: async (e) => {
      e.preventDefault();
      const btn = form.querySelector("button");
      btn.disabled = true; btn.textContent = "Anmelden …";
      try {
        const s = await authCall("token?grant_type=password", { email: val(form, "email"), password: val(form, "password") });
        storeSession(s);
        await boot();
      } catch (err) {
        err_.textContent = err.message; btn.disabled = false; btn.textContent = "Anmelden";
      }
    } },
      input("email", "E-Mail", { type: "email", autocomplete: "username", required: true }),
      input("password", "Passwort", { type: "password", autocomplete: "current-password", required: true }),
      h("p", { class: "field-error", role: "alert" }),
      h("button", { class: "btn primary", type: "submit" }, "Anmelden"));
    const err_ = form.querySelector(".field-error");
    if (msg) err_.textContent = msg;
    root.append(h("h1", {}, "Verwaltung"), form);
  }

  // ---------- Dashboard ----------
  const SECTIONS = ["notifs", "invite", "status", "activities", "settings"];
  function renderShell() {
    clear(root);
    const demoToggle = h("label", { class: "check" },
      h("input", { type: "checkbox", checked: A.demo, onchange: (e) => {
        A.demo = e.target.checked; localStorage.setItem(DEMO_KEY, A.demo ? "1" : "0"); A.open = {}; refresh(true);
      } }), "Demomodus");
    DT.append(root, [
      h("div", { class: "admin-head" }, h("h1", {}, "Verwaltung"),
        h("div", { class: "btns" }, demoToggle, h("button", { class: "btn small", type: "button", onclick: logout }, "Abmelden"))),
      A.demo ? h("p", { class: "callout" }, "DEMOMODUS: Du siehst die Demo-Einladung mit fiktiven Zeiten. Echte Daten sind getrennt.") : null,
      h("nav", { class: "nav", "aria-label": "Bereiche" },
        [["notifs", "Benachrichtigungen"], ["invite", "Einladung"], ["status", "Laras Wünsche"], ["activities", "Aktivitäten"], ["settings", "Einstellungen"]]
          .map(([id, t]) => h("a", { href: "#" + id }, t))),
      SECTIONS.map((id) => h("section", { class: "panel", id, "aria-live": id === "notifs" ? "polite" : null }))]);
  }

  async function refresh(all) {
    try {
      A.data = await call("admin_overview", { p_demo: A.demo });
    } catch (e) {
      if (e.code !== "auth" && e.code !== "forbidden") toast(e.message);
      return;
    }
    if (!document.getElementById("notifs")) renderShell();
    document.title = (A.data.unread ? `(${A.data.unread}) ` : "") + "Verwaltung – Termin finden";
    mount("notifs", notifSection());
    if (all || !isBusy("status")) mount("status", statusSection());
    if (all) {
      mount("invite", inviteSection());
      mount("activities", activitySection());
      mount("settings", settingsSection());
    }
  }
  function isBusy(id) {
    const el = document.getElementById(id);
    return el && (el.contains(document.activeElement) && document.activeElement !== document.body || el.querySelector(".inline-form"));
  }
  function mount(id, content) {
    const el = document.getElementById(id);
    if (!el) return;
    clear(el).append(content);
  }

  // ----- Benachrichtigungen -----
  const EMAIL_LABEL = {
    not_configured: "E-Mail: nicht eingerichtet – keine externe Nachricht verschickt",
    pending: "E-Mail: wartet auf Versand",
    sending: "E-Mail: wird gesendet …",
    sent: "E-Mail: vom Mailanbieter angenommen",
    failed: "E-Mail: Versand fehlgeschlagen",
  };
  function notifSection() {
    const d = A.data;
    const frag = h("div", {}, h("div", { class: "item-head" },
      h("h2", {}, "Benachrichtigungen", d.unread ? h("span", { class: "badge new" }, ` ${d.unread} neu`) : null),
      d.unread ? h("button", { class: "btn small", type: "button", onclick: () => act(() => call("admin_mark_read", { p_ids: null })) }, "Alle als gelesen markieren") : null));
    if (!d.notifications.length) { frag.append(h("p", { class: "hint" }, "Noch keine Benachrichtigungen.")); return frag; }
    for (const n of d.notifications.slice(0, 15)) {
      const canSend = d.settings.email_enabled && n.email_status !== "sent" && n.email_status !== "sending";
      frag.append(h("div", { class: "item" + (n.read ? "" : " unread") },
        h("div", { class: "item-head" }, h("strong", {}, n.title), h("span", { class: "meta" }, fmtStamp(n.created_at))),
        h("p", {}, n.body),
        h("p", { class: "email " + n.email_status }, EMAIL_LABEL[n.email_status] || n.email_status,
          n.email_status === "failed" && n.email_error ? ` (${n.email_error})` : "",
          n.email_attempts ? ` · Versuche: ${n.email_attempts}` : ""),
        h("div", { class: "btns" },
          canSend ? h("button", { class: "btn small", type: "button", onclick: () => resendEmail(n.id) }, n.email_status === "failed" ? "Erneut senden" : "Jetzt senden") : null,
          !n.read ? h("button", { class: "btn small", type: "button", onclick: () => act(() => call("admin_mark_read", { p_ids: [n.id] })) }, "Gelesen") : null)));
    }
    return frag;
  }
  async function resendEmail(id) {
    await act(async () => {
      await call("admin_requeue_email", { p_id: id });
      const t = await accessToken();
      try {
        const res = await fetch(`${cfg.supabaseUrl}/functions/v1/notify-email`, {
          method: "POST",
          headers: { apikey: cfg.supabaseAnonKey, Authorization: `Bearer ${t}`, "Content-Type": "application/json" },
          body: JSON.stringify({ notification_id: id }),
        });
        if (!res.ok) throw new Error();
      } catch (e) {
        throw new ApiError("email", "Versand konnte nicht gestartet werden. Status bleibt „wartet auf Versand“.");
      }
    }, "Versand angestoßen – der Status zeigt das Ergebnis.");
  }

  // ----- Einladung -----
  function guestLink(token) {
    const base = location.origin + location.pathname.replace(/admin\.html$/, "");
    return `${base}#${token}`;
  }
  function previewLink() {
    const base = location.origin + location.pathname.replace(/admin\.html$/, "");
    return `${base}index.html?vorschau${A.demo ? "=demo" : ""}`;
  }
  function inviteSection() {
    const inv = A.data.invitation;
    const frag = h("div", {}, h("div", { class: "item-head" }, h("h2", {}, `Einladung für ${guest()}`),
      h("a", { class: "btn small", href: previewLink(), target: "_blank", rel: "noopener" }, icon("sparkle", "tiny"), " Vorschau ansehen")),
      h("p", { class: "hint" }, `Die Vorschau zeigt, wie ${guest()} die Einladung mit dem aktuellen Katalog und den Freigaben sieht. Dort wird nichts gespeichert oder gesendet.`));
    if (!inv) {
      frag.append(h("p", { class: "hint" }, "Noch keine Einladung vorhanden."),
        h("button", { class: "btn primary", type: "button", onclick: () => act(() => call("admin_create_invitation", { p_demo: A.demo }), "Einladung erstellt.") }, "Einladung erstellen"));
      return frag;
    }
    const active = inv.status === "active";
    frag.append(h("p", {}, "Status: ", h("span", { class: "badge" + (active ? "" : " off") }, active ? "aktiv" : "deaktiviert")));
    if (inv.token) {
      const link = guestLink(inv.token);
      const field = h("input", { type: "text", readonly: true, value: link, "aria-label": "Persönlicher Link" });
      frag.append(h("div", { class: "linkbox" }, field,
        h("button", { class: "btn primary", type: "button", onclick: async () => {
          try { await navigator.clipboard.writeText(link); toast("Link kopiert."); }
          catch (e) { field.select(); document.execCommand("copy"); toast("Link kopiert."); }
        } }, "Link kopieren")));
    } else {
      frag.append(h("p", { class: "callout" }, "Kein gültiger Link. Erzeuge einen neuen."));
    }
    frag.append(h("div", { class: "btns left" },
      h("button", { class: "btn small", type: "button", onclick: () => {
        if (confirm("Neuen Link erzeugen? Der bisherige Link funktioniert dann nicht mehr. Laras Angaben bleiben erhalten.")) act(() => call("admin_replace_link", { p_demo: A.demo }), "Neuer Link erzeugt. Bitte erneut kopieren.");
      } }, "Neuen Link erzeugen"),
      h("button", { class: "btn small", type: "button", onclick: () =>
        act(() => call("admin_set_invitation_status", { p_demo: A.demo, p_status: active ? "disabled" : "active" }), active ? "Einladung deaktiviert." : "Einladung aktiviert.") },
        active ? "Deaktivieren" : "Aktivieren"),
      h("button", { class: "btn small danger", type: "button", onclick: () => {
        if (confirm("Einladung zurücksetzen? Laras Zeiten und Wünsche werden gelöscht, ein festgelegtes Treffen wird aufgehoben.")) act(() => call("admin_reset_invitation", { p_demo: A.demo }), "Einladung zurückgesetzt.");
      } }, "Zurücksetzen")));
    if (inv.guest_notice) frag.append(h("p", { class: "hint" }, `Hinweis, den ${guest()} gerade sieht: „${inv.guest_notice}“`));

    // Freigaben für saisonale / veranstaltungsabhängige Aktivitäten
    const needs = A.data.activities.filter((a) => a.requires_release);
    const released = new Set(inv.released_activity_ids || []);
    const form = h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      const ids = [...form.querySelectorAll("input[name=rel]:checked")].map((x) => Number(x.value));
      act(() => call("admin_set_released", { p_demo: A.demo, p_ids: ids }), "Freigaben gespeichert.");
    } },
      h("h3", {}, "Freigaben für diese Einladung"),
      h("p", { class: "hint" }, `Diese Aktivitäten hängen von Saison oder Veranstaltung ab. ${guest()} sieht sie nur, wenn du sie hier freigibst. Termine, Preise oder Reservierungen prüfst du selbst.`),
      needs.length ? h("div", { class: "checks" }, needs.map((a) => h("label", { class: "check" },
        h("input", { type: "checkbox", name: "rel", value: String(a.id), checked: released.has(a.id) }),
        `${a.name}${a.active ? "" : " (deaktiviert)"}${a.available_from || a.available_until ? ` · ${seasonText(a)}` : ""}`)))
        : h("p", { class: "sub" }, "Keine Aktivität braucht gerade eine Freigabe. Das stellst du bei der Aktivität ein."),
      needs.length ? h("div", { class: "btns left" }, h("button", { class: "btn small primary", type: "submit" }, "Freigaben speichern")) : null);
    frag.append(form);
    return frag;
  }
  function seasonText(a) {
    const f = (ds) => ds ? `${Number(ds.slice(8, 10))}.${ds.slice(5, 7)}.${ds.slice(0, 4)}` : "";
    if (a.available_from && a.available_until) return `${f(a.available_from)}–${f(a.available_until)}`;
    if (a.available_from) return `ab ${f(a.available_from)}`;
    if (a.available_until) return `bis ${f(a.available_until)}`;
    return "";
  }

  // ----- Laras Zeiten und Wünsche -----
  function statusSection() {
    const d = A.data;
    const frag = h("div", {}, h("h2", {}, `${guest()}s Zeiten und Wünsche`));
    if (!d.invitation) { frag.append(h("p", { class: "hint" }, "Noch keine Einladung.")); return frag; }

    if (d.meeting) frag.append(meetingBlock(d.meeting));

    const hostOpen = d.proposals.filter((p) => p.direction === "host" && p.status === "open");
    for (const p of hostOpen) {
      frag.append(h("div", { class: "item" }, h("strong", {}, `Wartet auf ${guest()}s Zustimmung: `),
        `${p.activity_name}, ${fmtDate(p.start)}, ${fmtRange(p.start, p.end)}`, p.location ? `, ${p.location}` : ""));
    }

    const av = d.availability || { windows: [] };
    const upcoming = av.windows.filter((w) => !w.past);
    if (!av.updated_at) {
      frag.append(h("p", { class: "hint" }, `${guest()} hat noch nichts geschickt. Schick ihr den Link aus „Einladung“.`));
    } else {
      frag.append(h("p", { class: "meta" }, `Zuletzt aktualisiert: ${fmtStamp(av.updated_at)}`, av.version > 1 ? ` · aktualisierte Antwort (Version ${av.version})` : ""));
      if (av.message) frag.append(h("p", {}, icon("message", "tiny"), " Nachricht: ", h("em", {}, `„${av.message}“`)));
      if (av.drink_wish) frag.append(h("p", {}, h("span", { class: "badge" }, icon("drink", "tiny"), " Danach gern noch etwas trinken")));
      if (!d.meeting) frag.append(h("p", { class: "hint" }, `Wähle eine Zeit aus und lege das Treffen fest. ${guest()} sieht es danach sofort auf ihrer Seite.`));
      if (!upcoming.length) frag.append(h("p", { class: "callout" }, `Alle Zeiten von ${guest()} liegen in der Vergangenheit.`));
      for (const w of upcoming) frag.append(windowBlock(w, !d.meeting));
      const past = av.windows.filter((w) => w.past);
      if (past.length) frag.append(h("details", {}, h("summary", {}, `Vergangene Zeiten (${past.length})`),
        past.map((w) => h("p", { class: "meta" }, `${fmtDate(w.start)}, ${w.local_start}–${w.local_end} Uhr · ${wishText(w)}`))));
    }

    const done = d.proposals.filter((p) => p.status !== "open");
    if (done.length || d.past_meetings.length) {
      frag.append(h("details", {}, h("summary", {}, "Verlauf"),
        done.map((p) => h("p", { class: "meta" }, `${p.direction === "guest" ? "Vorschlag von " + guest() : "Dein Vorschlag"}: ${p.activity_name}, ${fmtStamp(p.start)} – ${({ accepted: "angenommen", rejected: "abgelehnt", withdrawn: "geschlossen" })[p.status]}`)),
        d.past_meetings.map((m) => h("p", { class: "meta" }, `Aufgehoben: ${m.activity_name}, ${fmtStamp(m.start)}`))));
    }
    frag.append(h("div", { class: "btns" }, h("button", { class: "btn small", type: "button", onclick: () => {
      if (confirm(`Neue Abstimmung eröffnen? Ein festgelegtes Treffen wird aufgehoben und ${guest()}s Zeiten werden gelöscht. Sie trägt dann neu ein.`)) act(() => call("admin_new_round", { p_demo: A.demo }), "Neue Abstimmung eröffnet.");
    } }, "Neue Abstimmung eröffnen")));
    return frag;
  }

  function wishText(w) {
    const parts = [];
    if (w.mode === "open") parts.push("offen für alles");
    if (w.mode === "surprise") parts.push(w.wishes.length ? "Überraschung aus den Wünschen" : "Überrasch mich");
    for (const x of w.wishes) parts.push((x.favorite ? "★ " : "") + x.name);
    if (w.custom_text) parts.push("Idee: " + w.custom_text);
    return parts.join(", ") || "–";
  }
  function addMinutes(hhmm, mins) {
    const [hh, mm] = hhmm.split(":").map(Number);
    const t = Math.min(hh * 60 + mm + mins, 24 * 60);
    return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
  }
  const toMin = (hhmm) => { const [hh, mm] = hhmm.split(":").map(Number); return hh * 60 + mm; };
  const timeInput = (t) => (t === "24:00" ? "23:59" : t);

  // Was passt wirklich? Dauer gegen Fenster, Freigabe/Aktiv/Saison.
  function fitRows(w) {
    if (w.mode === "surprise" && !w.wishes.length || w.mode === "open") {
      const cand = A.data.activities.filter((a) => a.active && (!a.requires_release || (A.data.invitation.released_activity_ids || []).includes(a.id))
        && (!a.available_from || w.local_date >= a.available_from) && (!a.available_until || w.local_date <= a.available_until));
      return cand.map((a) => ({ id: a.id, name: a.name, icon: a.icon, duration_min: a.duration_min, location: a.location, favorite: false,
        fits: !a.duration_min || a.duration_min <= w.minutes, offered: true, candidate: true }));
    }
    return w.wishes;
  }
  function fitTable(w) {
    const rows = fitRows(w);
    if (!rows.length) return null;
    const candidates = rows.some((r) => r.candidate);
    const shown = candidates ? rows.filter((r) => r.fits) : rows;
    return h("details", { open: !candidates },
      h("summary", {}, candidates ? `Infrage kommen (${shown.length} passen in ${w.minutes} Min.)` : `Passt das? (${rows.filter((r) => r.fits && r.offered).length} von ${rows.length})`),
      h("table", { class: "fit" },
        h("thead", {}, h("tr", {}, h("th", {}, "Aktivität"), h("th", {}, "Dauer"), h("th", {}, "Ergebnis"))),
        h("tbody", {}, shown.map((r) => h("tr", {},
          h("td", {}, r.favorite ? "★ " : "", r.name),
          h("td", {}, r.duration_min ? `ca. ${r.duration_min} Min.` : "offen"),
          h("td", { class: r.fits && r.offered ? "ok" : "no" },
            !r.offered ? "✕ nicht freigegeben/aktiv" : r.fits ? "✓ passt" : `⚠ länger als ${w.minutes} Min.`))))));
  }

  function windowBlock(w, canConfirm) {
    const key = "w" + w.id;
    const tags = [];
    if (w.mode === "open") tags.push(h("span", { class: "badge" }, icon("open", "tiny"), " offen für alles"));
    if (w.mode === "surprise") tags.push(h("span", { class: "badge rose" }, icon("surprise", "tiny"), w.wishes.length ? " Überraschung aus den Wünschen" : " Überrasch mich"));
    for (const x of w.wishes) tags.push(h("span", { class: "badge" + (x.favorite ? " warn" : x.offered ? " rose" : " off") }, x.favorite ? "★ " : "", x.name, x.fits ? "" : " ⚠"));
    if (w.custom_text) tags.push(h("span", { class: "badge rose" }, icon("pencil", "tiny"), " ", w.custom_text));
    const box = h("div", { class: "item" },
      h("div", { class: "item-head" },
        h("strong", {}, `${fmtDate(w.start)}, ${w.local_start}–${w.local_end} Uhr`, h("span", { class: "meta" }, ` · ${w.minutes} Min.`)),
        canConfirm ? h("button", { class: "btn small primary", type: "button", onclick: () => { A.open[key] = !A.open[key]; mount("status", statusSection()); } }, A.open[key] ? "Schließen" : "Termin daraus machen …") : null),
      h("div", { class: "checks" }, tags),
      fitTable(w));
    if (canConfirm && A.open[key]) box.append(confirmForm(w));
    return box;
  }

  function confirmForm(w) {
    const rows = fitRows(w).filter((r) => r.fits && r.offered);
    const pick = rows.find((r) => r.favorite) || rows[0] || null;
    const name = pick ? pick.name : (w.custom_text || "");
    const pickDur = pick && pick.duration_min ? pick.duration_min : 120;
    const drinkMins = 30;
    // Ende = Beginn + Dauer (+ Zusatz), höchstens Laras Fensterende.
    const computeEnd = (start, mins) => { const end = addMinutes(start, mins); return toMin(end) > toMin(w.local_end) ? w.local_end : end; };
    const refreshEnd = () => {
      const a = A.data.activities.find((x) => x.name === val(form, "activity").trim());
      const dur = (a && a.duration_min) || pickDur;
      const extra = form.elements.drink && form.elements.drink.checked ? Number(val(form, "drinkmins")) || drinkMins : 0;
      form.elements.end.value = timeInput(computeEnd(val(form, "start"), dur + extra));
    };
    const form = h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      const nm = val(form, "activity").trim();
      const match = A.data.activities.find((a) => a.name === nm);
      const withDrink = form.elements.drink && form.elements.drink.checked;
      const dm = withDrink ? Number(val(form, "drinkmins")) || drinkMins : 0;
      act(() => call("admin_confirm_window", { p_window_id: w.id, p_date: w.local_date, p_start: val(form, "start"), p_end: val(form, "end"),
        p_activity_id: match ? match.id : null, p_activity_name: nm, p_location: val(form, "location"),
        p_host_note: val(form, "note"), p_addon_text: withDrink ? `Danach noch etwas trinken (ca. ${dm} Min.)` : "" }),
        `Treffen festgelegt. ${guest()} sieht es jetzt auf ihrer Seite.`);
    } },
      h("p", { class: "hint" }, `Innerhalb von ${w.local_start}–${w.local_end} Uhr hat ${guest()} Zeit. Das Ende (inklusive Zusatz) muss in dieser Zeit liegen.`),
      h("div", { class: "grid2" },
        input("start", "Beginn", { type: "time", value: w.local_start, min: w.local_start, required: true }),
        input("end", "Ende", { type: "time", value: timeInput(computeEnd(w.local_start, pickDur)), required: true })),
      input("activity", "Aktivität", { type: "text", value: name, list: "dl-w" + w.id, required: true, maxlength: "80", onchange: () => refreshEnd() }),
      activityDatalist("dl-w" + w.id),
      input("location", "Treffpunkt (optional)", { type: "text", value: (pick && pick.location) || "", maxlength: "200" }),
      input("note", `Kurze Nachricht an ${guest()} auf der Terminkarte (optional)`, { type: "text", maxlength: "300" }),
      A.data.availability && A.data.availability.drink_wish ? h("div", { class: "grid2" },
        h("label", { class: "check" }, h("input", { type: "checkbox", name: "drink", onchange: () => refreshEnd() }), `${guest()}s Wunsch einplanen: danach noch etwas trinken`),
        input("drinkmins", "Dauer des Zusatzes (Min.)", { type: "number", min: "10", max: "180", step: "5", value: String(drinkMins), onchange: () => refreshEnd() })) : null,
      h("p", { class: "hint small" }, "Das Ende passt sich an Aktivität und Zusatz an, bleibt aber in ihrer Zeit. Du kannst es auch selbst ändern."),
      h("div", { class: "btns left" }, h("button", { class: "btn small primary", type: "submit" }, "Treffen festlegen")));
    return form;
  }

  function meetingBlock(m) {
    const box = h("div", { class: "status success" },
      h("h3", {}, "Festgelegtes Treffen"),
      h("dl", {},
        h("dt", {}, "Datum"), h("dd", {}, fmtDate(m.start)),
        h("dt", {}, "Uhrzeit"), h("dd", {}, fmtRange(m.start, m.end)),
        h("dt", {}, "Aktivität"), h("dd", {}, m.activity_name),
        h("dt", {}, "Treffpunkt"), h("dd", {}, m.location || "noch offen"),
        m.addon_text ? [h("dt", {}, "Zusatz"), h("dd", {}, m.addon_text)] : null,
        m.host_note ? [h("dt", {}, "Deine Nachricht"), h("dd", {}, m.host_note)] : null,
        m.message ? [h("dt", {}, `Nachricht von ${guest()}`), h("dd", {}, m.message)] : null,
        h("dt", {}, "Version"), h("dd", {}, String(m.sequence)),
        m.change_note ? [h("dt", {}, "Hinweis"), h("dd", {}, m.change_note)] : null));
    const btns = h("div", { class: "btns" },
      h("button", { class: "btn small", type: "button", onclick: () => downloadMeeting(m) }, "Kalenderdatei"),
      h("button", { class: "btn small", type: "button", onclick: () => { A.open.change = !A.open.change; mount("status", statusSection()); } }, "Ändern"),
      h("button", { class: "btn small danger", type: "button", onclick: () => {
        if (confirm(`Treffen wirklich aufheben? ${guest()} sieht danach einen Hinweis und kann neu wählen.`)) act(() => call("admin_cancel_meeting", { p_demo: A.demo }), "Treffen aufgehoben.");
      } }, "Aufheben"));
    box.append(btns);
    if (A.open.change) box.append(changeForm(m));
    return box;
  }

  function downloadMeeting(m) {
    const s = A.data.settings;
    const desc = [`Treffen mit ${s.guest_name}: ${m.activity_name}.`, m.location ? `Treffpunkt: ${m.location}.` : "Treffpunkt stimmen wir noch ab.",
      s.extra_program ? `Danach: ${s.extra_program}.` : ""].filter(Boolean).join("\n");
    DT.downloadIcs(DT.buildIcs(m, { title: `${m.activity_name} mit ${s.guest_name}`, description: desc }), "treffen.ics");
  }

  function activityDatalist(id) {
    return h("datalist", { id }, A.data.activities.filter((a) => a.kind === "concrete").map((a) => h("option", { value: a.name })));
  }

  function changeForm(m) {
    const st = localParts(m.start), en = localParts(m.end);
    const form = h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      act(() => call("admin_change_meeting", { p_demo: A.demo, p_date: val(form, "date"), p_start: val(form, "start"), p_end: val(form, "end"), p_activity_name: val(form, "activity"), p_location: val(form, "location") }),
        (r) => r.mode === "proposal" ? `Als Vorschlag an ${guest()} gesendet. Der bisherige Termin gilt, bis sie zustimmt.` : `Treffpunkt geändert. ${guest()} sieht den Hinweis.`);
    } },
      h("p", { class: "hint" }, `Änderungen an Datum, Zeit oder Aktivität gehen als Vorschlag an ${guest()}. Eine reine Treffpunkt-Änderung gilt sofort und wird ihr angezeigt.`),
      h("div", { class: "row3" },
        input("date", "Datum", { type: "date", value: st.date, required: true }),
        input("start", "Beginn", { type: "time", value: st.time, required: true }),
        input("end", "Ende", { type: "time", value: en.time, required: true })),
      input("activity", "Aktivität", { type: "text", value: m.activity_name, list: "dl-change", required: true }), activityDatalist("dl-change"),
      input("location", "Treffpunkt", { type: "text", value: m.location }),
      h("div", { class: "btns" },
        h("button", { class: "btn small", type: "button", onclick: () => { A.open.change = false; mount("status", statusSection()); } }, "Abbrechen"),
        h("button", { class: "btn small primary", type: "submit" }, "Änderung speichern")));
    return form;
  }

  // ----- Aktivitäten (Katalog) -----
  const ACT_ICONS = ICONS.filter((n) => !["heart", "star", "calendar", "clock", "pin", "message"].includes(n));
  function activityForm(a) {
    const cats = new Set(a ? a.categories : []);
    const form = h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      const chosenIcon = form.querySelector("input[name=icon]:checked");
      act(() => call("admin_save_activity", { p_id: a ? a.id : null, p_name: val(form, "name"), p_description: val(form, "description"),
        p_icon: chosenIcon ? chosenIcon.value : "", p_duration_min: Number(val(form, "duration")) || null, p_location: val(form, "location"),
        p_categories: [...form.querySelectorAll("input[name=cat]:checked")].map((x) => x.value),
        p_requires_release: form.elements.release.checked, p_available_from: val(form, "from"), p_available_until: val(form, "until"),
        p_active: form.elements.active.checked }), "Aktivität gespeichert.");
    } },
      h("div", { class: "grid2" },
        input("name", "Name", { type: "text", value: a ? a.name : "", required: true, maxlength: "60" }),
        input("duration", "Ungefähre Dauer (Minuten, wird als „ca.“ angezeigt)", { type: "number", min: "5", max: "1440", step: "5", value: a ? a.duration_min : "", required: true })),
      input("description", "Kurzer Kartentext", { type: "text", value: a ? a.description : "", maxlength: "200" }),
      h("fieldset", { class: "field" }, h("legend", {}, "Symbol"),
        h("div", { class: "iconpick" }, ACT_ICONS.map((n) => h("label", { title: n },
          h("input", { type: "radio", name: "icon", value: n, class: "sr-input", checked: (a ? a.icon : "sparkle") === n }),
          h("span", { class: "act-ic" }, icon(n), h("span", { class: "sr-only" }, n)))))),
      h("fieldset", { class: "field" }, h("legend", {}, "Kategorien (für die Filter)"),
        h("div", { class: "checks" }, CATEGORIES.map(([k, label]) => h("label", { class: "check" },
          h("input", { type: "checkbox", name: "cat", value: k, checked: cats.has(k) }), label)))),
      input("location", "Treffpunkt (optional, nur wenn wirklich bekannt)", { type: "text", value: a ? a.location : "", maxlength: "200" }),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "release", checked: a ? a.requires_release : false }),
        "Saisonal/veranstaltungsabhängig: nur nach Freigabe in der Einladung anbieten"),
      h("div", { class: "grid2" },
        input("from", "Nur anbieten ab (optional)", { type: "date", value: a ? a.available_from : "" }),
        input("until", "Nur anbieten bis (optional)", { type: "date", value: a ? a.available_until : "" })),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "active", checked: a ? a.active : true }), "Aktiv"),
      h("div", { class: "btns left" },
        h("button", { class: "btn small", type: "button", onclick: () => { A.open.act = null; mount("activities", activitySection()); } }, "Abbrechen"),
        h("button", { class: "btn small primary", type: "submit" }, "Speichern")));
    return form;
  }

  function activitySection() {
    const list = A.data.activities;
    const released = new Set((A.data.invitation && A.data.invitation.released_activity_ids) || []);
    const frag = h("div", {}, h("div", { class: "item-head" }, h("h2", {}, `Aktivitäten (${list.filter((a) => a.active).length} aktiv)`),
      h("button", { class: "btn small primary", type: "button", onclick: () => { A.open.act = "new"; mount("activities", activitySection()); } }, "Aktivität hinzufügen")),
      h("p", { class: "hint" }, `„Ich bin für alles offen“, „Überrasch mich“ und „Eigener Vorschlag“ bietet die Seite immer zusätzlich an. Änderungen hier verändern keine gespeicherten Antworten und keine festgelegten Treffen.`));
    if (A.open.act === "new") frag.append(activityForm(null));
    const move = (i, dir) => {
      const ids = list.map((a) => a.id);
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      act(() => call("admin_reorder_activities", { p_ids: ids }));
    };
    const catName = Object.fromEntries(CATEGORIES);
    list.forEach((a, i) => {
      const el = h("div", { class: "item" },
        h("div", { class: "item-head" },
          h("div", { class: "actrow" }, h("span", { class: "act-ic" }, icon(a.icon)), h("div", {}, h("strong", {}, a.name), h("p", { class: "meta" }, a.description || ""))),
          h("div", { class: "checks" },
            a.active ? h("span", { class: "badge" }, "aktiv") : h("span", { class: "badge off" }, "deaktiviert"),
            a.requires_release ? h("span", { class: "badge " + (released.has(a.id) ? "rose" : "warn") }, released.has(a.id) ? "freigegeben" : "braucht Freigabe") : null)),
        h("p", { class: "meta" }, `ca. ${a.duration_min} Min. · ${(a.categories || []).map((c) => catName[c]).join(", ") || "keine Kategorie"}`,
          a.available_from || a.available_until ? ` · ${seasonText(a)}` : "", a.location ? ` · Treffpunkt: ${a.location}` : ""),
        h("div", { class: "btns left" },
          h("button", { class: "btn small icon-btn", type: "button", "aria-label": `${a.name} nach oben`, disabled: i === 0, onclick: () => move(i, -1) }, "↑"),
          h("button", { class: "btn small icon-btn", type: "button", "aria-label": `${a.name} nach unten`, disabled: i === list.length - 1, onclick: () => move(i, 1) }, "↓"),
          h("button", { class: "btn small", type: "button", onclick: () => { A.open.act = A.open.act === a.id ? null : a.id; mount("activities", activitySection()); } }, "Bearbeiten"),
          h("button", { class: "btn small", type: "button", onclick: () => act(() => call("admin_save_activity", { p_id: a.id, p_name: a.name, p_description: a.description, p_icon: a.icon,
            p_duration_min: a.duration_min, p_location: a.location, p_categories: a.categories, p_requires_release: a.requires_release,
            p_available_from: a.available_from, p_available_until: a.available_until, p_active: !a.active }), a.active ? "Deaktiviert." : "Aktiviert.") }, a.active ? "Deaktivieren" : "Aktivieren")));
      if (A.open.act === a.id) el.append(activityForm(a));
      frag.append(el);
    });
    return frag;
  }

  // ----- Einstellungen -----
  function settingsSection() {
    const s = A.data.settings;
    const ranges = [...(s.quick_ranges || [])];
    while (ranges.length < 4) ranges.push({ label: "", from: "", to: "" });
    const form = h("form", { onsubmit: (e) => {
      e.preventDefault();
      const qr = [0, 1, 2, 3].map((i) => ({ label: val(form, "ql" + i).trim(), from: Number(val(form, "qf" + i)), to: Number(val(form, "qt" + i)) }))
        .filter((r) => r.label);
      act(() => call("admin_save_settings", { p_extra_program: val(form, "extra"), p_email_enabled: form.elements.email.checked,
        p_ticket_note: val(form, "ticket"), p_quick_ranges: qr, p_day_start: Number(val(form, "dstart")), p_day_end: Number(val(form, "dend")) }), "Einstellungen gespeichert.");
    } },
      h("h3", {}, "Terminkarte"),
      input("ticket", "Kurzer Zusatztext auf der fertigen Terminkarte (optional)", { type: "text", value: s.ticket_note, maxlength: "160", placeholder: "z. B. Ich freu mich!" }),
      input("extra", "Optionaler weiterer Programmpunkt (z. B. „danach noch spazieren“)", { type: "text", value: s.extra_program, maxlength: "120" }),
      h("p", { class: "hint" }, "Leer lassen, wenn nichts angezeigt werden soll."),
      h("h3", {}, "Zeitauswahl"),
      h("div", { class: "grid2" },
        input("dstart", "Erste angebotene Stunde", { type: "number", min: "0", max: "23", value: String(s.day_start), required: true }),
        input("dend", "Angeboten bis (Uhr)", { type: "number", min: "1", max: "24", value: String(s.day_end), required: true })),
      h("p", { class: "hint" }, "Schnellauswahl-Knöpfe (z. B. „Nachmittags 14–18“). „Ganzer Tag“ gibt es immer. Leere Zeilen werden ignoriert."),
      ranges.map((r, i) => h("div", { class: "grid3" },
        input("ql" + i, `Name ${i + 1}`, { type: "text", value: r.label, maxlength: "30" }),
        input("qf" + i, "von (Uhr)", { type: "number", min: "0", max: "23", value: String(r.from) }),
        input("qt" + i, "bis (Uhr)", { type: "number", min: "1", max: "24", value: String(r.to) }))),
      h("h3", {}, "E-Mail"),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "email", checked: s.email_enabled }), "E-Mail-Versand ist eingerichtet (Edge Function + Secrets, siehe README)"),
      h("p", { class: "hint" }, s.email_enabled
        ? "Neue Benachrichtigungen werden zum Versand vorgemerkt. Als versendet gilt eine E-Mail erst, wenn der Mailanbieter sie angenommen hat."
        : "Es werden keine externen Nachrichten verschickt. Benachrichtigungen erscheinen nur hier."),
      h("div", { class: "btns left" }, h("button", { class: "btn small primary", type: "submit" }, "Speichern")));
    return h("div", {}, h("h2", {}, "Einstellungen"), form);
  }

  // ---------- Start ----------
  async function boot() {
    if (!DT.configured()) return renderLogin();
    const t = await accessToken();
    if (!t) return renderLogin();
    try {
      const who = await DT.rpc("admin_whoami", {}, t);
      if (!who.is_admin) {
        clear(root).append(h("h1", {}, "Verwaltung"), h("p", { class: "callout" }, "Dieses Konto hat keinen Verwaltungszugang."),
          h("button", { class: "btn", type: "button", onclick: logout }, "Abmelden"));
        return;
      }
    } catch (e) {
      if (e.code === "auth") return renderLogin("Bitte erneut anmelden.");
      clear(root).append(h("h1", {}, "Verwaltung"), h("p", { class: "alert" }, e.message), h("button", { class: "btn", type: "button", onclick: boot }, "Erneut versuchen"));
      return;
    }
    renderShell();
    await refresh(true);
  }

  setInterval(() => { if (A.data && !document.hidden && !A.busy) refresh(false); }, 20000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden && A.data) refresh(false); });
  boot();
})();
