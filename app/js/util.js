/* Shared UI helpers: formatting, DOM, status chips, tooltips, storage, downloads. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});

  function esc(s) {
    return String(s === undefined || s === null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function money(x, d) {
    if (x === null || x === undefined || isNaN(x)) return "–";
    var neg = x < 0, v = Math.abs(x);
    var s = v >= 1e9 ? (v / 1e9).toFixed(2) + "bn" : v >= 1e6 ? (v / 1e6).toFixed(1) + "m" : Math.round(v).toLocaleString("en-US");
    if (d === "full") s = Math.round(v).toLocaleString("en-US");
    return (neg ? "−$" : "$") + s;
  }
  function pct(x, d) {
    if (x === null || x === undefined || isNaN(x)) return "–";
    var k = Math.pow(10, d === undefined ? 1 : d);
    // Strip floating-point noise first (18.7499999… is 18.75), so every screen rounds a rate the same way.
    var v = Math.round(Number(x) * 1e6) / 1e6;
    return (Math.round(v * k) / k).toLocaleString("en-US") + "%";
  }
  function signed(x, f) { return (x > 0 ? "+" : x < 0 ? "" : "±") + (f ? f(x) : x); }
  var MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  /* Accepts YYYY-MM-DD, YYYY-MM, YYYY or free text ("current", "various") and never prints "Invalid Date". */
  function fmtDate(iso) {
    if (!iso) return "";
    var s = String(iso), m;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s))) return Number(m[3]) + " " + MONTHS[Number(m[2]) - 1] + " " + m[1];
    if ((m = /^(\d{4})-(\d{2})$/.exec(s))) return MONTHS[Number(m[2]) - 1] + " " + m[1];
    if (/^\d{4}$/.test(s)) return s;
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  var STATUS = {
    good: { label: "Low", icon: "check" },
    warning: { label: "Medium", icon: "alert" },
    serious: { label: "High", icon: "alert" },
    critical: { label: "Severe", icon: "stop" },
    info: { label: "Info", icon: "info" },
    local: { label: "Local", icon: "home" }
  };
  var SEVERITY = { critical: "Blocker", serious: "High", warning: "Watch", info: "Info" };
  function rateStatus(r) { return r < 3 ? "good" : r < 10 ? "warning" : r < 25 ? "serious" : "critical"; }
  function icon(name, size) {
    var s = size || 14;
    var p = {
      check: '<path d="M20 6 9 17l-5-5"/>',
      alert: '<path d="M12 3 2 21h20L12 3z"/><path d="M12 10v5M12 18h.01"/>',
      stop: '<path d="M7.9 2h8.2L22 7.9v8.2L16.1 22H7.9L2 16.1V7.9z"/><path d="M15 9l-6 6M9 9l6 6"/>',
      info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/>',
      home: '<path d="M3 11 12 3l9 8"/><path d="M5 10v10h14V10"/>',
      close: '<path d="M18 6 6 18M6 6l12 12"/>',
      link: '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
      download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
      copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',
      swap: '<path d="M7 7h13l-4-4M17 17H4l4 4"/>',
      layers: '<path d="m12 2 10 6-10 6L2 8z"/><path d="m2 16 10 6 10-6"/>',
      theme: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 0 0 18z" fill="currentColor"/>',
      upload: '<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',
      factory: '<path d="M2 21h20"/><path d="M4 21V10l5 3v-3l5 3V7l6 3v11"/><path d="M8 17h1M12 17h1M16 17h1"/>',
      car: '<path d="M5 16h14v-4l-2-5H7l-2 5z"/><path d="M3 12h18"/><circle cx="7.5" cy="17" r="1.6"/><circle cx="16.5" cy="17" r="1.6"/>',
      list: '<path d="M9 6h12M9 12h12M9 18h12M4 6h.01M4 12h.01M4 18h.01"/>',
      cube: '<path d="m12 2 9 5v10l-9 5-9-5V7z"/><path d="m3 7 9 5 9-5M12 12v10"/>',
      route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8a3 3 0 0 0 0-6H8a3 3 0 0 1 0-6h8"/>',
      sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
      file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
      hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
      flag: '<path d="M4 22V4M4 4h13l-2 4 2 4H4"/>',
      database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
      menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
      chevron: '<path d="m6 9 6 6 6-6"/>',
      refresh: '<path d="M20 11a8 8 0 0 0-14.3-4L3 9.5M3 4v5.5h5.5"/><path d="M4 13a8 8 0 0 0 14.3 4l2.7-2.5M21 20v-5.5h-5.5"/>'
    }[name] || "";
    return '<svg class="ic" width="' + s + '" height="' + s + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + p + "</svg>";
  }
  function chip(status, text, title) {
    var st = STATUS[status] || STATUS.info;
    return '<span class="chip st-' + status + '"' + (title ? ' title="' + esc(title) + '"' : "") + ">" + icon(st.icon, 12) + "<span>" + esc(text !== undefined ? text : st.label) + "</span></span>";
  }
  function rateChip(r, local) {
    if (local) return chip("local", "Local");
    return chip(rateStatus(r), pct(r), STATUS[rateStatus(r)].label + " tariff burden");
  }
  function sevChip(sev) { return chip(sev === "info" ? "info" : sev, SEVERITY[sev] || sev); }
  function confBadge(conf) {
    var t = { official: "Official", secondary: "Secondary", curated: "Curated", estimate: "Estimate" }[conf] || conf || "";
    return '<span class="conf conf-' + esc(conf) + '" title="Verification level of this record">' + esc(t) + "</span>";
  }

  function $(sel, root) { return (root || document).querySelector(sel); }
  // Shorten to about n characters at a word boundary; nothing is cut off mid-word or left with an open bracket.
  function cut(s, n) {
    s = String(s === undefined || s === null ? "" : s);
    if (s.length <= n) return s;
    var t = s.slice(0, n).replace(/\s+\S*$/, "").replace(/[\s,;:–(-]+$/, "");
    if ((t.match(/\(/g) || []).length > (t.match(/\)/g) || []).length) t = t.replace(/\s*\([^(]*$/, "");
    return t + "…";
  }
  function $all(sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
  function debounce(fn, ms) {
    var t;
    return function () { var a = arguments, self = this; clearTimeout(t); t = setTimeout(function () { fn.apply(self, a); }, ms || 150); };
  }

  /* Tooltip: any element with data-tip shows it (HTML allowed, already escaped by caller). */
  var tipEl;
  function initTooltip() {
    tipEl = document.createElement("div");
    tipEl.className = "tooltip";
    tipEl.setAttribute("role", "tooltip");
    document.body.appendChild(tipEl);
    function show(e) {
      var t = e.target.closest ? e.target.closest("[data-tip]") : null;
      if (!t) { tipEl.style.display = "none"; return; }
      tipEl.innerHTML = t.getAttribute("data-tip");
      tipEl.style.display = "block";
      var x = e.clientX + 14, y = e.clientY + 14, w = tipEl.offsetWidth, h = tipEl.offsetHeight;
      if (x + w > window.innerWidth - 8) x = e.clientX - w - 14;
      if (y + h > window.innerHeight - 8) y = e.clientY - h - 14;
      tipEl.style.left = Math.max(8, x) + "px";
      tipEl.style.top = Math.max(8, y) + "px";
    }
    document.addEventListener("mousemove", show);
    document.addEventListener("focusin", function (e) {
      var t = e.target.closest ? e.target.closest("[data-tip]") : null;
      if (!t) return;
      var r = t.getBoundingClientRect();
      show({ target: t, clientX: r.left + r.width / 2, clientY: r.bottom });
    });
    document.addEventListener("focusout", function () { tipEl.style.display = "none"; });
    document.addEventListener("scroll", function () { tipEl.style.display = "none"; }, true);
  }

  var store = {
    get: function (k) { try { var v = window.localStorage.getItem(k); return v ? JSON.parse(v) : null; } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } },
    del: function (k) { try { window.localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };

  /* undo: a function that takes the change back; the message then has a button for it and stays longer. */
  function toast(msg, kind, undo) {
    var el = document.createElement("div"), ms = undo ? 7000 : 2600;
    $all(".toast").forEach(function (t) { t.remove(); });
    el.className = "toast " + (kind || "");
    el.setAttribute("role", "status");
    el.textContent = msg;
    if (undo) {
      var b = document.createElement("button");
      b.className = "link"; b.textContent = "Undo";
      b.onclick = function () {
        el.remove(); undo();
        var v = $("#view");
        if (v && document.activeElement === document.body) v.focus({ preventScroll: true });
      };
      el.appendChild(b);
    }
    document.body.appendChild(el);
    setTimeout(function () { el.classList.add("out"); }, ms);
    setTimeout(function () { el.remove(); }, ms + 600);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast("Copied to clipboard"); return true; }
    catch (e) {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      var ok = false;
      try { ok = document.execCommand("copy"); } catch (e2) { ok = false; }
      ta.remove();
      toast(ok ? "Copied to clipboard" : "Copy failed – select the text manually", ok ? "" : "warn");
      return ok;
    }
  }

  /*
   * File saving. Inside Claude's artifact viewer the page cannot start downloads itself; it asks the
   * host through the "downloads" capability (the viewer confirms each save). Outside the viewer
   * (local server, the single-file build) a normal browser download is used. When saving is not
   * possible, text files open in a copy dialog instead.
   */
  var capPromise = null;
  function inHost() { return !!(window.claude && typeof window.claude.use === "function"); }
  function downloadsCap() {
    if (!capPromise) {
      capPromise = inHost()
        ? Promise.resolve().then(function () { return window.claude.use("downloads"); }).catch(function () { return null; })
        : Promise.resolve(null);
      capPromise.then(function (cap) { if (inHost() && !cap) document.documentElement.classList.add("no-save"); });
    }
    return capPromise;
  }
  function within(p, ms) { return Promise.race([p, new Promise(function (r) { setTimeout(function () { r(undefined); }, ms); })]); }
  function copyDialog(filename, text) {
    var App = EVTN.app;
    if (!App || !App.openDrawer) { copyText(text); return; }
    App.openDrawer('<h2 id="drawer-title">Copy ' + esc(filename) + '</h2><p class="muted small">Saving files is not available in this view, so here is the content to copy.</p>' +
      '<div class="row-actions"><button class="btn primary" id="cp-go">' + icon("copy", 16) + ' Copy</button></div><textarea class="copy-area" id="cp-text" readonly rows="18" aria-label="File content"></textarea>',
      function (root) {
        var ta = $("#cp-text", root);
        ta.value = text;
        $("#cp-go", root).onclick = function () { copyText(text); };
      });
  }
  function fallback(filename, data) {
    if (typeof data === "string") { copyDialog(filename, data); return false; }
    toast("Saving files is not available in this view. Open the page in claude.ai or a browser to save " + filename + ".", "warn");
    return false;
  }
  async function download(filename, data, mime) {
    if (inHost()) {
      var cap = await within(downloadsCap(), 5000);
      if (cap && typeof cap.save === "function") {
        try {
          var res = await cap.save({ filename: filename, data: data });
          if (!res || res.status !== "delivered") toast("Saved " + filename);
          return true;
        } catch (e) {
          var code = e && e.code;
          if (code === "declined") { toast("Not saved"); return false; }
          if (code === "rate_limited") { toast("A save prompt is already open. Try again in a moment.", "warn"); return false; }
          if (code === "host_unavailable") { toast("This app cannot save files. Open the page in a browser or on a computer.", "warn"); return false; }
        }
      }
      return fallback(filename, data);
    }
    try {
      var blob = new Blob([data], { type: mime || "application/octet-stream" });
      var a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      toast("Downloading " + filename);
      return true;
    } catch (e) {
      return fallback(filename, data);
    }
  }

  function csvEscape(v) {
    var s = v === null || v === undefined ? "" : String(v);
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function toCSV(rows, cols) {
    return [cols.map(function (c) { return csvEscape(c.label || c.key); }).join(",")].concat(rows.map(function (r) {
      return cols.map(function (c) { return csvEscape(typeof c.get === "function" ? c.get(r) : r[c.key]); }).join(",");
    })).join("\n") + "\n";
  }
  // Comma, semicolon (Excel in much of Europe) or tab separated, with or without Excel's byte-order mark.
  function parseCSV(text) {
    text = text.replace(/^\ufeff/, "");
    var first = text.split(/\r?\n/)[0], sep = [",", ";", "\t"].sort(function (a, b) { return first.split(b).length - first.split(a).length; })[0];
    var rows = [], row = [], cur = "", q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; }
        else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === sep) { row.push(cur); cur = ""; }
      else if (ch === "\n" || ch === "\r") {
        if (ch === "\r" && text[i + 1] === "\n") i++;
        row.push(cur); rows.push(row); row = []; cur = "";
      } else cur += ch;
    }
    if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
    rows = rows.filter(function (r) { return r.some(function (c) { return c.trim() !== ""; }); });
    if (!rows.length) return [];
    var head = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    return rows.slice(1).map(function (r) { var o = {}; head.forEach(function (h, j) { o[h] = (r[j] || "").trim(); }); return o; });
  }

  EVTN.util = { esc: esc, money: money, pct: pct, signed: signed, fmtDate: fmtDate, rateStatus: rateStatus, icon: icon, chip: chip, rateChip: rateChip,
    sevChip: sevChip, confBadge: confBadge, $: $, $all: $all, debounce: debounce, cut: cut, initTooltip: initTooltip, store: store, toast: toast,
    copyText: copyText, download: download, downloadsCap: downloadsCap, toCSV: toCSV, parseCSV: parseCSV, STATUS: STATUS, SEVERITY: SEVERITY };
})();
