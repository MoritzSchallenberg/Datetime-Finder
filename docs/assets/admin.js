// Verwaltungsbereich. Zugriff serverseitig geschützt: Supabase-Anmeldung +
// Prüfung gegen admin_users in jeder admin_*-Funktion.
(function () {
  "use strict";
  const { h, clear, cfg, fmtDate, fmtDateShort, fmtTime, fmtRange, fmtStamp, localParts, groupByDate, ApiError } = DT;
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
  const SECTIONS = ["notifs", "invite", "status", "slots", "activities", "settings"];
  function renderShell() {
    clear(root);
    const demoToggle = h("label", { class: "check" },
      h("input", { type: "checkbox", checked: A.demo, onchange: (e) => {
        A.demo = e.target.checked; localStorage.setItem(DEMO_KEY, A.demo ? "1" : "0"); A.open = {}; refresh(true);
      } }), "Demomodus");
    DT.append(root, [
      h("div", { class: "admin-head" }, h("h1", {}, "Verwaltung"),
        h("div", { class: "btns" }, demoToggle, h("button", { class: "btn small", type: "button", onclick: logout }, "Abmelden"))),
      A.demo ? h("p", { class: "callout" }, "DEMOMODUS: Du bearbeitest fiktive Demo-Termine und die Demo-Einladung. Echte Daten sind getrennt.") : null,
      h("nav", { class: "nav", "aria-label": "Bereiche" },
        [["notifs", "Benachrichtigungen"], ["invite", "Einladung"], ["status", "Stand"], ["slots", "Termine"], ["activities", "Aktivitäten"], ["settings", "Einstellungen"]]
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
      mount("slots", slotSection());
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
  function inviteSection() {
    const inv = A.data.invitation;
    const frag = h("div", {}, h("h2", {}, `Einladung für ${guest()}`));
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
    frag.append(h("div", { class: "btns", style: null },
      h("button", { class: "btn small", type: "button", onclick: () => {
        if (confirm("Neuen Link erzeugen? Der bisherige Link funktioniert dann nicht mehr. Laras Angaben bleiben erhalten.")) act(() => call("admin_replace_link", { p_demo: A.demo }), "Neuer Link erzeugt. Bitte erneut kopieren.");
      } }, "Neuen Link erzeugen"),
      h("button", { class: "btn small", type: "button", onclick: () =>
        act(() => call("admin_set_invitation_status", { p_demo: A.demo, p_status: active ? "disabled" : "active" }), active ? "Einladung deaktiviert." : "Einladung aktiviert.") },
        active ? "Deaktivieren" : "Aktivieren"),
      h("button", { class: "btn small danger", type: "button", onclick: () => {
        if (confirm("Einladung zurücksetzen? Auswahl und Vorschläge werden gelöscht, ein festgelegtes Treffen wird aufgehoben.")) act(() => call("admin_reset_invitation", { p_demo: A.demo }), "Einladung zurückgesetzt.");
      } }, "Zurücksetzen")));
    if (inv.guest_notice) frag.append(h("p", { class: "hint" }, `Hinweis, den ${guest()} gerade sieht: „${inv.guest_notice}“`));
    return frag;
  }

  // ----- Laras Stand -----
  function statusSection() {
    const d = A.data;
    const frag = h("div", {}, h("h2", {}, `Stand mit ${guest()}`));
    if (!d.invitation) { frag.append(h("p", { class: "hint" }, "Noch keine Einladung.")); return frag; }

    // Festgelegtes Treffen
    if (d.meeting) frag.append(meetingBlock(d.meeting));
    else frag.append(h("p", {}, h("strong", {}, "Kein Treffen festgelegt.")));

    const hostOpen = d.proposals.filter((p) => p.direction === "host" && p.status === "open");
    for (const p of hostOpen) {
      frag.append(h("div", { class: "item" }, h("strong", {}, `Wartet auf ${guest()}s Zustimmung: `),
        `${p.activity_name}, ${fmtDate(p.start)}, ${fmtRange(p.start, p.end)}`, p.location ? `, ${p.location}` : ""));
    }

    // Offene Vorschläge von Lara
    const open = d.proposals.filter((p) => p.direction === "guest" && p.status === "open");
    frag.append(h("h3", {}, `Offene Vorschläge (${open.length})`));
    if (!open.length) frag.append(h("p", { class: "hint" }, "Keine."));
    for (const p of open) frag.append(proposalBlock(p));

    // Auswahl
    frag.append(h("h3", {}, `${guest()}s Auswahl`));
    const r = d.response;
    if (!r) frag.append(h("p", { class: "hint" }, "Noch keine Auswahl gespeichert."));
    else {
      const slotLabels = r.slot_ids.map((id) => { const s = d.slots.find((x) => x.id === id); return s ? `${fmtDateShort(s.start)}, ${fmtRange(s.start, s.end)}` : `Termin #${id}`; });
      frag.append(h("dl", {},
        h("dt", {}, "Zeiten"), h("dd", {}, slotLabels.length ? slotLabels.join(" · ") : "–"),
        h("dt", {}, "Eigene Zeit"), h("dd", {}, r.alt_date ? `${r.alt_date} ${r.alt_start}${r.alt_end ? "–" + r.alt_end : ""} Uhr` : "–"),
        h("dt", {}, "Aktivitäten"), h("dd", {}, r.activity_ids.map(actName).join(", ") || "–"),
        h("dt", {}, "Eigene Idee"), h("dd", {}, r.custom_activity || "–"),
        h("dt", {}, "Nachricht"), h("dd", {}, r.message || "–"),
        h("dt", {}, "Aktualisiert"), h("dd", {}, fmtStamp(r.updated_at))));
    }

    const done = d.proposals.filter((p) => p.status !== "open");
    if (done.length || d.past_meetings.length) {
      frag.append(h("details", {}, h("summary", {}, "Verlauf"),
        done.map((p) => h("p", { class: "meta" }, `${p.direction === "guest" ? "Vorschlag von " + guest() : "Dein Vorschlag"}: ${p.activity_name}, ${fmtStamp(p.start)} – ${({ accepted: "angenommen", rejected: "abgelehnt", withdrawn: "geschlossen" })[p.status]}`)),
        d.past_meetings.map((m) => h("p", { class: "meta" }, `Aufgehoben: ${m.activity_name}, ${fmtStamp(m.start)}`))));
    }
    frag.append(h("div", { class: "btns" }, h("button", { class: "btn small", type: "button", onclick: () => {
      if (confirm("Neue Abstimmung eröffnen? Ein festgelegtes Treffen wird aufgehoben, offene Vorschläge geschlossen und die Auswahl geleert.")) act(() => call("admin_new_round", { p_demo: A.demo }), "Neue Abstimmung eröffnet.");
    } }, "Neue Abstimmung eröffnen")));
    return frag;
  }

  function meetingBlock(m) {
    const box = h("div", { class: "status success" },
      h("h3", {}, "Festgelegtes Treffen"),
      h("dl", {},
        h("dt", {}, "Datum"), h("dd", {}, fmtDate(m.start)),
        h("dt", {}, "Uhrzeit"), h("dd", {}, fmtRange(m.start, m.end)),
        h("dt", {}, "Aktivität"), h("dd", {}, m.activity_name),
        h("dt", {}, "Treffpunkt"), h("dd", {}, m.location || "noch offen"),
        m.message ? [h("dt", {}, "Nachricht"), h("dd", {}, m.message)] : null,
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

  function proposalBlock(p) {
    const box = h("div", { class: "status pending" },
      h("h3", {}, `${p.activity_kind === "custom" ? "Eigene Idee" : p.activity_kind === "open" ? "Aktivität offen" : "Vorschlag"}: ${p.activity_name}`),
      h("p", {}, `${fmtDate(p.start)}, ${fmtRange(p.start, p.end)}`, p.slot_id ? " (freigegebene Zeit)" : " (eigene Zeit, deine Verfügbarkeit ungeprüft)"),
      p.message ? h("p", {}, h("em", {}, `„${p.message}“`)) : null,
      h("p", { class: "meta" }, "Eingegangen: " + fmtStamp(p.created_at)));
    const key = "p" + p.id;
    box.append(h("div", { class: "btns" },
      h("button", { class: "btn small", type: "button", onclick: () => { A.open[key] = A.open[key] === "reject" ? null : "reject"; mount("status", statusSection()); } }, "Ablehnen"),
      h("button", { class: "btn small primary", type: "button", onclick: () => { A.open[key] = A.open[key] === "accept" ? null : "accept"; mount("status", statusSection()); } }, "Bestätigen …")));

    if (A.open[key] === "accept") {
      const st = localParts(p.start);
      const act0 = A.data.activities.find((a) => a.id === p.activity_id);
      const endIso = p.end || new Date(Date.parse(p.start) + ((act0 && act0.duration_min) || 120) * 60000).toISOString();
      const form = h("form", { class: "inline-form", onsubmit: (e) => {
        e.preventDefault();
        const name = val(form, "activity").trim();
        const match = A.data.activities.find((a) => a.kind === "concrete" && a.name === name);
        act(() => call("admin_accept_proposal", { p_id: p.id, p_date: val(form, "date"), p_start: val(form, "start"), p_end: val(form, "end"),
          p_activity_id: match ? match.id : null, p_activity_name: name, p_location: val(form, "location") }), "Vorschlag bestätigt. Das Treffen steht.");
      } },
        h("p", { class: "hint" }, "Bitte konkrete Details festlegen."),
        h("div", { class: "row3" },
          input("date", "Datum", { type: "date", value: st.date, required: true }),
          input("start", "Beginn", { type: "time", value: st.time, required: true }),
          input("end", "Ende", { type: "time", value: localParts(endIso).time, required: true })),
        input("activity", "Aktivität", { type: "text", value: p.activity_kind === "open" ? "" : p.activity_name, list: "dl-acc" + p.id, required: true }),
        activityDatalist("dl-acc" + p.id),
        input("location", "Treffpunkt (optional)", { type: "text", value: p.location || (act0 && act0.location) || "" }),
        h("div", { class: "btns" }, h("button", { class: "btn small primary", type: "submit" }, "Treffen bestätigen")));
      box.append(form);
    }
    if (A.open[key] === "reject") {
      const form = h("form", { class: "inline-form", onsubmit: (e) => {
        e.preventDefault();
        act(() => call("admin_reject_proposal", { p_id: p.id, p_note: val(form, "note") }), "Vorschlag abgelehnt.");
      } },
        input("note", `Kurze Nachricht an ${guest()} (optional)`, { type: "text", maxlength: "500" }),
        h("div", { class: "btns" }, h("button", { class: "btn small danger", type: "submit" }, "Ablehnen")));
      box.append(form);
    }
    return box;
  }

  // ----- Termine -----
  function slotForm(s) {
    const concrete = A.data.activities.filter((a) => a.kind === "concrete");
    const selected = new Set(s ? s.activity_ids : concrete.filter((a) => a.default_allowed && a.active).map((a) => a.id));
    const form = h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      const ids = [...form.querySelectorAll("input[name=act]:checked")].map((x) => Number(x.value));
      act(() => call("admin_save_slot", { p_id: s ? s.id : null, p_demo: A.demo, p_date: val(form, "date"), p_start: val(form, "start"), p_end: val(form, "end"),
        p_activity_ids: ids, p_note: val(form, "note"), p_active: form.elements.active.checked }), s ? "Termin gespeichert." : "Termin angelegt.");
    } },
      h("h3", {}, s ? "Termin bearbeiten" : "Neuer Termin"),
      h("div", { class: "row3" },
        input("date", "Datum", { type: "date", value: s ? s.local_date : "", required: true }),
        input("start", "Beginn", { type: "time", value: s ? s.local_start : "", required: true }),
        input("end", "Verfügbar bis", { type: "time", value: s ? s.local_end : "", required: true })),
      h("fieldset", { class: "group" }, h("legend", {}, "Erlaubte Aktivitäten"),
        h("div", { class: "checks" }, concrete.map((a) => h("label", { class: "check" },
          h("input", { type: "checkbox", name: "act", value: String(a.id), checked: selected.has(a.id) }),
          `${a.name} (${a.duration_min} Min.)${a.active ? "" : " – deaktiviert"}`)))),
      h("p", { class: "hint" }, "Saisonale Aktivitäten wie Weihnachtsmarkt oder Kino nur ankreuzen, wenn sie zu diesem Termin wirklich möglich sind."),
      input("note", "Notiz für Lara (optional)", { type: "text", value: s ? s.note : "", maxlength: "200" }),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "active", checked: s ? s.active : true }), "Aktiv (für Lara sichtbar)"),
      h("div", { class: "btns" },
        h("button", { class: "btn small", type: "button", onclick: () => { A.open.slot = null; mount("slots", slotSection()); } }, "Abbrechen"),
        h("button", { class: "btn small primary", type: "submit" }, "Speichern")));
    return form;
  }

  function slotSection() {
    const d = A.data;
    const frag = h("div", {}, h("div", { class: "item-head" }, h("h2", {}, A.demo ? "Termine (Demo)" : "Meine Termine"),
      h("button", { class: "btn small primary", type: "button", onclick: () => { A.open.slot = "new"; mount("slots", slotSection()); } }, "Termin hinzufügen")));
    if (A.open.slot === "new") frag.append(slotForm(null));
    const upcoming = d.slots.filter((s) => !s.past), past = d.slots.filter((s) => s.past);
    if (!upcoming.length) frag.append(h("p", { class: "hint" }, `Keine zukünftigen Termine. ${guest()} sieht eine Leermeldung und kann selbst etwas vorschlagen.`));
    for (const g of groupByDate(upcoming)) {
      frag.append(h("h3", {}, g.label));
      for (const s of g.items) frag.append(slotItem(s));
    }
    if (past.length) frag.append(h("details", {}, h("summary", {}, `Vergangene Termine (${past.length})`), past.map(slotItem)));
    return frag;
  }

  function slotItem(s) {
    const tooLong = s.activity_ids.filter((id) => !s.fits.includes(id));
    const el = h("div", { class: "item" },
      h("div", { class: "item-head" },
        h("strong", {}, `${s.past ? fmtDateShort(s.start) + ", " : ""}${fmtRange(s.start, s.end)}`),
        h("span", {}, s.past ? h("span", { class: "badge off" }, "vergangen") : s.active ? h("span", { class: "badge" }, "aktiv") : h("span", { class: "badge off" }, "deaktiviert"))),
      h("p", { class: "meta" }, "Aktivitäten: ", s.activity_ids.length ? s.activity_ids.map((id) => actName(id) + (tooLong.includes(id) ? " (passt zeitlich nicht)" : "")).join(", ") : "keine"),
      s.note ? h("p", { class: "meta" }, s.note) : null,
      !s.past ? h("div", { class: "btns" },
        h("button", { class: "btn small", type: "button", onclick: () => { A.open.slot = s.id; mount("slots", slotSection()); } }, "Bearbeiten"),
        h("button", { class: "btn small", type: "button", onclick: () => act(() => call("admin_set_slot_active", { p_id: s.id, p_active: !s.active }), s.active ? "Termin deaktiviert." : "Termin aktiviert.") },
          s.active ? "Deaktivieren" : "Aktivieren")) : null);
    if (A.open.slot === s.id) el.append(slotForm(s));
    return el;
  }

  // ----- Aktivitäten -----
  function activityForm(a) {
    const special = a && a.kind !== "concrete";
    const form = h("form", { class: "inline-form", onsubmit: (e) => {
      e.preventDefault();
      act(() => call("admin_save_activity", { p_id: a ? a.id : null, p_name: val(form, "name"), p_description: val(form, "description"), p_icon: val(form, "icon"),
        p_duration_min: special ? null : Number(val(form, "duration")) || null, p_location: special ? "" : val(form, "location"),
        p_default_allowed: special ? false : form.elements.default_allowed.checked, p_active: form.elements.active.checked }), "Aktivität gespeichert.");
    } },
      h("div", { class: "grid2" },
        input("name", "Name", { type: "text", value: a ? a.name : "", required: true, maxlength: "60" }),
        input("icon", "Symbol (optional)", { type: "text", value: a ? a.icon : "", maxlength: "8" })),
      input("description", "Kurzbeschreibung", { type: "text", value: a ? a.description : "", maxlength: "200" }),
      special ? null : h("div", { class: "grid2" },
        input("duration", "Dauer (Minuten)", { type: "number", min: "5", max: "1440", step: "5", value: a ? a.duration_min : "", required: true }),
        input("location", "Treffpunkt (optional)", { type: "text", value: a ? a.location : "", maxlength: "200" })),
      special ? null : h("label", { class: "check" }, h("input", { type: "checkbox", name: "default_allowed", checked: a ? a.default_allowed : false }), "Bei neuen Terminen vorauswählen"),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "active", checked: a ? a.active : true }), "Aktiv"),
      h("div", { class: "btns" },
        h("button", { class: "btn small", type: "button", onclick: () => { A.open.act = null; mount("activities", activitySection()); } }, "Abbrechen"),
        h("button", { class: "btn small primary", type: "submit" }, "Speichern")));
    return form;
  }

  function activitySection() {
    const list = A.data.activities;
    const frag = h("div", {}, h("div", { class: "item-head" }, h("h2", {}, "Aktivitäten"),
      h("button", { class: "btn small primary", type: "button", onclick: () => { A.open.act = "new"; mount("activities", activitySection()); } }, "Aktivität hinzufügen")),
      h("p", { class: "hint" }, "Bestätigte Treffen behalten ihre gespeicherten Details, auch wenn du hier etwas änderst."));
    if (A.open.act === "new") frag.append(activityForm(null));
    const move = (i, dir) => {
      const ids = list.map((a) => a.id);
      const j = i + dir;
      if (j < 0 || j >= ids.length) return;
      [ids[i], ids[j]] = [ids[j], ids[i]];
      act(() => call("admin_reorder_activities", { p_ids: ids }));
    };
    list.forEach((a, i) => {
      const kind = a.kind === "surprise" ? "Überraschung (wählt aus konkreten Aktivitäten)" : a.kind === "custom" ? "Freitext" : `${a.duration_min} Min. · ${a.location ? "Treffpunkt: " + a.location : "Treffpunkt offen"}`;
      const el = h("div", { class: "item" },
        h("div", { class: "item-head" }, h("strong", {}, `${a.icon ? a.icon + " " : ""}${a.name}`),
          a.active ? h("span", { class: "badge" }, "aktiv") : h("span", { class: "badge off" }, "deaktiviert")),
        h("p", { class: "meta" }, kind),
        h("div", { class: "btns" },
          h("button", { class: "btn small", type: "button", "aria-label": `${a.name} nach oben`, disabled: i === 0, onclick: () => move(i, -1) }, "↑"),
          h("button", { class: "btn small", type: "button", "aria-label": `${a.name} nach unten`, disabled: i === list.length - 1, onclick: () => move(i, 1) }, "↓"),
          h("button", { class: "btn small", type: "button", onclick: () => { A.open.act = a.id; mount("activities", activitySection()); } }, "Bearbeiten")));
      if (A.open.act === a.id) el.append(activityForm(a));
      frag.append(el);
    });
    return frag;
  }

  // ----- Einstellungen -----
  function settingsSection() {
    const s = A.data.settings;
    const form = h("form", { onsubmit: (e) => {
      e.preventDefault();
      act(() => call("admin_save_settings", { p_extra_program: val(form, "extra"), p_email_enabled: form.elements.email.checked }), "Einstellungen gespeichert.");
    } },
      input("extra", "Optionaler weiterer Programmpunkt (z. B. „danach noch ein Getränk“)", { type: "text", value: s.extra_program, maxlength: "120" }),
      h("p", { class: "hint" }, "Leer lassen, wenn nichts angezeigt werden soll."),
      h("label", { class: "check" }, h("input", { type: "checkbox", name: "email", checked: s.email_enabled }), "E-Mail-Versand ist eingerichtet (Edge Function + Secrets, siehe README)"),
      h("p", { class: "hint" }, s.email_enabled
        ? "Neue Benachrichtigungen werden zum Versand vorgemerkt. Als versendet gilt eine E-Mail erst, wenn der Mailanbieter sie angenommen hat."
        : "Es werden keine externen Nachrichten verschickt. Benachrichtigungen erscheinen nur hier."),
      h("div", { class: "btns" }, h("button", { class: "btn small primary", type: "submit" }, "Speichern")));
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
