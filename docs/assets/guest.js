// Laras persönliche Seite: Zeiten auswählen, Wünsche je Zeit, an Moritz senden.
// Mit ?vorschau öffnet die Verwaltung eine Vorschau (nichts wird gesendet).
(function () {
  "use strict";
  const { h, clear, icon, CATEGORIES, fmtDate, fmtTime, fmtRange, rpc, nowLocal, newKey } = DT;

  const app = document.getElementById("app");
  const noticeEl = document.getElementById("notice");
  const params = new URLSearchParams(location.search);
  const PREVIEW = params.has("vorschau");
  const PREVIEW_DEMO = params.get("vorschau") === "demo";
  // Der Token steht nach „#“ und wird nie an einen Server übertragen. Die Seite
  // ändert den „#“-Teil nie selbst; Navigation passiert nur im Speicher.
  const token = PREVIEW ? "" : decodeURIComponent((location.hash || "").replace(/^#/, "").trim());
  const DRAFT_KEY = PREVIEW ? "datetool-preview-draft" : "datetool-wishes-" + token.slice(0, 10);

  const MAX_DAYS = 182;     // so weit kann Lara nach vorn wählen
  const WD_SHORT = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
  const WD_LONG = ["Sonntag", "Montag", "Dienstag", "Mittwoch", "Donnerstag", "Freitag", "Samstag"];
  const MONTHS = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const MON_SHORT = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
  const wide = window.matchMedia("(min-width: 720px)");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  const S = {
    state: null,
    step: 1,
    cells: new Set(),   // "YYYY-MM-DD|H" = Stunde H bis H+1 (Berliner Zeit)
    choice: {},         // Zelle -> Wunsch { ids, fav, mode, custom, customOn }
    message: "",
    drink: false,
    day: null,          // ausgewählter Tag (Tagesansicht)
    week: 0,            // Woche relativ zur Woche von „heute“ (Rasteransicht)
    focusKey: null,
    openBlock: null,    // aufgeklappter Block in Schritt 2
    filter: "alle",
    pendingCopy: null,  // Block, dessen Wünsche nach Rückfrage übernommen werden sollen
    reqKey: null,       // Wiederholungsschlüssel für das Absenden
    editing: false,
    justSent: false,
    previewSent: null,
    busy: false,
    error: "",
    sig: "",
  };

  // ---------- Datum (reine Kalenderdaten, Europe/Berlin) ----------
  const pad = (n) => String(n).padStart(2, "0");
  const dObj = (ds) => new Date(ds + "T12:00:00Z");
  function addDays(ds, n) { const d = dObj(ds); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
  const weekday = (ds) => dObj(ds).getUTCDay();
  const dayNum = (ds) => Number(ds.slice(8, 10));
  const monIdx = (ds) => Number(ds.slice(5, 7)) - 1;
  const mondayOf = (ds) => addDays(ds, -((weekday(ds) + 6) % 7));
  const hhmm = (hour) => pad(hour) + ":00";
  const longDay = (ds) => `${WD_LONG[weekday(ds)]}, ${dayNum(ds)}. ${MONTHS[monIdx(ds)]}`;
  const shortDay = (ds) => `${WD_SHORT[weekday(ds)]} ${dayNum(ds)}.${pad(monIdx(ds) + 1)}.`;
  const timeSpan = (b) => `${hhmm(b.start)}–${hhmm(b.end)} Uhr`;
  const today = () => nowLocal().date;
  const key = (ds, hour) => `${ds}|${hour}`;
  function parseKey(k) { const [ds, hs] = k.split("|"); return { ds, hour: Number(hs) }; }
  const weeksBetween = (a, b) => Math.round((dObj(mondayOf(b)) - dObj(mondayOf(a))) / (7 * 864e5));
  const fmtShortDate = (ds) => `${dayNum(ds)}.${pad(monIdx(ds) + 1)}.`;

  const hStart = () => S.state.settings.day_start;
  const hEnd = () => S.state.settings.day_end;   // exklusiv: letzte Stunde = hEnd-1
  function isPast(ds, hour) {
    const now = nowLocal();
    if (ds < now.date) return true;
    if (ds > now.date) return false;
    return hour <= Number(now.time.slice(0, 2));
  }
  const hoursOf = (ds) => { const out = []; for (let hr = hStart(); hr < hEnd(); hr++) if (!isPast(ds, hr)) out.push(hr); return out; };
  function firstOpenDay() {
    let ds = today();
    for (let i = 0; i < 14 && !hoursOf(ds).length; i++) ds = addDays(ds, 1);
    return ds;
  }
  const lastDay = () => addDays(today(), MAX_DAYS);
  const quickRanges = () => [...(S.state.settings.quick_ranges || []), { label: "Ganzer Tag", from: hStart(), to: hEnd() }];

  // ---------- Wünsche ----------
  const emptyChoice = () => ({ ids: [], fav: null, mode: null, custom: "", customOn: false });
  const hasCustom = (c) => c.customOn && c.custom.trim() !== "";
  const isComplete = (c) => Boolean(c.mode) || c.ids.length > 0 || hasCustom(c);
  const isBlank = (c) => !c || (!c.mode && !(c.ids || []).length && !c.customOn && !c.custom);
  function norm(c) { return { ids: [...(c.ids || [])].sort((x, y) => x - y), fav: c.fav || null, mode: c.mode || null, custom: c.customOn ? (c.custom || "").trim() : "" }; }
  const sameChoice = (a, b) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));

  // ---------- Zellen -> Blöcke (nur direkt zusammenhängende Stunden) ----------
  function blocks() {
    const byDay = {};
    for (const k of S.cells) { const { ds, hour } = parseKey(k); (byDay[ds] = byDay[ds] || []).push(hour); }
    const out = [];
    for (const ds of Object.keys(byDay).sort()) {
      const hours = byDay[ds].sort((a, b) => a - b);
      let start = hours[0], prev = hours[0];
      for (let i = 1; i <= hours.length; i++) {
        if (i < hours.length && hours[i] === prev + 1) { prev = hours[i]; continue; }
        out.push({ ds, start, end: prev + 1, key: key(ds, start) });
        if (i < hours.length) start = prev = hours[i];
      }
    }
    return out;
  }
  // Wunsch eines Blocks. Haben Teile verschiedene Wünsche (z. B. nach dem
  // Zusammenfügen zweier Zeiten), wird nichts überschrieben: Die Wünsche werden
  // zusammengeführt angezeigt und Lara bestätigt oder ändert sie.
  function blockChoice(b) {
    const found = [];
    for (let hr = b.start; hr < b.end; hr++) {
      const c = S.choice[key(b.ds, hr)];
      if (!isBlank(c) && !found.some((x) => sameChoice(x, c))) found.push(c);
    }
    if (!found.length) return { choice: emptyChoice(), conflict: false };
    if (found.length === 1) return { choice: { ...emptyChoice(), ...found[0], ids: [...(found[0].ids || [])] }, conflict: false };
    const ids = [...new Set(found.flatMap((c) => c.ids || []))];
    const favs = [...new Set(found.map((c) => c.fav).filter(Boolean))];
    const modes = [...new Set(found.map((c) => c.mode || ""))];
    const customs = [...new Set(found.filter((c) => c.customOn && (c.custom || "").trim()).map((c) => c.custom.trim()))];
    let mode = modes.length === 1 ? modes[0] || null : (modes.includes("surprise") ? "surprise" : null);
    if (mode === "open" && (ids.length || customs.length)) mode = null;
    return {
      choice: { ids: mode === "open" ? [] : ids, fav: favs.length === 1 ? favs[0] : null, mode,
        custom: customs.join(" / "), customOn: customs.length > 0 },
      conflict: true, parts: found,
    };
  }
  function setBlockChoice(b, c) {
    for (let hr = b.start; hr < b.end; hr++) S.choice[key(b.ds, hr)] = { ...c, ids: [...c.ids] };
  }
  function dropPastCells() {
    for (const k of [...S.cells]) { const { ds, hour } = parseKey(k); if (isPast(ds, hour)) S.cells.delete(k); }
  }

  // ---------- Entwurf (ergänzend; maßgeblich ist der Server) ----------
  function saveLocal() { S.reqKey = null; persist(); } // geänderte Eingaben = neue Anfrage
  function persist() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ v: 3, cells: [...S.cells], choice: S.choice, message: S.message,
        drink: S.drink, reqKey: S.reqKey, saved_at: Date.now() }));
    } catch (e) { /* privater Modus o. Ä. */ }
  }
  function loadLocal() { try { const d = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); return d && d.v === 3 ? d : null; } catch (e) { return null; } }
  function dropLocal() { try { localStorage.removeItem(DRAFT_KEY); } catch (e) { /* egal */ } }

  // Gespeicherten Stand vom Server in Zellen und Wünsche übertragen.
  function fromServer() {
    S.cells = new Set(); S.choice = {};
    for (const w of S.state.windows || []) {
      const start = Number(w.local_start.slice(0, 2));
      const endH = Number(w.local_end.slice(0, 2)), endM = Number(w.local_end.slice(3, 5));
      const end = endM > 0 ? endH + 1 : endH;
      const c = { ids: [...(w.activity_ids || [])], fav: w.favorite_id || null, mode: w.mode || null,
        custom: w.custom_text || "", customOn: Boolean(w.custom_text) };
      for (let hr = start; hr < end; hr++) {
        if (hr < hStart() || hr >= hEnd()) continue;
        const k = key(w.local_date, hr);
        S.cells.add(k); S.choice[k] = c;
      }
    }
    S.message = S.state.message || "";
    S.drink = Boolean(S.state.drink_wish);
  }
  function initDraft() {
    const local = loadLocal();
    const srvTime = S.state.availability_updated_at ? Date.parse(S.state.availability_updated_at) : 0;
    if (local && local.saved_at >= srvTime && Array.isArray(local.cells) && local.cells.length) {
      S.cells = new Set(local.cells); S.choice = local.choice || {}; S.message = local.message || "";
      S.drink = Boolean(local.drink); S.reqKey = local.reqKey || null;
      if (S.state.windows.length) S.editing = true; // ungesendete Änderungen weiterbearbeiten
      // Im Entwurf nicht mehr angebotene Wünsche entfernen (gespeicherte Antworten bleiben unberührt).
      const offered = new Set(acts().map((a) => a.id));
      for (const c of Object.values(S.choice)) {
        if (!c) continue;
        c.ids = (c.ids || []).filter((id) => offered.has(id));
        if (c.fav && !c.ids.includes(c.fav)) c.fav = null;
      }
    } else {
      fromServer();
    }
    dropPastCells();
    jumpTo(blocks()[0] ? blocks()[0].ds : firstOpenDay());
  }
  function jumpTo(ds) {
    const first = firstOpenDay();
    S.day = ds < first ? first : ds;
    S.week = Math.max(0, weeksBetween(today(), S.day));
  }

  // ---------- Allgemein ----------
  const host = () => (S.state && S.state.host_name) || "Moritz";
  const acts = () => (S.state ? S.state.activities : []);
  const actById = (id) => acts().find((a) => a.id === id);
  const inSeason = (a, ds) => (!a.available_from || ds >= a.available_from) && (!a.available_until || ds <= a.available_until);

  function signature(st) {
    return JSON.stringify([st.meeting && [st.meeting.id, st.meeting.sequence, st.meeting.status],
      st.host_proposal && st.host_proposal.id, st.notice, st.availability_updated_at]);
  }
  function adminToken() {
    try { const s = JSON.parse(localStorage.getItem("datetool-admin-session") || "null"); return s && s.expires_at > Date.now() / 1000 ? s.access_token : null; }
    catch (e) { return null; }
  }
  async function loadState() {
    let st;
    if (PREVIEW) {
      const t = adminToken();
      if (!t) throw new DT.ApiError("preview_login", "Für die Vorschau bitte zuerst in der Verwaltung anmelden.");
      st = await rpc("admin_preview_state", { p_demo: PREVIEW_DEMO }, t);
    } else {
      st = await rpc("guest_state", { p_token: token });
    }
    S.state = st;
    S.sig = signature(st);
    const banner = document.getElementById("demo-banner");
    banner.hidden = !(st.is_demo || PREVIEW);
    banner.textContent = PREVIEW ? "VORSCHAU – so sieht die Einladung aus. Nichts wird gesendet." : "DEMOMODUS – fiktive Daten";
    return st;
  }

  // ---------- Rendering ----------
  function render() {
    renderNotice();
    clear(app);
    stopCountdown();
    if (!S.state) return;
    const st = S.state;
    if (PREVIEW && S.previewSent) { app.append(previewSentView()); return; }
    if (st.host_proposal) app.append(hostProposalCard(st.host_proposal));
    if (st.meeting) { app.append(ticketView(st.meeting)); return; }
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
    const steps = ["Zeit", "Wünsche", "Absenden"];
    return h("ol", { class: "progress", "aria-label": "Fortschritt" },
      steps.map((t, i) => {
        const n = i + 1;
        const cls = n < S.step ? "done" : n === S.step ? "current" : "";
        return h("li", { class: cls, "aria-current": n === S.step ? "step" : null },
          h("span", { class: "num", "aria-hidden": "true" }, n < S.step ? icon("check") : String(n)),
          h("span", { class: "label" }, t),
          n < S.step ? h("span", { class: "sr-only" }, " (erledigt)") : null);
      }));
  }
  function wizard() {
    const box = h("div", { class: "wizard" }, progress());
    const sec = S.step === 1 ? step1() : S.step === 2 ? step2() : step3();
    sec.classList.add("step-enter");
    box.append(sec);
    return box;
  }
  function go(step) {
    S.step = step; S.error = ""; S.pendingCopy = null; persist(); render();
    const t = app.querySelector("h2");
    if (t) { t.setAttribute("tabindex", "-1"); t.focus({ preventScroll: true }); }
    window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
  }

  // ===================== Schritt 1: Zeiten =====================
  function step1() {
    const sec = h("section", { "aria-labelledby": "s1h" },
      h("h2", { id: "s1h" }, "Wann passt es dir?"),
      h("p", { class: "hint" }, "Such dir alle Zeiten aus, die für dich passen."));
    sec.append(h("div", { id: "picker" }, wide.matches ? weekPicker() : dayPicker()));
    sec.append(h("div", { id: "picked" }));
    const next = h("button", { class: "btn primary", type: "button", id: "next1", onclick: () => { if (blocks().length) { openFirstIncomplete(); go(2); } } }, "Weiter zu den Wünschen");
    const cancel = S.editing ? h("button", { class: "btn", type: "button", onclick: cancelEdit }, "Abbrechen") : null;
    sec.append(errorBox(), h("div", { class: "actions sticky" }, h("p", { class: "need", id: "need1", "aria-live": "polite" }), h("div", { class: "btns" }, cancel, next)));
    queueMicrotask(updatePicked);
    return sec;
  }
  function cancelEdit() { S.editing = false; dropLocal(); fromServer(); S.step = 1; render(); }

  function setCell(k, on) {
    if (on) S.cells.add(k); else S.cells.delete(k);
    app.querySelectorAll(`[data-key="${k}"]`).forEach((el) => el.setAttribute("aria-pressed", on ? "true" : "false"));
  }
  function changed() { S.error = ""; saveLocal(); updatePicked(); refreshPickerMarks(); }
  function toggleHours(ds, hours) {
    const keys = hours.filter((hr) => !isPast(ds, hr)).map((hr) => key(ds, hr));
    if (!keys.length) return;
    const allOn = keys.every((k) => S.cells.has(k));
    keys.forEach((k) => setCell(k, !allOn));
    changed();
  }
  function rangeHours(r) { const out = []; for (let hr = Math.max(r.from, hStart()); hr < Math.min(r.to, hEnd()); hr++) out.push(hr); return out; }

  // ----- Tagesansicht (Smartphone) -----
  function dayPicker() {
    const box = h("div", { class: "daypicker" });
    const strip = h("div", { class: "daystrip", role: "group", "aria-label": "Tag auswählen" });
    let ds = firstOpenDay(), lastMonth = -1;
    const end = lastDay();
    while (ds <= end) {
      const d = ds;
      const count = [...S.cells].filter((k) => k.startsWith(d + "|")).length;
      const m = monIdx(d);
      strip.append(h("button", {
        type: "button", class: "daypill" + (d === S.day ? " current" : "") + (count ? " has" : ""), "data-day": d,
        "aria-pressed": d === S.day ? "true" : "false",
        "aria-label": `${longDay(d)}${count ? `, ${count} ${count === 1 ? "Stunde" : "Stunden"} ausgewählt` : ""}`,
        onclick: () => { S.day = d; S.week = Math.max(0, weeksBetween(today(), d)); rerenderPicker(true); },
      }, h("span", { class: "mo" }, m !== lastMonth ? MON_SHORT[m] : " "),
        h("span", { class: "wd" }, WD_SHORT[weekday(d)]), h("span", { class: "dn" }, String(dayNum(d))),
        h("span", { class: "dot", "aria-hidden": "true" })));
      lastMonth = m;
      ds = addDays(ds, 1);
    }
    box.append(strip);

    const day = S.day;
    const hours = hoursOf(day);
    box.append(h("h3", { class: "dayhead" }, longDay(day)));
    const quick = h("div", { class: "quick", role: "group", "aria-label": "Schnellauswahl für diesen Tag" });
    for (const r of quickRanges()) {
      const hrs = rangeHours(r).filter((hr) => !isPast(day, hr));
      const on = hrs.length > 0 && hrs.every((hr) => S.cells.has(key(day, hr)));
      quick.append(h("button", { type: "button", class: "qbtn", disabled: !hrs.length, "aria-pressed": on ? "true" : "false",
        "aria-label": `${r.label}, ${r.from} bis ${r.to} Uhr`, onclick: () => { toggleHours(day, hrs); rerenderPicker(false); } },
        icon("check", "ck"), r.label, h("span", { class: "qsub", "aria-hidden": "true" }, ` ${pad(r.from)}–${pad(r.to)}`)));
    }
    box.append(quick);
    if (!hours.length) {
      box.append(h("p", { class: "empty" }, "An diesem Tag ist keine Stunde mehr frei wählbar."));
      return box;
    }
    const grid = h("div", { class: "hourgrid", role: "group", "aria-label": `Stunden am ${longDay(day)}` });
    for (const hr of hours) {
      const k = key(day, hr);
      grid.append(h("button", { type: "button", class: "hourbtn", "data-key": k, "aria-pressed": S.cells.has(k) ? "true" : "false",
        "aria-label": `${hr} bis ${hr + 1} Uhr`,
        onclick: (e) => { setCell(k, e.currentTarget.getAttribute("aria-pressed") !== "true"); changed(); } },
        icon("check", "ck"), h("span", {}, `${pad(hr)}–${pad(hr + 1)}`)));
    }
    box.append(grid);
    return box;
  }

  // ----- Wochenraster (größere Bildschirme) -----
  function weekDates(offset) { const mon = addDays(mondayOf(today()), offset * 7); return Array.from({ length: 7 }, (_, i) => addDays(mon, i)); }
  const maxWeek = () => weeksBetween(today(), lastDay());
  function weekPicker() {
    const box = h("div", {});
    const days = weekDates(S.week);
    const a = days[0], b = days[6];
    const label = monIdx(a) === monIdx(b) ? `${dayNum(a)}.–${dayNum(b)}. ${MONTHS[monIdx(b)]} ${b.slice(0, 4)}`
      : `${dayNum(a)}. ${MONTHS[monIdx(a)]} – ${dayNum(b)}. ${MONTHS[monIdx(b)]} ${b.slice(0, 4)}`;
    const move = (d) => {
      S.week = Math.min(maxWeek(), Math.max(0, S.week + d)); S.focusKey = null; rerenderPicker(false);
      const el = document.getElementById(d < 0 ? "wk-prev" : "wk-next");
      if (el && !el.disabled) el.focus(); else { const o = document.getElementById(d < 0 ? "wk-next" : "wk-prev"); if (o) o.focus(); }
    };
    box.append(h("div", { class: "weeknav" },
      h("button", { class: "btn icon-btn", type: "button", id: "wk-prev", disabled: S.week === 0, "aria-label": "Vorherige Woche", onclick: () => move(-1) }, icon("left")),
      h("strong", { "aria-live": "polite" }, label),
      h("button", { class: "btn icon-btn", type: "button", id: "wk-next", disabled: S.week >= maxWeek(), "aria-label": "Nächste Woche", onclick: () => move(1) }, icon("right"))));

    const grid = h("div", { class: "wgrid", role: "grid", "aria-label": "Wochenraster: Stunden auswählen, in denen du Zeit hast" });
    const head = h("div", { class: "wrow head", role: "row" }, h("span", { class: "wtime", role: "columnheader" }, h("span", { class: "sr-only" }, "Uhrzeit")));
    for (const ds of days) {
      head.append(h("button", { type: "button", class: "wday" + (ds === today() ? " today" : ""), role: "columnheader",
        disabled: !hoursOf(ds).length, "aria-label": `${longDay(ds)}: alle angebotenen Stunden markieren oder entfernen`,
        onclick: () => toggleHours(ds, hoursOf(ds)) },
        h("span", { class: "wd" }, WD_SHORT[weekday(ds)]), h("span", { class: "dn" }, String(dayNum(ds)))));
    }
    grid.append(head);
    const allKeys = [];
    for (let hr = hStart(); hr < hEnd(); hr++) for (const ds of days) if (!isPast(ds, hr)) allKeys.push(key(ds, hr));
    if (!S.focusKey || !allKeys.includes(S.focusKey)) S.focusKey = allKeys.find((k) => S.cells.has(k)) || allKeys[0] || null;
    for (let hr = hStart(); hr < hEnd(); hr++) {
      const row = h("div", { class: "wrow", role: "row" }, h("span", { class: "wtime", role: "rowheader" }, hhmm(hr)));
      for (const ds of days) {
        const k = key(ds, hr);
        row.append(h("button", { type: "button", class: "wcell", role: "gridcell", "data-key": k, disabled: isPast(ds, hr),
          "aria-pressed": S.cells.has(k) ? "true" : "false", "aria-label": `${longDay(ds)}, ${hr} bis ${hr + 1} Uhr`,
          tabindex: k === S.focusKey ? "0" : "-1" }, icon("check", "ck")));
      }
      grid.append(row);
    }
    wireGrid(grid, days);
    box.append(grid);
    queueMicrotask(refreshPickerMarks);
    return box;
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
      const moves = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      if (!moves[e.key]) return;
      e.preventDefault();
      const { ds, hour } = parseKey(cell.dataset.key);
      let col = days.indexOf(ds), row = hour;
      const [dc, dr] = moves[e.key];
      for (;;) {
        col += dc; row += dr;
        if (col < 0 || col > 6 || row < hStart() || row >= hEnd()) return;
        const t = grid.querySelector(`.wcell[data-key="${key(days[col], row)}"]`);
        if (t && !t.disabled) { t.focus(); return; }
      }
    });
  }
  // Neu zeichnen; beim Tageswechsel scrollt der Streifen zum gewählten Tag.
  function rerenderPicker(centerDay) {
    const box = document.getElementById("picker");
    if (!box) return;
    const old = box.querySelector(".daystrip");
    const scroll = old ? old.scrollLeft : null;
    const active = document.activeElement;
    const focusDay = active && active.dataset && active.dataset.day;
    const focusQuick = active && active.classList && active.classList.contains("qbtn") ? [...box.querySelectorAll(".qbtn")].indexOf(active) : -1;
    clear(box).append(wide.matches ? weekPicker() : dayPicker());
    const strip = box.querySelector(".daystrip");
    if (strip) {
      if (scroll !== null) strip.scrollLeft = scroll;
      if (centerDay || scroll === null) centerStrip(strip);
    }
    if (focusDay) { const el = box.querySelector(`[data-day="${S.day}"]`); if (el) el.focus({ preventScroll: true }); }
    if (focusQuick >= 0) { const el = box.querySelectorAll(".qbtn")[focusQuick]; if (el) el.focus({ preventScroll: true }); }
  }
  function centerStrip(strip) {
    const cur = strip.querySelector(".current");
    if (cur) strip.scrollTo({ left: cur.offsetLeft - strip.clientWidth / 2 + cur.clientWidth / 2, behavior: "auto" });
  }
  function refreshPickerMarks() {
    app.querySelectorAll(".daypill").forEach((p) => p.classList.toggle("has", [...S.cells].some((k) => k.startsWith(p.dataset.day + "|"))));
    const nav = app.querySelector(".weeknav");
    if (nav) {
      const days = weekDates(S.week);
      const setDot = (btn, on) => { if (!btn) return; const d = btn.querySelector(".dot"); if (on && !d) btn.append(h("span", { class: "dot", "aria-hidden": "true" })); if (!on && d) d.remove(); };
      setDot(nav.querySelector("#wk-prev"), [...S.cells].some((k) => parseKey(k).ds < days[0]));
      setDot(nav.querySelector("#wk-next"), [...S.cells].some((k) => parseKey(k).ds > days[6]));
    }
    const ranges = quickRanges();
    app.querySelectorAll(".qbtn").forEach((btn, i) => {
      const hrs = rangeHours(ranges[i]).filter((hr) => !isPast(S.day, hr));
      btn.setAttribute("aria-pressed", hrs.length && hrs.every((hr) => S.cells.has(key(S.day, hr))) ? "true" : "false");
    });
  }
  function updatePicked() {
    const box = document.getElementById("picked");
    if (!box) return;
    const bs = blocks();
    clear(box);
    if (bs.length) {
      box.append(h("h3", { class: "picked-h" }, icon("heart", "tiny"), bs.length === 1 ? " Deine Zeit" : ` Deine Zeiten (${bs.length})`),
        h("ul", { class: "picked" }, bs.map((b) => h("li", {},
          h("button", { class: "linkish", type: "button", "aria-label": `${longDay(b.ds)}, ${timeSpan(b)} bearbeiten`,
            onclick: () => { jumpTo(b.ds); rerenderPicker(true); document.getElementById("picker").scrollIntoView({ behavior: reduceMotion.matches ? "auto" : "smooth", block: "start" }); } },
            h("strong", {}, shortDay(b.ds)), " ", timeSpan(b)),
          h("button", { class: "btn icon-btn small", type: "button", "aria-label": `${longDay(b.ds)}, ${timeSpan(b)} entfernen`, onclick: () => {
            for (let hr = b.start; hr < b.end; hr++) setCell(key(b.ds, hr), false);
            changed();
          } }, icon("x"))))));
    }
    const btn = document.getElementById("next1"), need = document.getElementById("need1");
    if (btn) btn.disabled = !bs.length;
    if (need) need.textContent = bs.length ? "" : "Wähle mindestens eine Stunde aus.";
  }
  wide.addEventListener("change", () => { if (S.state && S.step === 1 && document.getElementById("picker")) rerenderPicker(true); });

  // ===================== Schritt 2: Wünsche =====================
  const blockOk = (b) => { const r = blockChoice(b); return !r.conflict && isComplete(r.choice); };
  function openFirstIncomplete() {
    const bs = blocks();
    const inc = bs.find((b) => !blockOk(b));
    S.openBlock = (inc || bs[0] || {}).key || null;
  }
  function step2() {
    const bs = blocks();
    if (S.openBlock && !bs.some((b) => b.key === S.openBlock)) S.openBlock = null;
    const sec = h("section", { "aria-labelledby": "s2h" },
      h("h2", { id: "s2h" }, "Worauf hast du Lust?"),
      h("p", { class: "hint" }, "Du darfst dir auch mehrere Sachen wünschen. Mit dem Stern markierst du deinen Favoriten."));
    bs.forEach((b, i) => sec.append(h("div", { id: "blk-" + i, class: "blkwrap" }, blockCard(b, i))));
    sec.append(drinkToggle(), errorBox());
    const back = h("button", { class: "btn", type: "button", onclick: () => go(1) }, "Zurück");
    const next = h("button", { class: "btn primary", type: "button", id: "next2", onclick: () => {
      const bad = bs.findIndex((b) => !blockOk(b));
      if (bad < 0) return go(3);
      S.openBlock = bs[bad].key; rerenderBlocks();
      const n = document.getElementById("need2");
      if (n) n.textContent = "Bitte wähle für jede Zeit etwas aus – oder „Ich bin für alles offen“.";
      const el = document.getElementById("blk-" + bad);
      if (el) { el.scrollIntoView({ block: "start", behavior: reduceMotion.matches ? "auto" : "smooth" }); const f = el.querySelector(".special button, .callout button"); if (f) f.focus({ preventScroll: true }); }
    } }, "Weiter");
    sec.append(h("div", { class: "actions sticky" }, h("p", { class: "need", id: "need2", "aria-live": "polite" }), h("div", { class: "btns" }, back, next)));
    return sec;
  }
  function rerenderBlocks(focusSel) {
    const bs = blocks();
    bs.forEach((b, i) => { const el = document.getElementById("blk-" + i); if (el) clear(el).append(blockCard(b, i)); });
    if (focusSel) { const f = app.querySelector(focusSel); if (f) f.focus({ preventScroll: true }); }
    const n = document.getElementById("need2");
    if (n && bs.every(blockOk)) n.textContent = "";
  }
  function update(b, fn, focusSel) {
    const c = blockChoice(b).choice;
    fn(c);
    if (c.fav && !c.ids.includes(c.fav)) c.fav = null;
    setBlockChoice(b, c);
    S.pendingCopy = null;
    saveLocal();
    rerenderBlocks(focusSel);
  }

  function wishTags(c, b) {
    const tags = [];
    if (c.mode === "open") tags.push(h("span", { class: "tag" }, icon("open", "tiny"), " Für alles offen"));
    if (c.mode === "surprise") tags.push(h("span", { class: "tag" }, icon("surprise", "tiny"), c.ids.length ? " Überraschung aus meinen Wünschen" : " Überrasch mich"));
    const ordered = [...c.ids].sort((x, y) => (y === c.fav) - (x === c.fav));
    for (const id of ordered) {
      const a = actById(id);
      const long = a && b && a.duration_min && a.duration_min > (b.end - b.start) * 60;
      tags.push(h("span", { class: "tag" + (id === c.fav ? " fav" : "") + (long ? " warn" : "") },
        id === c.fav ? icon("star", "tiny filled") : (a ? icon(a.icon, "tiny") : null), " ", a ? a.name : "Nicht mehr angeboten",
        id === c.fav ? h("span", { class: "sr-only" }, " (Favorit)") : null,
        long ? h("span", { class: "sr-only" }, " (länger als diese Zeit)") : null));
    }
    if (hasCustom(c)) tags.push(h("span", { class: "tag" }, icon("pencil", "tiny"), " ", c.custom.trim()));
    return tags;
  }

  function blockCard(b, i) {
    const { choice: c, conflict, parts } = blockChoice(b);
    const open = S.openBlock === b.key;
    const mins = (b.end - b.start) * 60;
    const complete = isComplete(c) && !conflict;
    const card = h("article", { class: "card wishcard" + (open ? " open" : "") + (complete ? " complete" : ""), "aria-labelledby": `bh-${i}` },
      h("header", { class: "wish-head" },
        h("div", {}, h("h3", { id: `bh-${i}` }, longDay(b.ds)), h("p", { class: "sub" }, `${timeSpan(b)} · ${mins % 60 ? mins + " Min." : (mins / 60) + " Std."}`)),
        complete ? h("span", { class: "okbadge" }, icon("check", "tiny"), " Fertig") : null));
    if (conflict) {
      card.append(h("div", { class: "callout" },
        h("p", {}, "Hier liegen jetzt zwei Zeiten mit unterschiedlichen Wünschen zusammen. Wir haben sie zusammengeführt – passt das so?"),
        h("ul", { class: "small-list" }, parts.map((p) => h("li", {}, wishTags({ ...emptyChoice(), ...p }, b)))),
        h("button", { class: "btn small primary", type: "button", onclick: () => update(b, () => {}, `#bh-${i}`) }, "Passt so")));
    }
    if (!open) {
      const tags = wishTags(c, b);
      card.append(tags.length ? h("div", { class: "tags" }, tags) : h("p", { class: "sub" }, "Noch nichts ausgewählt."),
        h("div", { class: "btns left" }, h("button", { class: "btn small", type: "button", onclick: () => { S.openBlock = b.key; rerenderBlocks(`#blk-${i} .special button`); } },
          tags.length ? "Wünsche ändern" : "Wünsche auswählen")));
      return card;
    }

    // Besondere Optionen
    card.append(h("div", { class: "special", role: "group", "aria-label": "Besondere Auswahl" },
      specialBtn("open", "Ich bin für alles offen", c.mode === "open", () => update(b, (x) => {
        x.mode = x.mode === "open" ? null : "open";
        if (x.mode) { x.ids = []; x.fav = null; x.custom = ""; x.customOn = false; }
      }, `#blk-${i} [data-sp=open]`)),
      specialBtn("surprise", "Überrasch mich 🎲", c.mode === "surprise", () => update(b, (x) => { x.mode = x.mode === "surprise" ? null : "surprise"; }, `#blk-${i} [data-sp=surprise]`)),
      specialBtn("pencil", "Eigener Vorschlag", c.customOn, () => update(b, (x) => {
        x.customOn = !x.customOn; if (x.customOn && x.mode === "open") x.mode = null;
      }, c.customOn ? `#blk-${i} [data-sp=pencil]` : `#cust-${i}`))));
    if (c.mode === "open") card.append(h("p", { class: "hint small" }, `${host()} sucht etwas aus, das in deine Zeit passt.`));
    if (c.mode === "surprise") card.append(h("p", { class: "hint small" }, c.ids.length ? `${host()} überrascht dich mit etwas aus deinen Wünschen.` : `${host()} überrascht dich mit etwas Passendem.`));
    if (c.customOn) {
      const inp = h("input", { id: `cust-${i}`, type: "text", maxlength: "200", value: c.custom, placeholder: "z. B. Eislaufen oder Picknick",
        "aria-describedby": `cust-err-${i}`,
        // Kein Neuzeichnen beim Tippen/Verlassen: sonst ginge der nächste Tipp auf eine Karte verloren.
        oninput: (e) => {
          const r = blockChoice(b).choice; r.custom = e.target.value; setBlockChoice(b, r); saveLocal();
          const err = document.getElementById(`cust-err-${i}`);
          if (err) err.textContent = r.custom.trim() ? "" : "Schreib kurz deine Idee auf – leer zählt sie nicht.";
          const chosen = card.querySelector(".chosen .tags, .chosen > .sub:last-child");
          const tags = wishTags(r, b);
          if (chosen) chosen.replaceWith(tags.length ? h("span", { class: "tags" }, tags) : h("span", { class: "sub" }, "noch keine"));
        } });
      card.append(h("div", { class: "field" }, h("label", { for: `cust-${i}` }, "Deine Idee"), inp,
        h("span", { class: "field-error", id: `cust-err-${i}` }, c.custom.trim() ? "" : "Schreib kurz deine Idee auf – leer zählt sie nicht.")));
    }

    // Gewählte Wünsche (bleiben beim Filtern sichtbar)
    const tags = wishTags(c, b);
    card.append(h("div", { class: "chosen" }, h("span", { class: "sub" }, "Deine Wünsche: "),
      tags.length ? h("span", { class: "tags" }, tags) : h("span", { class: "sub" }, "noch keine")));

    // Filter
    const counts = Object.fromEntries(CATEGORIES.map(([k]) => [k, c.ids.filter((id) => ((actById(id) || {}).categories || []).includes(k)).length]));
    card.append(h("div", { class: "filters", role: "group", "aria-label": "Nach Kategorie filtern" },
      [["alle", "Alle"], ...CATEGORIES].map(([k, label]) => h("button", { type: "button", class: "fbtn", "data-f": k, "aria-pressed": S.filter === k ? "true" : "false",
        onclick: () => { S.filter = k; rerenderBlocks(`#blk-${i} .fbtn[data-f="${k}"]`); } },
        label, k !== "alle" && counts[k] ? h("span", { class: "fcount" }, String(counts[k]), h("span", { class: "sr-only" }, " ausgewählt")) : null))));

    // Aktivitäten
    const grid = h("div", { class: "actgrid" });
    const list = acts().filter((a) => S.filter === "alle" || (a.categories || []).includes(S.filter));
    for (const a of list) grid.append(actCard(a, b, i, c, mins));
    if (!list.length) grid.append(h("p", { class: "sub" }, "In dieser Kategorie gibt es gerade nichts."));
    card.append(grid);

    // Dauerhinweis
    const longOnes = c.ids.map(actById).filter((a) => a && a.duration_min && a.duration_min > mins);
    if (longOnes.length) {
      card.append(h("div", { class: "callout" },
        h("p", {}, `${longOnes.map((a) => `${a.name} dauert ca. ${a.duration_min} Min.`).join(" ")} Deine Zeit hat ${mins} Min. – so bleibt es erst einmal ein Wunsch, den ${host()} nicht direkt festlegen kann.`),
        h("button", { class: "btn small", type: "button", onclick: () => { jumpTo(b.ds); go(1); } }, "Zeit erweitern")));
    }

    // Aktionen
    const bs = blocks();
    const actions = h("div", { class: "btns left" });
    if (bs.length > 1) actions.append(h("button", { class: "btn small", type: "button", disabled: !isComplete(c), onclick: () => copyToAll(b) }, "Für alle Zeiten übernehmen"));
    actions.append(h("button", { class: "btn small primary", type: "button", onclick: () => {
      if (!blockOk(b)) { const n = document.getElementById("need2"); if (n) n.textContent = "Wähle mindestens einen Wunsch – oder „Ich bin für alles offen“."; return; }
      const next = bs.find((x) => x.key !== b.key && !blockOk(x));
      S.openBlock = next ? next.key : null;
      rerenderBlocks(next ? `#blk-${bs.indexOf(next)} .special button` : "#next2");
    } }, "Fertig"));
    card.append(actions);
    if (S.pendingCopy === b.key) {
      card.append(h("div", { class: "callout", role: "alert" },
        h("p", {}, "Andere Zeiten haben schon eigene Wünsche. Sollen sie überschrieben werden?"),
        h("div", { class: "btns left" },
          h("button", { class: "btn small", type: "button", onclick: () => { S.pendingCopy = null; rerenderBlocks(); } }, "Abbrechen"),
          h("button", { class: "btn small primary", type: "button", id: "copy-yes", onclick: () => applyCopy(b) }, "Überschreiben"))));
      queueMicrotask(() => { const y = document.getElementById("copy-yes"); if (y) y.focus(); });
    }
    return card;
  }
  function specialBtn(ic, label, on, onclick) {
    return h("button", { type: "button", class: "spbtn", "data-sp": ic, "aria-pressed": on ? "true" : "false", onclick },
      h("span", { class: "act-ic small" }, icon(ic)), h("span", { class: "splabel" }, label), h("span", { class: "tick", "aria-hidden": "true" }, icon("check")));
  }
  function actCard(a, b, i, c, mins) {
    const sel = c.ids.includes(a.id);
    const fav = c.fav === a.id;
    const season = inSeason(a, b.ds);
    const long = a.duration_min && a.duration_min > mins;
    const id = `a-${i}-${a.id}`;
    const card = h("div", { class: "act" + (sel ? " sel" : "") + (season ? "" : " off") },
      h("input", { type: "checkbox", class: "sr-input", id, checked: sel, disabled: !season, onchange: () => update(b, (x) => {
        x.ids = sel ? x.ids.filter((v) => v !== a.id) : [...x.ids, a.id];
        if (!sel && x.mode === "open") x.mode = null;
      }, `#${id}`) }),
      h("label", { for: id },
        h("span", { class: "act-ic" }, icon(a.icon)),
        h("span", { class: "act-body" },
          h("span", { class: "title" }, a.name),
          a.description ? h("span", { class: "desc" }, a.description) : null,
          h("span", { class: "meta" + (long ? " warn" : "") }, a.duration_min ? `ca. ${a.duration_min} Min.` : "Dauer offen",
            long ? " · länger als deine Zeit" : ""),
          !season ? h("span", { class: "meta" }, `Nur${a.available_from ? " ab " + fmtShortDate(a.available_from) : ""}${a.available_until ? " bis " + fmtShortDate(a.available_until) : ""}`) : null),
        h("span", { class: "tick", "aria-hidden": "true" }, icon("check"))));
    if (sel) {
      card.append(h("button", { type: "button", class: "star" + (fav ? " on" : ""), id: `${id}-fav`, "aria-pressed": fav ? "true" : "false",
        "aria-label": `${a.name} als Favorit`, title: fav ? "Dein Favorit" : "Als Favorit markieren",
        onclick: () => update(b, (x) => { x.fav = x.fav === a.id ? null : a.id; }, `#${id}-fav`) }, icon("star", fav ? "filled" : "")));
    }
    return card;
  }
  function copyToAll(b) {
    const src = blockChoice(b).choice;
    const differs = blocks().some((x) => x.key !== b.key && !isBlank(blockChoice(x).choice) && !sameChoice(blockChoice(x).choice, src));
    if (differs) { S.pendingCopy = b.key; rerenderBlocks(); return; }
    applyCopy(b);
  }
  function applyCopy(b) {
    const src = blockChoice(b).choice;
    const bs = blocks();
    for (const x of bs) {
      // Nur Wünsche übernehmen, die an diesem Tag angeboten werden (Saison).
      const ids = src.ids.filter((id) => { const a = actById(id); return a && inSeason(a, x.ds); });
      setBlockChoice(x, { ...src, ids, fav: ids.includes(src.fav) ? src.fav : null });
    }
    S.pendingCopy = null;
    saveLocal();
    rerenderBlocks();
    const n = document.getElementById("need2");
    if (n) n.textContent = `Für alle ${bs.length} Zeiten übernommen. Du kannst jede einzeln anpassen.`;
  }
  function drinkToggle() {
    return h("label", { class: "card drink" + (S.drink ? " on" : "") },
      h("input", { type: "checkbox", class: "sr-input", checked: S.drink, onchange: (e) => { S.drink = e.target.checked; saveLocal(); e.target.closest(".drink").classList.toggle("on", S.drink); } }),
      h("span", { class: "act-ic sage" }, icon("drink")),
      h("span", { class: "act-body" }, h("span", { class: "title" }, "Danach noch etwas trinken?"),
        h("span", { class: "desc" }, `Nur ein Wunsch – ob und wie lange, plant ${host()} mit ein.`)),
      h("span", { class: "tick", "aria-hidden": "true" }, icon("check")));
  }

  // ===================== Schritt 3: Zusammenfassung =====================
  function summaryCards(list, opts) {
    return h("div", { class: "sumlist" }, list.map((it) => h("article", { class: "card sumcard" },
      h("div", { class: "sum-date", "aria-hidden": "true" }, h("span", { class: "sd-d" }, String(dayNum(it.ds))), h("span", { class: "sd-m" }, MON_SHORT[monIdx(it.ds)])),
      h("div", { class: "sum-body" },
        h("h3", {}, longDay(it.ds)), h("p", { class: "sub" }, it.span),
        h("div", { class: "tags" }, it.tags),
        opts && opts.edit ? h("div", { class: "btns left" },
          h("button", { class: "btn small", type: "button", onclick: () => { jumpTo(it.ds); go(1); } }, "Zeit ändern"),
          h("button", { class: "btn small", type: "button", onclick: () => { S.openBlock = it.key; go(2); } }, "Wünsche ändern")) : null))));
  }
  function step3() {
    const bs = blocks();
    const sec = h("section", { "aria-labelledby": "s3h" },
      h("h2", { id: "s3h" }, "So könnte unsere gemeinsame Zeit aussehen"),
      summaryCards(bs.map((b) => ({ ds: b.ds, key: b.key, span: timeSpan(b), tags: wishTags(blockChoice(b).choice, b) })), { edit: true }));
    if (S.drink) sec.append(h("p", { class: "tagline" }, icon("drink", "tiny"), " Danach gern noch etwas trinken"));
    sec.append(h("div", { class: "field" },
      h("label", { for: "message" }, "Möchtest du mir noch etwas mitgeben?"),
      h("textarea", { id: "message", rows: "3", maxlength: "1000", value: S.message, placeholder: "Optional",
        oninput: (e) => { S.message = e.target.value; saveLocal(); } })),
      h("p", { class: "hint" }, `${host()} sucht daraus einen passenden Termin aus. Du siehst ihn dann hier und kannst ihn in deinen Kalender übernehmen.`),
      errorBox());
    const back = h("button", { class: "btn", type: "button", onclick: () => go(2) }, "Zurück");
    const send = h("button", { class: "btn primary", type: "button", id: "send", disabled: S.busy, onclick: submit },
      S.busy ? "Wird gesendet …" : [icon("heart", "tiny"), ` An ${host()} senden`]);
    sec.append(h("div", { class: "actions sticky" }, h("div", { class: "btns" }, back, send)));
    return sec;
  }

  async function submit() {
    if (S.busy) return;
    dropPastCells();
    const bs = blocks();
    if (!bs.length) { S.error = "Deine Zeiten liegen inzwischen in der Vergangenheit. Bitte wähle neue."; go(1); return; }
    const bad = bs.find((b) => !blockOk(b));
    if (bad) { S.openBlock = bad.key; go(2); S.error = ""; return; }
    const windows = bs.map((b) => {
      const c = blockChoice(b).choice;
      const open = c.mode === "open";
      return { date: b.ds, start: hhmm(b.start), end: hhmm(b.end), activity_ids: open ? [] : c.ids,
        favorite_id: open ? null : c.fav, mode: c.mode, custom_text: open || !c.customOn ? "" : c.custom.trim() };
    });
    if (PREVIEW) { S.justSent = true; S.previewSent = { windows: bs }; render(); window.scrollTo({ top: 0 }); return; }
    if (!S.reqKey) { S.reqKey = newKey(); persist(); }
    S.busy = true; S.error = ""; render();
    try {
      await rpc("guest_save_availability", { p_token: token, p_windows: windows, p_message: S.message, p_drink_wish: S.drink, p_request_key: S.reqKey });
      dropLocal();
      S.busy = false; S.editing = false; S.step = 1; S.reqKey = null; S.justSent = true;
      await loadState();
      render();
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
    } catch (e) {
      // Kein Erfolg anzeigen: Eingaben bleiben, bei Netzfehlern bleibt der Schlüssel für eine sichere Wiederholung.
      S.busy = false;
      if (e.code === "invalid_link") return fatal(e.message);
      S.error = e.message;
      if (e.code === "already_confirmed") { await loadState().catch(() => {}); S.editing = false; }
      if (["past", "overlap", "too_far", "invalid_time", "no_windows"].includes(e.code)) S.step = 1;
      if (["no_wish", "activity_unavailable"].includes(e.code)) { S.step = 2; openFirstIncomplete(); }
      if (e.code === "activity_unavailable") await loadState().catch(() => {});
      if (e.code !== "network") S.reqKey = null;
      persist();
      render();
    }
  }

  // ===================== Status-Ansichten =====================
  function celebrate(box) {
    if (!S.justSent) return;
    S.justSent = false;
    if (reduceMotion.matches) return;
    const burst = h("div", { class: "burst", "aria-hidden": "true" });
    ["heart", "star", "sparkle", "heart", "star", "heart"].forEach((n, i) => burst.append(h("span", { class: "b" + i }, icon(n))));
    box.append(burst);
    setTimeout(() => burst.remove(), 1800);
  }
  function serverWishTags(w) {
    const tags = [];
    if (w.mode === "open") tags.push(h("span", { class: "tag" }, icon("open", "tiny"), " Für alles offen"));
    if (w.mode === "surprise") tags.push(h("span", { class: "tag" }, icon("surprise", "tiny"), (w.wishes || []).length ? " Überraschung aus meinen Wünschen" : " Überrasch mich"));
    for (const x of w.wishes || []) {
      tags.push(h("span", { class: "tag" + (x.favorite ? " fav" : "") }, x.favorite ? icon("star", "tiny filled") : icon(x.icon, "tiny"), " ", x.name,
        x.favorite ? h("span", { class: "sr-only" }, " (Favorit)") : null));
    }
    if (w.custom_text) tags.push(h("span", { class: "tag" }, icon("pencil", "tiny"), " ", w.custom_text));
    return tags;
  }
  function sentView() {
    const st = S.state;
    const upcoming = st.windows.filter((w) => !w.past);
    const box = h("section", { class: "card hero", "aria-labelledby": "sent-h" },
      h("div", { class: "hero-ic" }, icon("message")),
      st.availability_version > 1 ? h("p", { class: "eyebrow" }, "Aktualisierte Antwort") : null,
      h("h2", { id: "sent-h" }, `Deine Wünsche sind bei ${host()} angekommen 💌`),
      h("p", {}, `${host()} sucht gerade einen passenden Termin aus.`));
    celebrate(box);
    const wrap = h("div", {}, box);
    if (upcoming.length) {
      wrap.append(summaryCards(upcoming.map((w) => ({ ds: w.local_date, span: `${w.local_start}–${w.local_end} Uhr`, tags: serverWishTags(w) }))));
    } else {
      wrap.append(h("p", { class: "callout" }, "Alle deine Zeiten liegen inzwischen in der Vergangenheit. Trag gern neue ein."));
    }
    if (st.drink_wish) wrap.append(h("p", { class: "tagline" }, icon("drink", "tiny"), " Danach gern noch etwas trinken"));
    if (st.message) wrap.append(h("div", { class: "card note" }, icon("message", "tiny"), h("span", {}, st.message)));
    wrap.append(h("div", { class: "btns" }, h("button", { class: "btn" + (upcoming.length ? "" : " primary"), type: "button", onclick: () => {
      S.editing = true; fromServer(); dropPastCells(); jumpTo(blocks()[0] ? blocks()[0].ds : firstOpenDay()); go(1);
    } }, upcoming.length ? "Wünsche ändern" : "Neue Zeiten eintragen")),
      upcoming.length ? h("p", { class: "hint center" }, `Änderst du etwas, bekommt ${host()} deine aktualisierte Antwort.`) : null);
    return wrap;
  }
  function previewSentView() {
    const box = h("section", { class: "card hero", "aria-labelledby": "sent-h" },
      h("div", { class: "hero-ic" }, icon("message")),
      h("p", { class: "eyebrow" }, "Vorschau"),
      h("h2", { id: "sent-h" }, `Deine Wünsche sind bei ${host()} angekommen 💌`),
      h("p", {}, "So sähe die Bestätigung aus. In der Vorschau wurde nichts gespeichert oder gesendet."));
    celebrate(box);
    return h("div", {}, box,
      summaryCards(S.previewSent.windows.map((b) => ({ ds: b.ds, span: timeSpan(b), tags: wishTags(blockChoice(b).choice, b) }))),
      h("div", { class: "btns" }, h("button", { class: "btn", type: "button", onclick: () => { S.previewSent = null; go(1); } }, "Zurück zur Vorschau")));
  }

  // ----- Ticketkarte -----
  let countdownTimer = null;
  function stopCountdown() { if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; } }
  function countdownText(m) {
    const now = Date.now(), start = Date.parse(m.start), end = Date.parse(m.end);
    if (!start || !end) return "";
    if (now >= end) return "Dieser Termin liegt hinter uns.";
    if (now >= start) return "Jetzt gerade ✨";
    const mins = Math.ceil((start - now) / 60000);
    const sd = DT.localParts(m.start).date, td = today();
    if (mins < 60) return `In ${mins} ${mins === 1 ? "Minute" : "Minuten"}`;
    if (sd === td) return `Heute um ${fmtTime(m.start)} Uhr`;
    if (sd === addDays(td, 1)) return `Morgen um ${fmtTime(m.start)} Uhr`;
    return `Noch ${Math.round((dObj(sd) - dObj(td)) / 864e5)} Tage`;
  }
  function ticketView(m) {
    const st = S.state;
    const complete = m.start && m.end && m.activity_name;
    const cd = complete ? h("p", { class: "countdown" }, icon("clock", "tiny"), h("span", {}, " " + countdownText(m))) : null;
    if (cd) countdownTimer = setInterval(() => { cd.lastChild.textContent = " " + countdownText(m); }, 30000);
    const row = (ic, label, value) => value ? h("div", { class: "trow" }, icon(ic, "tiny"), h("span", { class: "sr-only" }, label + ": "), h("span", {}, value)) : null;
    const ticket = h("section", { class: "ticket", "aria-labelledby": "done-h" },
      h("div", { class: "t-top" },
        h("p", { class: "eyebrow" }, "Unser Treffen steht ✨"),
        h("div", { class: "t-main" }, h("span", { class: "act-ic big" }, icon(m.icon || "heart")), h("h2", { id: "done-h" }, m.activity_name)),
        cd),
      h("div", { class: "t-perf", "aria-hidden": "true" }),
      h("div", { class: "t-bottom" },
        row("calendar", "Datum", fmtDate(m.start)),
        row("clock", "Uhrzeit", fmtRange(m.start, m.end)),
        row("pin", "Treffpunkt", m.location || ""),
        row("drink", "Zusatz", m.addon_text || ""),
        row("sparkle", "Außerdem", st.extra_program || ""),
        m.host_note ? h("p", { class: "t-note" }, icon("message", "tiny"), h("span", {}, `${host()}: „${m.host_note}“`)) : null,
        st.ticket_note ? h("p", { class: "t-note soft" }, icon("heart", "tiny"), h("span", {}, st.ticket_note)) : null));
    const wrap = h("div", {}, ticket);
    if (m.change_note) wrap.append(h("p", { class: "callout" }, `${m.change_note} Bitte übernimm den Termin erneut in deinen Kalender – ein bereits importierter Eintrag ändert sich nicht automatisch.`));
    const btn = h("button", { class: "btn primary", type: "button", onclick: async () => {
      btn.disabled = true;
      try {
        const fresh = await loadState(); // immer aus dem aktuell gespeicherten Termin
        if (!fresh.meeting) { render(); return; }
        const fm = fresh.meeting;
        const desc = [`Treffen von ${fresh.guest_name} und ${fresh.host_name}: ${fm.activity_name}.`,
          fm.location ? `Treffpunkt: ${fm.location}.` : "Treffpunkt stimmen wir noch ab.",
          fm.addon_text ? `${fm.addon_text}.` : "",
          fresh.extra_program ? `Außerdem: ${fresh.extra_program}.` : "",
          fm.host_note ? `${fresh.host_name}: ${fm.host_note}` : "",
          "Bei Änderungen bitte neu importieren."].filter(Boolean).join("\n");
        DT.downloadIcs(DT.buildIcs(fm, { title: `${fm.activity_name} mit ${fresh.host_name}`, description: desc }), "treffen.ics");
      } catch (e) {
        alert(e.message);
      } finally { btn.disabled = false; }
    } }, icon("calendar", "tiny"), " In Kalender übernehmen");
    wrap.append(h("div", { class: "btns center" }, btn), h("p", { class: "hint center" }, "Der Kalendereintrag wird einmalig importiert und nicht automatisch aktualisiert."));
    return wrap;
  }

  function hostProposalCard(p) {
    const box = h("section", { class: "card status host", "aria-labelledby": "hp-h" },
      h("h2", { id: "hp-h" }, S.state.meeting ? `${host()} schlägt eine Änderung vor` : `${host()} schlägt ein Treffen vor`),
      h("dl", { class: "details" },
        h("dt", {}, "Datum"), h("dd", {}, fmtDate(p.start)),
        h("dt", {}, "Uhrzeit"), h("dd", {}, fmtRange(p.start, p.end)),
        h("dt", {}, "Aktivität"), h("dd", {}, p.activity_name),
        h("dt", {}, "Treffpunkt"), h("dd", {}, p.location || "stimmen wir noch ab")),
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

  function fatal(msg, hint) {
    clear(noticeEl); clear(app);
    app.append(h("div", { class: "card status" }, h("p", {}, msg), h("p", { class: "hint" }, hint || "Bitte frag nach einem neuen Link.")));
  }

  // ---------- Start & Aktualisierung ----------
  async function start() {
    if (!DT.configured()) {
      app.replaceChildren(h("div", { class: "card status" }, h("p", {}, "Die App ist noch nicht eingerichtet."), h("p", { class: "hint" }, "Supabase-Daten in assets/config.js eintragen.")));
      return;
    }
    if (!token && !PREVIEW) {
      app.replaceChildren(h("div", { class: "card status" }, h("p", {}, "Bitte öffne deinen persönlichen Link.")));
      return;
    }
    try {
      await loadState();
      initDraft();
      render();
    } catch (e) {
      if (e.code === "invalid_link") return fatal(e.message);
      if (PREVIEW) return fatal(e.code === "preview_login" ? e.message : "Die Vorschau konnte nicht geladen werden. Bitte in der Verwaltung neu anmelden.", "Die Vorschau nutzt deine Anmeldung aus der Verwaltung.");
      app.replaceChildren(h("div", { class: "card status" }, h("p", { role: "alert" }, e.message),
        h("button", { class: "btn", type: "button", onclick: start }, "Erneut versuchen")));
    }
  }
  async function poll() {
    if (PREVIEW || document.hidden || S.busy || !S.state) return;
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
