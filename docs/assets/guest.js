// Laras persönliche Seite.
(function () {
  "use strict";
  const { h, clear, fmtDate, fmtDateShort, fmtTime, fmtRange, groupByDate, newKey, rpc, nowLocal } = DT;

  const app = document.getElementById("app");
  const noticeEl = document.getElementById("notice");
  const token = decodeURIComponent((location.hash || "").replace(/^#/, "").trim());
  const DRAFT_KEY = "datetool-draft-" + token.slice(0, 10);

  const S = {
    state: null,      // letzter Serverstand
    step: 1,
    draft: emptyDraft(),
    result: null,     // {options, reasons, picks}
    chosen: null,     // Option-ID
    idem: null,       // Idempotenzschlüssel für den aktuellen Abschlussversuch
    busy: false,
    error: "",
    errorField: "",
    wizard: false,    // Lara will trotz offenem Vorschlag neu auswählen
    sig: "",
    touched: {},
  };

  function emptyDraft() {
    return { slot_ids: [], activity_ids: [], custom_activity: "", message: "", alt_date: "", alt_start: "", alt_end: "", saved_at: 0 };
  }

  // ---------- Entwurf (nur ergänzend; maßgeblich ist der Server) ----------
  function saveLocal() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ draft: { ...S.draft, saved_at: Date.now() }, step: S.step, chosen: S.chosen, idem: S.idem }));
    } catch (e) { /* privater Modus o. Ä. */ }
  }
  function loadLocal() {
    try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (e) { return null; }
  }
  function dropLocal() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* egal */ } }

  // ---------- Helfer ----------
  const host = () => (S.state && S.state.host_name) || "Moritz";
  const acts = () => (S.state ? S.state.activities : []);
  const actById = (id) => acts().find((a) => a.id === id);
  const kindSelected = (kind) => S.draft.activity_ids.some((id) => (actById(id) || {}).kind === kind);
  const slotById = (id) => S.state.slots.find((s) => s.id === id);

  function signature(st) {
    return JSON.stringify([st.meeting && [st.meeting.id, st.meeting.sequence, st.meeting.status],
      st.host_proposal && st.host_proposal.id, (st.open_proposals || []).map((p) => p.id), st.notice]);
  }

  async function loadState() {
    const st = await rpc("guest_state", { p_token: token });
    S.state = st;
    S.sig = signature(st);
    document.getElementById("demo-banner").hidden = !st.is_demo;
    return st;
  }

  function initDraft() {
    const offered = new Set(S.state.slots.map((s) => s.id));
    const activeActs = new Set(acts().map((a) => a.id));
    const local = loadLocal();
    const srv = S.state.response;
    const srvTime = srv && srv.updated_at ? Date.parse(srv.updated_at) : 0;
    let d = emptyDraft();
    if (local && local.draft && local.draft.saved_at >= srvTime) {
      d = { ...d, ...local.draft };
      S.step = Math.min(local.step || 1, 2);
      S.chosen = local.chosen || null;
      S.idem = local.idem || null;
    } else if (srv) {
      d = { ...d, ...srv };
    }
    d.slot_ids = (d.slot_ids || []).filter((id) => offered.has(id));
    d.activity_ids = (d.activity_ids || []).filter((id) => activeActs.has(id));
    S.draft = d;
  }

  // ---------- Validierung ----------
  function altErrors() {
    const d = S.draft, e = {};
    const any = d.alt_date || d.alt_start || d.alt_end;
    if (!any) return e;
    if (!d.alt_date) e.alt_date = "Bitte ein Datum angeben.";
    if (!d.alt_start) e.alt_start = "Bitte eine Uhrzeit angeben.";
    const now = nowLocal();
    if (d.alt_date && d.alt_date < now.date) e.alt_date = "Das Datum liegt in der Vergangenheit.";
    else if (d.alt_date === now.date && d.alt_start && d.alt_start <= now.time) e.alt_start = "Die Uhrzeit liegt in der Vergangenheit.";
    if (d.alt_end && d.alt_start && d.alt_end <= d.alt_start) e.alt_end = "Das Ende muss nach dem Beginn liegen.";
    return e;
  }
  const altComplete = () => Boolean(S.draft.alt_date && S.draft.alt_start) && Object.keys(altErrors()).length === 0;
  const step1Valid = () => S.draft.slot_ids.length > 0 || altComplete();
  function step2Valid() {
    const concrete = S.draft.activity_ids.some((id) => (actById(id) || {}).kind === "concrete");
    const custom = kindSelected("custom") && S.draft.custom_activity.trim() !== "";
    return concrete || kindSelected("surprise") || custom;
  }

  // ---------- Rendering ----------
  function render() {
    renderNotice();
    clear(app);
    if (!S.state) return;
    const st = S.state;
    if (st.host_proposal) app.append(hostProposalCard(st.host_proposal));
    if (st.meeting) { app.append(confirmedView(st.meeting)); return; }
    if (st.open_proposals.length && !S.wizard) { app.append(pendingView(st.open_proposals[0])); return; }
    app.append(wizard());
  }

  function renderNotice() {
    clear(noticeEl);
    const n = S.state && S.state.notice;
    if (n && !(S.state.meeting)) noticeEl.append(h("p", { class: "callout" }, n));
  }

  function errorBox() {
    if (!S.error) return "";
    return h("div", { class: "alert", role: "alert" }, S.error);
  }

  function progress() {
    const steps = ["Zeit auswählen", "Aktivität auswählen", "Treffen festlegen"];
    return h("ol", { class: "progress", "aria-label": "Fortschritt" },
      steps.map((t, i) => {
        const n = i + 1;
        const cls = n < S.step ? "done" : n === S.step ? "current" : "";
        return h("li", { class: cls, "aria-current": n === S.step ? "step" : null },
          h("span", { class: "num", "aria-hidden": "true" }, n < S.step ? "✓" : String(n)),
          h("span", { class: "label" }, t),
          n < S.step ? h("span", { class: "sr-only" }, " (erledigt)") : null);
      }));
  }

  function wizard() {
    const box = h("div", { class: "wizard" }, progress());
    if (S.step === 1) box.append(step1());
    else if (S.step === 2) box.append(step2());
    else box.append(step3());
    return box;
  }

  function go(step) {
    S.step = step; S.error = ""; saveLocal(); render();
    const t = app.querySelector("h2");
    if (t) { t.setAttribute("tabindex", "-1"); t.focus({ preventScroll: false }); }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ----- Schritt 1 -----
  function step1() {
    const sec = h("section", { "aria-labelledby": "s1h" }, h("h2", { id: "s1h" }, "Wann passt es dir?"));
    const slots = S.state.slots;
    if (!slots.length) {
      sec.append(h("p", { class: "empty" }, "Gerade sind keine Termine freigegeben. Schlag gern selbst eine Zeit vor."));
    } else {
      sec.append(h("p", { class: "hint" }, "Du kannst mehrere Zeiten auswählen."));
      for (const g of groupByDate(slots)) {
        sec.append(h("fieldset", { class: "group" }, h("legend", {}, g.label),
          g.items.map((s) => slotCard(s))));
      }
    }

    const d = S.draft;
    const hasAlt = Boolean(d.alt_date || d.alt_start || d.alt_end);
    const alt = h("details", { class: "alt", open: hasAlt || !slots.length, id: "alt" },
      h("summary", {}, "Andere Zeit vorschlagen"),
      h("p", { class: "hint" }, `Ein eigener Termin ist ein Vorschlag – ${host()} bestätigt ihn noch.`),
      h("div", { class: "row3" },
        field("alt_date", "Datum", "date"),
        field("alt_start", "Beginn", "time"),
        field("alt_end", "Ende (optional)", "time")));
    sec.append(alt);

    sec.append(h("div", { class: "field" },
      h("label", { for: "message" }, "Nachricht (optional)"),
      h("textarea", { id: "message", rows: "3", maxlength: "1000", value: d.message,
        oninput: (e) => { d.message = e.target.value; saveLocal(); } })));

    sec.append(errorBox());
    const hint = h("p", { class: "need", id: "need1", "aria-live": "polite" });
    const next = h("button", { class: "btn primary", type: "button", id: "next1", onclick: () => { if (step1Valid()) { saveSelectionQuiet(); go(2); } } }, "Weiter");
    sec.append(h("div", { class: "actions" }, hint, h("div", { class: "btns" }, next)));
    queueMicrotask(updateStep1);
    return sec;
  }

  function slotCard(s) {
    const names = s.fits.map((id) => (actById(id) || {}).name).filter(Boolean);
    const checked = S.draft.slot_ids.includes(s.id);
    const input = h("input", { type: "checkbox", class: "sr-input", checked, onchange: (e) => {
      const set = new Set(S.draft.slot_ids);
      e.target.checked ? set.add(s.id) : set.delete(s.id);
      S.draft.slot_ids = S.state.slots.map((x) => x.id).filter((id) => set.has(id));
      S.chosen = null; S.idem = null; saveLocal(); updateStep1();
    } });
    return h("label", { class: "choice" }, input,
      h("span", { class: "choice-body" },
        h("span", { class: "title" }, fmtRange(s.start, s.end)),
        names.length ? h("span", { class: "sub" }, "Möglich: " + names.join(", ")) : null,
        s.note ? h("span", { class: "sub" }, s.note) : null),
      h("span", { class: "tick", "aria-hidden": "true" }));
  }

  function field(name, label, type) {
    const input = h("input", { id: name, type, value: S.draft[name] || "", "aria-describedby": name + "-err",
      oninput: (e) => { S.draft[name] = e.target.value; S.touched[name] = true; S.chosen = null; S.idem = null; saveLocal(); updateStep1(); },
      onblur: () => { S.touched[name] = true; updateStep1(); } });
    return h("div", { class: "field" }, h("label", { for: name }, label), input,
      h("span", { class: "field-error", id: name + "-err" }));
  }

  function updateStep1() {
    const errs = altErrors();
    const anyAlt = S.draft.alt_date || S.draft.alt_start || S.draft.alt_end;
    for (const f of ["alt_date", "alt_start", "alt_end"]) {
      const el = document.getElementById(f + "-err");
      const inp = document.getElementById(f);
      if (!el) continue;
      const show = errs[f] && (S.touched[f] || (anyAlt && (S.touched.alt_date || S.touched.alt_start || S.touched.alt_end)));
      el.textContent = show ? errs[f] : (S.errorField === f ? S.error : "");
      if (inp) inp.setAttribute("aria-invalid", show ? "true" : "false");
    }
    const btn = document.getElementById("next1");
    const need = document.getElementById("need1");
    if (!btn) return;
    const ok = step1Valid();
    btn.disabled = !ok;
    need.textContent = ok ? "" : (anyAlt ? "Bitte ergänze deinen Terminvorschlag." : "Wähle mindestens eine Zeit oder schlag eine eigene vor.");
  }

  // ----- Schritt 2 -----
  function step2() {
    const sec = h("section", { "aria-labelledby": "s2h" }, h("h2", { id: "s2h" }, "Worauf hast du Lust?"),
      h("p", { class: "hint" }, "Du kannst mehrere auswählen."));
    const grid = h("div", { class: "cards", role: "group", "aria-labelledby": "s2h" });
    for (const a of acts()) grid.append(activityCard(a));
    sec.append(grid);

    const custom = h("div", { class: "field", id: "custom-wrap", hidden: !kindSelected("custom") },
      h("label", { for: "custom_activity" }, "Deine Idee"),
      h("input", { id: "custom_activity", type: "text", maxlength: "200", value: S.draft.custom_activity,
        placeholder: "z. B. Eislaufen", "aria-describedby": "custom-err",
        oninput: (e) => { S.draft.custom_activity = e.target.value; S.touched.custom = true; saveLocal(); updateStep2(); },
        onblur: () => { S.touched.custom = true; updateStep2(); } }),
      h("span", { class: "field-error", id: "custom-err" }));
    sec.append(custom);
    sec.append(errorBox());

    const hint = h("p", { class: "need", id: "need2", "aria-live": "polite" });
    const back = h("button", { class: "btn", type: "button", onclick: () => go(1) }, "Zurück");
    const next = h("button", { class: "btn primary", type: "button", id: "next2", onclick: submitSelection }, "Weiter");
    sec.append(h("div", { class: "actions" }, hint, h("div", { class: "btns" }, back, next)));
    queueMicrotask(updateStep2);
    return sec;
  }

  function activityPossible(a) {
    if (a.kind !== "concrete" || !S.draft.slot_ids.length || altComplete()) return true;
    return S.draft.slot_ids.some((id) => { const s = slotById(id); return s && s.fits.includes(a.id); });
  }

  function activityCard(a) {
    const checked = S.draft.activity_ids.includes(a.id);
    const possible = activityPossible(a);
    const input = h("input", { type: "checkbox", class: "sr-input", checked, onchange: (e) => {
      const set = new Set(S.draft.activity_ids);
      e.target.checked ? set.add(a.id) : set.delete(a.id);
      S.draft.activity_ids = acts().map((x) => x.id).filter((id) => set.has(id));
      S.chosen = null; S.idem = null;
      if (a.kind === "custom") {
        document.getElementById("custom-wrap").hidden = !e.target.checked;
        if (e.target.checked) setTimeout(() => document.getElementById("custom_activity").focus(), 0);
      }
      saveLocal(); updateStep2();
    } });
    return h("label", { class: "card" }, input,
      h("span", { class: "icon", "aria-hidden": "true" }, a.icon || "•"),
      h("span", { class: "card-body" },
        h("span", { class: "title" }, a.name),
        a.description ? h("span", { class: "sub" }, a.description) : null,
        !possible ? h("span", { class: "sub warn" }, "Zu deinen Zeiten nicht möglich") : null),
      h("span", { class: "tick", "aria-hidden": "true" }));
  }

  function updateStep2() {
    const err = document.getElementById("custom-err");
    const missing = kindSelected("custom") && !S.draft.custom_activity.trim();
    if (err) err.textContent = missing && S.touched.custom ? "Bitte beschreibe kurz deine Idee." : (S.errorField === "custom_activity" ? S.error : "");
    const btn = document.getElementById("next2");
    const need = document.getElementById("need2");
    if (!btn) return;
    const ok = step2Valid() && !S.busy;
    btn.disabled = !ok;
    need.textContent = step2Valid() ? "" : (missing ? "Bitte beschreibe deine Idee oder wähle eine Aktivität." : "Wähle mindestens eine Aktivität.");
  }

  function selectionArgs() {
    const d = S.draft;
    return {
      p_token: token, p_slot_ids: d.slot_ids, p_activity_ids: d.activity_ids,
      p_custom_activity: kindSelected("custom") ? d.custom_activity : "", p_message: d.message,
      p_alt_date: d.alt_date || "", p_alt_start: d.alt_start || "", p_alt_end: d.alt_end || "",
    };
  }

  // Zwischenspeichern nach Schritt 1 (still, Fehler unkritisch).
  function saveSelectionQuiet() {
    if (!step2Valid()) return; // unvollständige Aktivitäten noch nicht senden
    rpc("guest_save_selection", selectionArgs()).catch(() => {});
  }

  async function submitSelection() {
    if (!step2Valid() || S.busy) return;
    S.busy = true; S.error = ""; S.errorField = "";
    const btn = document.getElementById("next2");
    if (btn) { btn.disabled = true; btn.textContent = "Suche passende Vorschläge …"; }
    try {
      const res = await rpc("guest_save_selection", selectionArgs());
      S.result = res.result;
      S.draft.slot_ids = res.response.slot_ids;
      S.removedSlots = res.removed_slots;
      if (S.chosen && !S.result.options.some((o) => o.id === S.chosen)) { S.chosen = null; S.idem = null; }
      S.busy = false;
      go(3);
    } catch (e) {
      S.busy = false;
      S.error = e.message; S.errorField = e.field || "";
      if (e.code === "invalid_link") return fatal(e.message);
      if (["alt_date", "alt_start", "alt_end"].includes(S.errorField)) { S.step = 1; }
      render();
    }
  }

  // ----- Schritt 3 -----
  function step3() {
    const sec = h("section", { "aria-labelledby": "s3h" }, h("h2", { id: "s3h" }, "Passende Vorschläge"));
    const r = S.result || { options: [], reasons: [] };
    if (S.removedSlots) sec.append(h("p", { class: "callout" }, "Ein gewählter Termin ist nicht mehr verfügbar und wurde entfernt."));

    if (!r.options.length) {
      sec.append(h("div", { class: "empty" },
        h("p", {}, "Leider passt nichts zusammen."),
        reasonsList(r.reasons),
        h("p", {}, "Ändere deine Auswahl oder schlag selbst etwas vor.")));
      sec.append(errorBox());
      sec.append(h("div", { class: "btns wrapbtns" },
        h("button", { class: "btn", type: "button", onclick: () => go(1) }, "Zeiten ändern"),
        h("button", { class: "btn", type: "button", onclick: () => go(2) }, "Aktivitäten ändern"),
        h("button", { class: "btn primary", type: "button", onclick: () => { go(1); const a = document.getElementById("alt"); if (a) { a.open = true; document.getElementById("alt_date").focus(); } } }, "Eigenen Vorschlag machen")));
      return sec;
    }

    sec.append(h("p", { class: "hint" }, "Wähle genau eine Möglichkeit."));
    for (const g of groupByDate(r.options)) {
      sec.append(h("fieldset", { class: "group" }, h("legend", {}, g.label), g.items.map(optionCard)));
    }
    if (r.reasons && r.reasons.length) {
      sec.append(h("details", { class: "why" }, h("summary", {}, "Warum fehlen manche Zeiten?"), reasonsList(r.reasons)));
    }

    const opt = r.options.find((o) => o.id === S.chosen);
    if (opt) sec.append(summary(opt));
    sec.append(errorBox());
    const back = h("button", { class: "btn", type: "button", onclick: () => go(2) }, "Zurück");
    const label = opt && opt.kind === "proposal" ? "Vorschlag senden" : "Treffen festlegen";
    const submit = h("button", { class: "btn primary", type: "button", id: "submit", disabled: !opt || S.busy, onclick: finalize },
      S.busy ? "Wird gespeichert …" : label);
    sec.append(h("div", { class: "actions" },
      h("p", { class: "need", "aria-live": "polite" }, opt ? "" : "Wähle eine Möglichkeit aus."),
      h("div", { class: "btns" }, back, submit)));
    return sec;
  }

  function reasonsList(reasons) {
    if (!reasons || !reasons.length) return null;
    return h("ul", { class: "reasons" }, reasons.map((x) =>
      h("li", {}, h("strong", {}, `${fmtDateShort(x.start)}, ${fmtRange(x.start, x.end)}: `), x.texts.join(" "))));
  }

  function optionCard(o) {
    const input = h("input", { type: "radio", name: "option", class: "sr-input", checked: S.chosen === o.id, onchange: () => {
      if (S.chosen !== o.id) { S.chosen = o.id; S.idem = newKey(); }
      S.error = ""; saveLocal(); render();
      const el = document.querySelector(`input[name=option]:checked`); if (el) el.focus();
    } });
    return h("label", { class: "choice option" + (o.kind === "proposal" ? " proposal" : "") }, input,
      h("span", { class: "icon", "aria-hidden": "true" }, o.icon || "•"),
      h("span", { class: "choice-body" },
        h("span", { class: "title" }, o.activity_name),
        h("span", { class: "sub" }, fmtRange(o.start, o.end) + (o.duration_min && o.kind === "fixed" ? ` · ${o.duration_min} Min.` : "")),
        h("span", { class: "sub" }, o.location ? "Treffpunkt: " + o.location : "Treffpunkt stimmen wir noch ab"),
        h("span", { class: "badges" },
          o.surprise ? h("span", { class: "badge" }, "🎲 Überraschung") : null,
          o.kind === "proposal" ? h("span", { class: "badge muted" }, `Vorschlag – ${host()} bestätigt noch`) : null)),
      h("span", { class: "tick", "aria-hidden": "true" }));
  }

  function summary(o) {
    const rows = [
      ["Datum", fmtDate(o.start)],
      ["Zeit", fmtRange(o.start, o.end) + (o.duration_min && o.kind === "fixed" ? ` (${o.duration_min} Min.)` : "")],
      ["Aktivität", o.activity_name],
      ["Treffpunkt", o.location || "stimmen wir noch ab"],
    ];
    if (S.draft.message.trim()) rows.push(["Nachricht", S.draft.message.trim()]);
    return h("div", { class: "summary" },
      h("h3", {}, "Zusammenfassung"),
      h("dl", {}, rows.map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
      h("p", { class: "hint" }, o.kind === "fixed"
        ? `Mit „Treffen festlegen“ sagst du für ${fmtTime(o.start)}–${fmtTime(o.end)} Uhr fest zu.`
        : `${host()} hat das noch nicht bestätigt. Du bekommst die Antwort hier auf dieser Seite.`));
  }

  async function finalize() {
    const opt = S.result && S.result.options.find((o) => o.id === S.chosen);
    if (!opt || S.busy) return;
    if (!S.idem) S.idem = newKey();
    S.busy = true; S.error = ""; saveLocal(); render();
    try {
      if (opt.kind === "fixed") {
        await rpc("guest_finalize", { p_token: token, p_option_id: opt.id, p_expected_start: opt.start, p_expected_end: opt.end, p_idempotency_key: S.idem });
      } else {
        await rpc("guest_propose", { p_token: token, p_option_id: opt.id, p_idempotency_key: S.idem });
      }
      // Erst nach erfolgreicher Speicherung: Stand neu laden und Bestätigung zeigen.
      dropLocal();
      S.chosen = null; S.idem = null; S.wizard = false; S.step = 1; S.result = null;
      S.busy = false;
      await loadState();
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      S.busy = false;
      if (e.code === "invalid_link") return fatal(e.message);
      if (e.code === "network") {
        S.error = e.message; // Schlüssel bleibt -> sichere Wiederholung
      } else if (e.code === "unavailable" || e.code === "changed") {
        S.error = e.message; S.chosen = null; S.idem = null;
        try { S.result = await rpc("guest_options", { p_token: token }); } catch (e2) { /* Anzeige bleibt */ }
      } else if (e.code === "already_confirmed") {
        await loadState().catch(() => {});
      } else {
        S.error = e.message;
      }
      saveLocal(); render();
    }
  }

  // ----- Status-Ansichten -----
  function details(rows) {
    return h("dl", { class: "details" }, rows.filter(Boolean).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
  }

  function confirmedView(m) {
    const st = S.state;
    const box = h("section", { class: "status success", "aria-labelledby": "done-h" },
      h("h2", { id: "done-h" }, `Steht! Wir sehen uns am ${fmtDateShort(m.start)} um ${fmtTime(m.start)} Uhr zum ${m.activity_name}.`));
    if (m.change_note) {
      box.append(h("p", { class: "callout" }, `${m.change_note} Bitte übernimm den Termin erneut in deinen Kalender – ein bereits importierter Eintrag ändert sich nicht automatisch.`));
    }
    box.append(details([
      ["Datum", fmtDate(m.start)],
      ["Uhrzeit", fmtRange(m.start, m.end)],
      ["Aktivität", m.activity_name],
      ["Treffpunkt", m.location || "stimmen wir noch ab"],
      st.extra_program ? ["Danach", st.extra_program] : null,
      m.message ? ["Deine Nachricht", m.message] : null,
    ]));
    const btn = h("button", { class: "btn primary", type: "button", onclick: async () => {
      btn.disabled = true;
      try {
        const fresh = await loadState(); // immer aus dem aktuell gespeicherten Termin
        if (!fresh.meeting) { render(); return; }
        const fm = fresh.meeting;
        const desc = [`Treffen von ${fresh.guest_name} und ${fresh.host_name}: ${fm.activity_name}.`,
          fm.location ? `Treffpunkt: ${fm.location}.` : "Treffpunkt stimmen wir noch ab.",
          fresh.extra_program ? `Danach: ${fresh.extra_program}.` : "",
          "Bei Änderungen bitte neu importieren."].filter(Boolean).join("\n");
        DT.downloadIcs(DT.buildIcs(fm, { title: `${fm.activity_name} mit ${fresh.host_name}`, description: desc }), "treffen.ics");
      } catch (e) {
        alert(e.message);
      } finally { btn.disabled = false; }
    } }, "In Kalender übernehmen");
    box.append(h("div", { class: "btns" }, btn),
      h("p", { class: "hint" }, "Der Kalendereintrag wird einmalig importiert und nicht automatisch aktualisiert."));
    return box;
  }

  function pendingView(p) {
    return h("section", { class: "status pending", "aria-labelledby": "pend-h" },
      h("h2", { id: "pend-h" }, `Dein Vorschlag ist angekommen. ${host()} bestätigt ihn noch.`),
      details([
        ["Datum", fmtDate(p.start)],
        ["Zeit", fmtRange(p.start, p.end)],
        ["Aktivität", p.activity_name],
        p.message ? ["Deine Nachricht", p.message] : null,
      ]),
      h("p", { class: "hint" }, "Sobald es eine Antwort gibt, siehst du sie hier. Ein Kalendereintrag folgt nach der Bestätigung."),
      h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { S.wizard = true; go(1); } }, "Andere Auswahl treffen")));
  }

  function hostProposalCard(p) {
    const box = h("section", { class: "status host", "aria-labelledby": "hp-h" },
      h("h2", { id: "hp-h" }, S.state.meeting ? `${host()} schlägt eine Änderung vor` : `${host()} schlägt ein Treffen vor`),
      details([
        ["Datum", fmtDate(p.start)],
        ["Uhrzeit", fmtRange(p.start, p.end)],
        ["Aktivität", p.activity_name],
        ["Treffpunkt", p.location || "stimmen wir noch ab"],
      ]),
      h("p", { class: "hint" }, S.state.meeting ? "Bis du zustimmst, bleibt der bisherige Termin bestehen." : "Erst mit deiner Zustimmung steht das Treffen."));
    const answer = async (accept, btn) => {
      if (S.busy) return;
      S.busy = true; btn.disabled = true; btn.textContent = "Wird gespeichert …";
      try {
        await rpc("guest_answer_host_proposal", { p_token: token, p_proposal_id: p.id, p_accept: accept });
        await loadState();
      } catch (e) {
        alert(e.message);
        await loadState().catch(() => {});
      } finally { S.busy = false; render(); }
    };
    const yes = h("button", { class: "btn primary", type: "button", onclick: () => answer(true, yes) }, "Annehmen");
    const no = h("button", { class: "btn", type: "button", onclick: () => answer(false, no) }, "Ablehnen");
    box.append(h("div", { class: "btns" }, no, yes));
    return box;
  }

  function fatal(msg) {
    clear(noticeEl); clear(app);
    app.append(h("div", { class: "status" }, h("p", {}, msg), h("p", { class: "hint" }, "Bitte frag nach einem neuen Link.")));
  }

  // ---------- Start & Aktualisierung ----------
  async function start() {
    if (!DT.configured()) {
      app.replaceChildren(h("div", { class: "status" }, h("p", {}, "Die App ist noch nicht eingerichtet."), h("p", { class: "hint" }, "Supabase-Daten in assets/config.js eintragen.")));
      return;
    }
    if (!token) {
      app.replaceChildren(h("div", { class: "status" }, h("p", {}, "Bitte öffne deinen persönlichen Link.")));
      return;
    }
    try {
      await loadState();
      initDraft();
      render();
    } catch (e) {
      if (e.code === "invalid_link") return fatal(e.message);
      app.replaceChildren(h("div", { class: "status" }, h("p", { role: "alert" }, e.message),
        h("button", { class: "btn", type: "button", onclick: start }, "Erneut versuchen")));
    }
  }

  async function poll() {
    if (document.hidden || S.busy || !S.state) return;
    try {
      const before = S.sig;
      const st = await loadState();
      const inWizard = !st.meeting && (!st.open_proposals.length || S.wizard) && !st.host_proposal;
      if (S.sig !== before && (!inWizard || st.meeting)) render();
      else if (S.sig !== before) renderNotice();
    } catch (e) {
      if (e.code === "invalid_link") fatal(e.message);
    }
  }

  window.addEventListener("hashchange", () => location.reload());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  setInterval(poll, 30000);
  start();
})();
