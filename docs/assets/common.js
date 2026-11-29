// Gemeinsame Hilfsfunktionen: DOM, Datumsformat (Europe/Berlin), API, Kalender.
(function () {
  "use strict";
  const TZ = "Europe/Berlin";
  const cfg = window.DATETOOL_CONFIG || {};

  // ---------- DOM ----------
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k === "class") el.className = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "checked" || k === "disabled" || k === "value" || k === "hidden" || k === "open") el[k] = v;
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    append(el, children);
    return el;
  }
  function append(el, children) {
    for (const c of children.flat(Infinity)) {
      if (c === null || c === undefined || c === false) continue;
      el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    }
    return el;
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }

  // ---------- Icons (lokales SVG-Set assets/icons.svg) ----------
  const ICONS = ["minigolf", "study", "xmas", "walk", "cinema", "coffee", "brunch", "icecream", "cake", "cocoa",
    "bowling", "billiards", "darts", "boardgame", "key", "skate", "museum", "book", "camera", "dinner",
    "open", "surprise", "pencil", "heart", "star", "sparkle", "drink", "calendar", "clock", "pin", "message"];
  const SVGNS = "http://www.w3.org/2000/svg";
  function icon(name, cls) {
    const svg = document.createElementNS(SVGNS, "svg");
    svg.setAttribute("class", "ic" + (cls ? " " + cls : ""));
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("focusable", "false");
    const use = document.createElementNS(SVGNS, "use");
    const known = ICONS.includes(name) || ["check", "x", "left", "right"].includes(name);
    use.setAttribute("href", "assets/icons.svg#i-" + (known ? name : "sparkle"));
    svg.append(use);
    return svg;
  }
  // Kategorien für Filter und Verwaltung (Schlüssel wie in der Datenbank).
  const CATEGORIES = [["gemuetlich", "Gemütlich"], ["spiel", "Spiel & Spaß"], ["draussen", "Draußen"], ["essen", "Essen & Trinken"]];

  // ---------- Datum/Zeit: immer Europe/Berlin, unabhängig vom Gerät ----------
  const fDate = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const fDateShort = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, weekday: "long", day: "numeric", month: "long" });
  const fTime = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const fParts = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const fStamp = new Intl.DateTimeFormat("de-DE", { timeZone: TZ, day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  const fmtDate = (iso) => fDate.format(new Date(iso));
  const fmtDateShort = (iso) => fDateShort.format(new Date(iso));
  const fmtTime = (iso) => fTime.format(new Date(iso));
  const fmtStamp = (iso) => fStamp.format(new Date(iso)) + " Uhr";
  function localParts(iso) {
    const p = Object.fromEntries(fParts.formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
  }
  const dateKey = (iso) => localParts(iso).date;
  function nowLocal() { return localParts(new Date().toISOString()); }
  function fmtRange(start, end) {
    return end ? `${fmtTime(start)}–${fmtTime(end)} Uhr` : `ab ${fmtTime(start)} Uhr (Ende offen)`;
  }
  function groupByDate(items, key = "start") {
    const groups = [];
    for (const it of items) {
      const k = dateKey(it[key]);
      let g = groups.find((x) => x.key === k);
      if (!g) { g = { key: k, label: fmtDate(it[key]), items: [] }; groups.push(g); }
      g.items.push(it);
    }
    return groups;
  }

  function newKey() {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  }

  // ---------- API ----------
  class ApiError extends Error {
    constructor(code, message, field, status) {
      super(message); this.code = code; this.field = field || ""; this.status = status || 0;
    }
  }
  const configured = () => Boolean(cfg.supabaseUrl && cfg.supabaseAnonKey);

  async function rpc(fn, args, accessToken) {
    if (!configured()) throw new ApiError("not_configured", "Die App ist noch nicht eingerichtet.");
    let res;
    try {
      res = await fetch(`${cfg.supabaseUrl}/rest/v1/rpc/${fn}`, {
        method: "POST",
        headers: {
          apikey: cfg.supabaseAnonKey,
          Authorization: `Bearer ${accessToken || cfg.supabaseAnonKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(args || {}),
        cache: "no-store",
      });
    } catch (e) {
      throw new ApiError("network", "Keine Verbindung. Deine Eingaben bleiben erhalten – bitte erneut versuchen.");
    }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
    if (!res.ok) {
      if (data && data.code === "P0001" && data.hint) throw new ApiError(data.message, data.hint, data.details, res.status);
      if (res.status === 401 || res.status === 403) throw new ApiError("auth", "Bitte erneut anmelden.", "", res.status);
      throw new ApiError("server", "Etwas ist schiefgelaufen. Bitte erneut versuchen.", "", res.status);
    }
    return data;
  }

  // ---------- Kalender (.ics, RFC 5545) ----------
  function icsEscape(s) {
    return String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
  }
  function icsDate(iso) {
    // "2026-12-05T16:00:00Z" -> "20261205T160000Z" (UTC, eindeutig auch bei Zeitumstellung)
    return new Date(iso).toISOString().replace(/\.\d{3}Z$/, "Z").replace(/[-:]/g, "");
  }
  function icsFold(line) {
    const enc = new TextEncoder();
    const out = [];
    let cur = "", bytes = 0;
    for (const ch of line) {
      const n = enc.encode(ch).length;
      if (bytes + n > (out.length ? 74 : 75)) { out.push(cur); cur = ""; bytes = 0; }
      cur += ch; bytes += n;
    }
    out.push(cur);
    return out.join("\r\n ");
  }
  function buildIcs(m, opts) {
    const lines = [
      "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Datetool//Treffen//DE", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
      "BEGIN:VEVENT",
      `UID:${m.uid}`,
      `SEQUENCE:${m.sequence || 0}`,
      `DTSTAMP:${icsDate(new Date().toISOString())}`,
      `LAST-MODIFIED:${icsDate(m.updated_at || new Date().toISOString())}`,
      `DTSTART:${icsDate(m.start)}`,
      `DTEND:${icsDate(m.end)}`,
      `SUMMARY:${icsEscape(opts.title)}`,
    ];
    if (m.location) lines.push(`LOCATION:${icsEscape(m.location)}`);
    lines.push(`DESCRIPTION:${icsEscape(opts.description)}`, "STATUS:CONFIRMED", "TRANSP:OPAQUE", "END:VEVENT", "END:VCALENDAR");
    return lines.map(icsFold).join("\r\n") + "\r\n";
  }
  function downloadIcs(content, filename) {
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (isIOS) {
      // iOS Safari öffnet text/calendar direkt mit „Zum Kalender hinzufügen“.
      window.location.href = "data:text/calendar;charset=utf-8," + encodeURIComponent(content);
      return;
    }
    const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = h("a", { href: url, download: filename });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }

  window.DT = {
    TZ, cfg, h, append, clear, icon, ICONS, CATEGORIES, fmtDate, fmtDateShort, fmtTime, fmtStamp, fmtRange, localParts, dateKey,
    nowLocal, groupByDate, newKey, ApiError, configured, rpc, buildIcs, downloadIcs, icsFold, icsEscape,
  };
})();
