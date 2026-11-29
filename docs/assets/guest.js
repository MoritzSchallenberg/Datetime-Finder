// Laras persönliche Seite: Sie markiert im Wochenraster, wann sie Zeit hat,
// wählt je Zeit ihre Lieblingsaktivität und schickt das an Moritz.
(function () {
  "use strict";
  const { h, clear, fmtDate, fmtDateShort, fmtTime, fmtRange, rpc, nowLocal } = DT;

  const app = document.getElementById("app");
  const noticeEl = document.getElementById("notice");
  const token = decodeURIComponent((location.hash || "").replace(/^#/, "").trim());
  const DRAFT_KEY = "datetool-avail-" + token.slice(0, 10);

  const FIRST_HOUR = 8;     // erste Zeile: 08:00–09:00
  const LAST_HOUR = 23;     // letzte Zeile: 23:00–24:00
  const MAX_WEEKS = 26;     // so weit kann Lara nach vorn blättern
  const WD_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const WD_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];

  const S = {
    state: null,         // letzter Serverstand
    step: 1,
    cells: new Set(),    // "YYYY-MM-DD|H" = Stunde H bis H+1 (Berliner Zeit)
    choice: {},          // "YYYY-MM-DD|H" -> { activity_id, custom_text } (gilt für den ganzen Block)
    message: "",
    week: 0,             // 0 = aktuelle Woche
    focusKey: null,      // Zelle mit tabindex=0 (Tastaturbedienung)
    editing: false,      // Lara ändert bereits gesendete Zeiten
    busy: false,
    error: "",
    sig: "",
  };

  // ---------- Datumshelfer (reine Kalenderdaten, Berliner Zeit) ----------
  const pad = (n) => String(n).padStart(2, "0");
  const dObj = (ds) => new Date(ds + "T12:00:00Z");
  function addDays(ds, n) { const d = dObj(ds); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  const weekday = (ds) => dObj(ds).getUTCDay();
  const dayNum = (ds) => Number(ds.slice(8, 10));
  const monthName = (ds) => MONTHS[Number(ds.slice(5, 7)) - 1];
  function mondayOf(ds) { return addDays(ds, -((weekday(ds) + 6) % 7)); }
  const hhmm = (hour) => pad(hour) + ":00";
  const longDay = (ds) => `${WD_LONG[weekday(ds)]}, ${dayNum(ds)}. ${monthName(ds)}`;
  const timeSpan = (b) => `${hhmm(b.start)}–${hhmm(b.end)} Uhr`;

  function weekDates(offset) {
    const mon = addDays(mondayOf(nowLocal().date), offset * 7);
    return Array.from({ length: 7 }, (_, i) => addDays(mon, i));
  }
  function isPast(ds, hour) {
    const now = nowLocal();
    if (ds < now.date) return true;
    if (ds > now.date) return false;
    return hour <= Number(now.time.slice(0, 2));
  }
  const key = (ds, hour) => `${ds}|${hour}`;
  function parseKey(k) { const [ds, hs] = k.split("|"); return { ds, hour: Number(hs) }; }

  // ---------- Zellen -> Blöcke ----------
  function blocks() {
    const byDay = {};
    for (const k of S.cells) {
      const { ds, hour } = parseKey(k);
      (byDay[ds] = byDay[ds] || []).push(hour);
    }
    const out = [];
    for (const ds of Object.keys(byDay).sort()) {
      const hours = byDay[ds].sort((a, b) => a - b);
      let start = hours[0], prev = hours[0];
      for (let i = 1; i <= hours.length; i++) {
        if (i < hours.length && hours[i] === prev + 1) { prev = hours[i]; continue; }
        out.push({ ds, start, end: prev + 1, key: key(ds, start) });
        if (i < hours.length) { start = prev = hours[i]; }
      }
    }
    return out;
  }
  function blockChoice(b) {
    for (let hr = b.start; hr < b.end; hr++) {
      const c = S.choice[key(b.ds, hr)];
      if (c) return c;
    }
    return { activity_id: null, custom_text: "" };
  }
  function setBlockChoice(b, c) {
    for (let hr = b.start; hr < b.end; hr++) S.choice[key(b.ds, hr)] = c;
  }
  function dropPastCells() {
    for (const k of [...S.cells]) { const { ds, hour } = parseKey(k); if (isPast(ds, hour)) S.cells.delete(k); }
  }

  // ---------- Entwurf (ergänzend; maßgeblich ist der Server) ----------
  function saveLocal() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ cells: [...S.cells], choice: S.choice, message: S.message, saved_at: Date.now() }));
    } catch (e) { /* privater Modus o. Ä. */ }
  }
  function loadLocal() { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch (e) { return null; } }
  function dropLocal() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* egal */ } }

  function fromServer() {
    S.cells = new Set(); S.choice = {};
    for (const w of S.state.windows || []) {
      const start = Number(w.local_start.slice(0, 2));
      const endH = Number(w.local_end.slice(0, 2)), endM = Number(w.local_end.slice(3, 5));
      const end = endM > 0 ? endH + 1 : endH;
      for (let hr = start; hr < end; hr++) {
        if (hr < FIRST_HOUR || hr > LAST_HOUR) continue;
        const k = key(w.local_date, hr);
        S.cells.add(k);
        if (w.activity_id) S.choice[k] = { activity_id: w.activity_id, custom_text: w.custom_text || "" };
      }
    }
    S.message = S.state.message || "";
  }
  function initDraft() {
    const local = loadLocal();
    const srvTime = S.state.availability_updated_at ? Date.parse(S.state.availability_updated_at) : 0;
    if (local && local.saved_at >= srvTime && Array.isArray(local.cells)) {
      S.cells = new Set(local.cells); S.choice = local.choice || {}; S.message = local.message || "";
      if (S.state.windows.length) S.editing = true; // ungesendete Änderungen weiterbearbeiten
    } else {
      fromServer();
    }
    const activeIds = new Set(acts().map((a) => a.id));
    for (const k of Object.keys(S.choice)) {
      if (S.choice[k] && S.choice[k].activity_id && !activeIds.has(S.choice[k].activity_id)) delete S.choice[k];
    }
    dropPastCells();
    initWeekFromCells(); // erste Woche mit markierten Zeiten anzeigen
  }

  // ---------- Allgemein ----------
  const host = () => (S.state && S.state.host_name) || "Moritz";
  const acts = () => (S.state ? S.state.activities : []);
  const actById = (id) => acts().find((a) => a.id === id);

  function signature(st) {
    return JSON.stringify([st.meeting && [st.meeting.id, st.meeting.sequence, st.meeting.status],
      st.host_proposal && st.host_proposal.id, st.notice, st.availability_updated_at]);
  }
  async function loadState() {
    const st = await rpc("guest_state", { p_token: token });
    S.state = st;
    S.sig = signature(st);
    document.getElementById("demo-banner").hidden = !st.is_demo;
    return st;
  }

  // ---------- Rendering ----------
  function render() {
    renderNotice();
    clear(app);
    if (!S.state) return;
    const st = S.state;
    if (st.host_proposal) app.append(hostProposalCard(st.host_proposal));
    if (st.meeting) { app.append(confirmedView(st.meeting)); return; }
    if (st.windows.length && !S.editing) { app.append(sentView()); return; }
    app.append(wizard());
  }
  function renderNotice() {
    clear(noticeEl);
    const n = S.state && S.state.notice;
    if (n && !S.state.meeting) noticeEl.append(h("p", { class: "callout" }, n));
  }
  const errorBox = () => (S.error ? h("div", { class: "alert", role: "alert" }, S.error) : "");

  function progress() {
    const steps = ["Zeit eintragen", "Aktivität wählen", "Absenden"];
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
    box.append(S.step === 1 ? step1() : S.step === 2 ? step2() : step3());
    return box;
  }
  function go(step) {
    S.step = step; S.error = ""; saveLocal(); render();
    const t = app.querySelector("h2");
    if (t) { t.setAttribute("tabindex", "-1"); t.focus({ preventScroll: true }); }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // ----- Schritt 1: Wochenraster -----
  function step1() {
    const sec = h("section", { "aria-labelledby": "s1h" },
      h("h2", { id: "s1h" }, "Wann hast du Zeit?"),
      h("p", { class: "hint" }, "Tippe die Stunden an, in denen du kannst. Ein Tipp auf den Tag oben markiert den ganzen Tag. Blättere mit den Pfeilen zu weiteren Wochen."));
    sec.append(weekNav(), weekGrid(), h("div", { id: "picked" }));
    const next = h("button", { class: "btn primary", type: "button", id: "next1", onclick: () => { if (blocks().length) go(2); } }, "Weiter");
    const cancel = S.editing ? h("button", { class: "btn", type: "button", onclick: () => { S.editing = false; dropLocal(); fromServer(); S.step = 1; render(); } }, "Abbrechen") : null;
    sec.append(errorBox(), h("div", { class: "actions" }, h("p", { class: "need", id: "need1", "aria-live": "polite" }), h("div", { class: "btns" }, cancel, next)));
    queueMicrotask(updatePicked);
    return sec;
  }

  function weekNav() {
    const days = weekDates(S.week);
    const a = days[0], b = days[6];
    const label = a.slice(0, 7) === b.slice(0, 7)
      ? `${dayNum(a)}.–${dayNum(b)}. ${monthName(b)} ${b.slice(0, 4)}`
      : `${dayNum(a)}. ${monthName(a)} – ${dayNum(b)}. ${monthName(b)} ${b.slice(0, 4)}`;
    const count = (offset) => { const ds = weekDates(offset); return [...S.cells].filter((k) => ds.includes(parseKey(k).ds)).length; };
    const move = (d) => { S.week += d; S.focusKey = null; render(); const el = document.getElementById(d < 0 ? "wk-prev" : "wk-next"); if (el && !el.disabled) el.focus(); else { const o = document.getElementById(d < 0 ? "wk-next" : "wk-prev"); if (o) o.focus(); } };
    const before = S.week > 0 ? Array.from({ length: S.week }, (_, i) => count(i)).reduce((x, y) => x + y, 0) : 0;
    const after = Array.from({ length: MAX_WEEKS - S.week - 1 }, (_, i) => count(S.week + 1 + i)).reduce((x, y) => x + y, 0);
    return h("div", { class: "weeknav" },
      h("button", { class: "btn small", type: "button", id: "wk-prev", disabled: S.week === 0, "aria-label": "Vorherige Woche", onclick: () => move(-1) }, "‹", before ? h("span", { class: "dot", "aria-hidden": "true" }) : null),
      h("strong", { "aria-live": "polite" }, label),
      h("button", { class: "btn small", type: "button", id: "wk-next", disabled: S.week >= MAX_WEEKS - 1, "aria-label": "Nächste Woche", onclick: () => move(1) }, "›", after ? h("span", { class: "dot", "aria-hidden": "true" }) : null));
  }

  function weekGrid() {
    const days = weekDates(S.week);
    const today = nowLocal().date;
    const grid = h("div", { class: "wgrid", role: "grid", "aria-label": "Wochenraster: Stunden antippen, in denen du Zeit hast" });

    // Kopfzeile
    const head = h("div", { class: "wrow head", role: "row" }, h("span", { class: "wtime", role: "columnheader" }, h("span", { class: "sr-only" }, "Uhrzeit")));
    for (const ds of days) {
      const allPast = isPast(ds, LAST_HOUR);
      head.append(h("button", {
        type: "button", class: "wday" + (ds === today ? " today" : ""), role: "columnheader", disabled: allPast,
        "aria-label": `${longDay(ds)}: ganzen Tag markieren oder entfernen`,
        onclick: () => toggleDay(ds),
      }, h("span", { class: "wd" }, WD_SHORT[weekday(ds)]), h("span", { class: "dn" }, String(dayNum(ds)))));
    }
    grid.append(head);

    // Fokus für die Tastatur: markierte oder erste freie Zelle
    const allKeys = [];
    for (let hr = FIRST_HOUR; hr <= LAST_HOUR; hr++) for (const ds of days) if (!isPast(ds, hr)) allKeys.push(key(ds, hr));
    if (!S.focusKey || !allKeys.includes(S.focusKey)) S.focusKey = allKeys.find((k) => S.cells.has(k)) || allKeys[0] || null;

    for (let hr = FIRST_HOUR; hr <= LAST_HOUR; hr++) {
      const row = h("div", { class: "wrow", role: "row" }, h("span", { class: "wtime", role: "rowheader" }, hhmm(hr)));
      for (const ds of days) {
        const k = key(ds, hr);
        const past = isPast(ds, hr);
        row.append(h("button", {
          type: "button", class: "wcell", role: "gridcell", "data-key": k, disabled: past,
          "aria-pressed": S.cells.has(k) ? "true" : "false",
          "aria-label": `${longDay(ds)}, ${hr} bis ${hr + 1} Uhr`,
          tabindex: k === S.focusKey ? "0" : "-1",
        }));
      }
      grid.append(row);
    }
    wireGrid(grid, days);
    return grid;
  }

  function setCell(k, on) {
    if (on) S.cells.add(k); else S.cells.delete(k);
    const el = app.querySelector(`.wcell[data-key="${k}"]`);
    if (el) el.setAttribute("aria-pressed", on ? "true" : "false");
  }
  function changed() { S.error = ""; saveLocal(); updatePicked(); }

  function toggleDay(ds) {
    const keys = [];
    for (let hr = FIRST_HOUR; hr <= LAST_HOUR; hr++) if (!isPast(ds, hr)) keys.push(key(ds, hr));
    const allOn = keys.every((k) => S.cells.has(k));
    keys.forEach((k) => setCell(k, !allOn));
    changed();
  }

  let painting = null, suppressClick = false;
  const stopPainting = () => { if (painting !== null) { painting = null; changed(); } };
  window.addEventListener("pointerup", stopPainting);
  window.addEventListener("pointercancel", stopPainting);

  function wireGrid(grid, days) {
    // Maus/Stift: über mehrere Kästchen ziehen. Touch: antippen (Scrollen bleibt möglich).
    grid.addEventListener("pointerdown", (e) => {
      const cell = e.target.closest(".wcell");
      if (!cell || cell.disabled || e.pointerType === "touch") return;
      painting = cell.getAttribute("aria-pressed") !== "true";
      setCell(cell.dataset.key, painting);
      suppressClick = true;
      e.preventDefault();
      cell.focus();
    });
    grid.addEventListener("pointerover", (e) => {
      if (painting === null) return;
      const cell = e.target.closest(".wcell");
      if (cell && !cell.disabled) setCell(cell.dataset.key, painting);
    });
    grid.addEventListener("click", (e) => {
      const cell = e.target.closest(".wcell");
      if (!cell || cell.disabled) return;
      if (suppressClick) { suppressClick = false; return; }
      setCell(cell.dataset.key, cell.getAttribute("aria-pressed") !== "true");
      changed();
    });
    grid.addEventListener("focusin", (e) => {
      const cell = e.target.closest(".wcell");
      if (!cell) return;
      grid.querySelectorAll('.wcell[tabindex="0"]').forEach((x) => x.setAttribute("tabindex", "-1"));
      cell.setAttribute("tabindex", "0");
      S.focusKey = cell.dataset.key;
    });
    grid.addEventListener("keydown", (e) => {
      const cell = e.target.closest(".wcell");
      if (!cell) return;
      const { ds, hour } = parseKey(cell.dataset.key);
      let col = days.indexOf(ds), row = hour;
      const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (!moves[e.key]) return;
      e.preventDefault();
      const [dc, dr] = moves[e.key];
      for (;;) {
        col += dc; row += dr;
        if (col < 0 || col > 6 || row < FIRST_HOUR || row > LAST_HOUR) return;
        const t = grid.querySelector(`.wcell[data-key="${key(days[col], row)}"]`);
        if (t && !t.disabled) { t.focus(); return; }
      }
    });
  }

  function updatePicked() {
    const box = document.getElementById("picked");
    const btn = document.getElementById("next1");
    const need = document.getElementById("need1");
    if (!box) return;
    const bs = blocks();
    clear(box);
    if (bs.length) {
      box.append(h("h3", {}, bs.length === 1 ? "Deine Zeit" : `Deine Zeiten (${bs.length})`),
        h("ul", { class: "picked" }, bs.map((b) => h("li", {},
          h("span", {}, h("strong", {}, `${WD_SHORT[weekday(b.ds)]} ${dayNum(b.ds)}.${b.ds.slice(5, 7)}.`), " ", timeSpan(b)),
          h("button", { class: "btn small", type: "button", "aria-label": `${longDay(b.ds)}, ${timeSpan(b)} entfernen`, onclick: () => {
            for (let hr = b.start; hr < b.end; hr++) setCell(key(b.ds, hr), false);
            changed();
          } }, "Entfernen")))));
    }
    if (btn) btn.disabled = !bs.length;
    if (need) need.textContent = bs.length ? "" : "Markiere mindestens eine Stunde, in der du Zeit hast.";
    // Punkte an den Wochenpfeilen aktualisieren
    const nav = app.querySelector(".weeknav");
    if (nav) nav.replaceWith(weekNav());
  }

  // ----- Schritt 2: Lieblingsaktivität je Zeit -----
  function step2() {
    const sec = h("section", { "aria-labelledby": "s2h" },
      h("h2", { id: "s2h" }, "Worauf hast du am meisten Lust?"),
      h("p", { class: "hint" }, "Wähle für jede Zeit eine Aktivität – oder lass es offen."));
    blocks().forEach((b, i) => sec.append(blockChoiceGroup(b, i)));
    sec.append(errorBox());
    const back = h("button", { class: "btn", type: "button", onclick: () => go(1) }, "Zurück");
    const next = h("button", { class: "btn primary", type: "button", id: "next2", onclick: () => { if (step2Valid()) go(3); else updateStep2(true); } }, "Weiter");
    sec.append(h("div", { class: "actions" }, h("p", { class: "need", id: "need2", "aria-live": "polite" }), h("div", { class: "btns" }, back, next)));
    queueMicrotask(() => updateStep2(false));
    return sec;
  }

  function blockChoiceGroup(b, i) {
    const c = blockChoice(b);
    const name = "act-" + i;
    const mins = (b.end - b.start) * 60;
    const options = [{ id: null, name: "Egal", icon: "🤷", kind: "none" }, ...acts()];
    const isCustom = (actById(c.activity_id) || {}).kind === "custom";
    const customWrap = h("div", { class: "field", hidden: !isCustom },
      h("label", { for: name + "-custom" }, "Deine Idee"),
      h("input", { id: name + "-custom", type: "text", maxlength: "200", value: c.custom_text || "", placeholder: "z. B. Eislaufen",
        "aria-describedby": name + "-err",
        oninput: (e) => { setBlockChoice(b, { ...blockChoice(b), custom_text: e.target.value }); saveLocal(); updateStep2(false); } }),
      h("span", { class: "field-error", id: name + "-err" }));
    return h("fieldset", { class: "group block" },
      h("legend", {}, longDay(b.ds), h("span", { class: "sub" }, " · " + timeSpan(b))),
      h("div", { class: "chips" }, options.map((a) => {
        const checked = (c.activity_id || null) === a.id;
        const tooLong = a.duration_min && a.duration_min > mins;
        return h("label", { class: "chip" + (tooLong ? " long" : "") },
          h("input", { type: "radio", class: "sr-input", name, checked, onchange: () => {
            setBlockChoice(b, { activity_id: a.id, custom_text: a.kind === "custom" ? blockChoice(b).custom_text || "" : "" });
            customWrap.hidden = a.kind !== "custom";
            if (a.kind === "custom") setTimeout(() => customWrap.querySelector("input").focus(), 0);
            saveLocal(); updateStep2(false);
          } }),
          h("span", { "aria-hidden": "true" }, a.icon || "•"), " ", a.name,
          tooLong ? h("span", { class: "sr-only" }, ` (dauert etwa ${a.duration_min} Minuten, länger als diese Zeit)`) : null);
      })),
      customWrap,
      h("p", { class: "hint small long-hint" }, longHint(c, mins)));
  }
  function longHint(c, mins) {
    const a = actById(c.activity_id);
    return a && a.duration_min && a.duration_min > mins ? `${a.name} dauert meist etwa ${a.duration_min} Min. – etwas länger als diese Zeit.` : "";
  }

  function missingCustom() {
    return blocks().filter((b) => { const c = blockChoice(b); const a = actById(c.activity_id); return a && a.kind === "custom" && !(c.custom_text || "").trim(); });
  }
  const step2Valid = () => missingCustom().length === 0;
  function updateStep2(showErrors) {
    const bs = blocks();
    bs.forEach((b, i) => {
      const err = document.getElementById(`act-${i}-err`);
      const c = blockChoice(b);
      const a = actById(c.activity_id);
      const miss = a && a.kind === "custom" && !(c.custom_text || "").trim();
      if (err && (showErrors || !miss)) err.textContent = miss ? "Bitte beschreibe kurz deine Idee." : "";
      const hint = err && err.closest("fieldset").querySelector(".long-hint");
      if (hint) hint.textContent = longHint(c, (b.end - b.start) * 60);
    });
    const need = document.getElementById("need2");
    if (need) need.textContent = step2Valid() ? "" : "Bitte beschreibe deine eigene Idee oder wähle etwas anderes.";
  }

  // ----- Schritt 3: Zusammenfassung + Senden -----
  function choiceLabel(c) {
    const a = actById(c.activity_id);
    if (!a) return "egal";
    return a.kind === "custom" ? `${a.icon || "✏️"} ${(c.custom_text || "").trim()}` : `${a.icon ? a.icon + " " : ""}${a.name}`;
  }
  function step3() {
    const bs = blocks();
    const sec = h("section", { "aria-labelledby": "s3h" },
      h("h2", { id: "s3h" }, "Alles richtig?"),
      h("ul", { class: "summary-list" }, bs.map((b) => h("li", {},
        h("span", { class: "title" }, longDay(b.ds)),
        h("span", { class: "sub" }, `${timeSpan(b)} · ${choiceLabel(blockChoice(b))}`)))),
      h("div", { class: "field" },
        h("label", { for: "message" }, `Nachricht an ${host()} (optional)`),
        h("textarea", { id: "message", rows: "3", maxlength: "1000", value: S.message,
          oninput: (e) => { S.message = e.target.value; saveLocal(); } })),
      h("p", { class: "hint" }, `${host()} sucht daraus einen Termin aus. Du siehst ihn dann hier auf dieser Seite und kannst ihn in deinen Kalender übernehmen.`),
      errorBox());
    const back = h("button", { class: "btn", type: "button", onclick: () => go(2) }, "Zurück");
    const send = h("button", { class: "btn primary", type: "button", id: "send", disabled: S.busy, onclick: submit },
      S.busy ? "Wird gesendet …" : `An ${host()} senden`);
    sec.append(h("div", { class: "actions" }, h("div", { class: "btns" }, back, send)));
    return sec;
  }

  async function submit() {
    if (S.busy) return;
    dropPastCells();
    const bs = blocks();
    if (!bs.length) { S.error = "Deine markierten Zeiten liegen inzwischen in der Vergangenheit. Bitte wähle neue."; go(1); return; }
    S.busy = true; S.error = ""; render();
    const windows = bs.map((b) => {
      const c = blockChoice(b);
      const a = actById(c.activity_id);
      return { date: b.ds, start: hhmm(b.start), end: hhmm(b.end), activity_id: a ? a.id : null,
        custom_text: a && a.kind === "custom" ? (c.custom_text || "").trim() : "" };
    });
    try {
      await rpc("guest_save_availability", { p_token: token, p_windows: windows, p_message: S.message });
      dropLocal();
      S.busy = false; S.editing = false; S.step = 1;
      await loadState();
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (e) {
      S.busy = false;
      if (e.code === "invalid_link") return fatal(e.message);
      S.error = e.message;
      if (e.code === "already_confirmed") { await loadState().catch(() => {}); S.editing = false; }
      if (["past", "overlap", "too_far", "invalid_time", "no_windows"].includes(e.code)) S.step = 1;
      if (["custom_empty", "activity_unavailable"].includes(e.code)) S.step = 2;
      if (e.code === "activity_unavailable") await loadState().catch(() => {});
      render();
    }
  }

  // ----- Status-Ansichten -----
  function details(rows) {
    return h("dl", { class: "details" }, rows.filter(Boolean).map(([k, v]) => [h("dt", {}, k), h("dd", {}, v)]));
  }

  function sentView() {
    const st = S.state;
    const upcoming = st.windows.filter((w) => !w.past);
    const box = h("section", { class: "status pending", "aria-labelledby": "sent-h" },
      h("h2", { id: "sent-h" }, `Deine Zeiten sind bei ${host()} angekommen.`),
      h("p", {}, `${host()} sucht daraus einen Termin aus. Sobald der Termin feststeht, siehst du ihn hier.`));
    if (upcoming.length) {
      box.append(h("ul", { class: "summary-list" }, upcoming.map((w) => h("li", {},
        h("span", { class: "title" }, fmtDateShort(w.start)),
        h("span", { class: "sub" }, `${w.local_start}–${w.local_end} Uhr · ${w.activity_kind === "custom" ? "✏️ " + w.custom_text : w.activity_name ? (w.icon ? w.icon + " " : "") + w.activity_name : "egal"}`)))));
    } else {
      box.append(h("p", { class: "callout" }, "Alle deine Zeiten liegen inzwischen in der Vergangenheit. Trag gern neue ein."));
    }
    if (st.message) box.append(details([["Deine Nachricht", st.message]]));
    box.append(h("div", { class: "btns" }, h("button", { class: "btn" + (upcoming.length ? "" : " primary"), type: "button", onclick: () => {
      S.editing = true; fromServer(); dropPastCells(); S.week = 0; initWeekFromCells(); go(1);
    } }, upcoming.length ? "Zeiten ändern" : "Neue Zeiten eintragen")));
    return box;
  }
  function initWeekFromCells() {
    const first = blocks()[0];
    if (!first) return;
    const diff = Math.round((dObj(mondayOf(first.ds)) - dObj(mondayOf(nowLocal().date))) / (7 * 864e5));
    S.week = Math.max(0, Math.min(MAX_WEEKS - 1, diff));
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
      if (S.sig === before) return;
      const inWizard = !st.meeting && !st.host_proposal && (S.editing || !st.windows.length);
      if (!inWizard) render(); else renderNotice();
    } catch (e) {
      if (e.code === "invalid_link") fatal(e.message);
    }
  }

  window.addEventListener("hashchange", () => location.reload());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });
  setInterval(poll, 30000);
  start();
})();
