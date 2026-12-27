/*
 * The US tariff schedule (HTS) as USITC exports it, compared with the data in use.
 *
 *   EVTN.hts.read(text)               -> { release, read_at, rows } from an export file (JSON); throws if it is something else
 *   EVTN.hts.rate("… + 25%")          -> { kind: "add", pct: 25 }: what a rate text of Chapter 99 says
 *   EVTN.hts.check(snapshot, sched)   -> { snapshot, changes, review, lines, headings }; with { base: false } it leaves the
 *                                        general rates alone (when the data already has a later reading of them)
 *   EVTN.hts.trim(sched, snapshot)    -> only the rows the check needs: the headings in use and Chapter 99
 *   EVTN.hts.reviewed(sched, snap)    -> the record to keep once a person has read what is new (data/curated/hts_reviewed.json)
 *   EVTN.hts.describe(item, snapshot) -> { title, text }: one entry of changes or review in plain words
 *   EVTN.hts.figures(snapshot)        -> every extra-duty figure that has a heading, in words (to compare two data versions)
 *
 * The schedule says two things in plain figures, and only those are taken over (into a copy of the snapshot):
 *   - the general rate of a tariff line in use;
 *   - the percentage of an extra duty (Section 232, 301, 338) whose Chapter 99 heading the data names (measures.json: headings).
 * Everything that takes a person to read is listed in .review and changes nothing: a heading that is new, gone or worded
 * differently since the data was last compared, and a tariff code that is no longer in the schedule. A missing rate never
 * becomes 0%. The lists of goods behind the headings are in the notes to Chapter 99, which are not part of the export.
 *
 * Pure: no network, no DOM. Runs in the app and in Node (scripts/check_hts.js, tests).
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.EVTN = root.EVTN || {}).hts = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function digits(s) { return String(s || "").replace(/\D/g, ""); }
  function clean(s) { return String(s === undefined || s === null ? "" : s).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(); }
  function same(a, b) { return a !== null && a !== undefined && Math.abs(a - b) < 1e-9; }
  function startsWithAny(code, list) { var d = digits(code); return list.some(function (c) { return d.indexOf(digits(c)) === 0; }); }

  /* ---------------------------------------------------------------- the file */
  var WRONG = "This is not the JSON export of the US tariff schedule.";
  function read(text) {
    var j;
    try { j = typeof text === "string" ? JSON.parse(text.replace(/^\ufeff/, "")) : text; }
    catch (e) { throw new Error(WRONG); }
    var rows = Array.isArray(j) ? j : j && j.rows;
    if (!Array.isArray(rows) || !rows.some(function (r) { return r && r.htsno && "general" in r; })) throw new Error(WRONG);
    return { release: (j && j.release) || "", read_at: (j && j.read_at) || "", rows: rows };
  }

  /* ---------------------------------------------------------------- rate texts */
  /* A general-rate cell such as "Free", "2.5%" or "4.4¢/kg + 6%" (then the percentage part). null: no percentage in it. */
  function generalRate(text) {
    var t = clean(text), m;
    if (!t) return null;
    if (/^free/i.test(t)) return 0;
    m = t.match(/\d+(?:\.\d+)?(?=\s*%)/g);
    return m ? Number(m[m.length - 1]) : null;
  }

  /* A Chapter 99 cell. kind: add (on top of the normal duty), total (instead of it), none (nothing added), content (on part
     of the value only), text (anything else: a person has to read it), "" (a title row). */
  var SAME = "the duty provided in ?the applicable subheading";
  var ADD = new RegExp("^" + SAME + " ?(?:\\+|plus) ?(?:a duty of )?(\\d+(?:\\.\\d+)?) ?%$");
  var CONTENT = new RegExp("^" + SAME + " ?(?:\\+|plus) ?(?:a duty of )?(\\d+(?:\\.\\d+)?) ?% upon the value of the non-u\\.?s\\.? content$");
  var NONE = new RegExp("^(?:no change|" + SAME + ")$");
  function rate(text) {
    var t = clean(text), l = t.toLowerCase().replace(/\.$/, ""), m;
    if (!l) return { kind: "", pct: null, text: "" };
    if (l === "free") return { kind: "total", pct: 0, text: t };
    if (NONE.test(l)) return { kind: "none", pct: 0, text: t };
    if ((m = ADD.exec(l))) return { kind: "add", pct: Number(m[1]), text: t };
    if ((m = CONTENT.exec(l))) return { kind: "content", pct: Number(m[1]), text: t };
    if ((m = /^(\d+(?:\.\d+)?) ?%$/.exec(l))) return { kind: "total", pct: Number(m[1]), text: t };
    return { kind: "text", pct: null, text: t };
  }
  /* The same in a few characters, for the record: "+25", "15", "=", "+25 content", or the text itself. */
  function short(r) {
    return r.kind === "add" ? "+" + r.pct : r.kind === "total" ? String(r.pct) : r.kind === "none" ? "=" : r.kind === "content" ? "+" + r.pct + " content" : r.text;
  }
  function say(code) {
    return code === "" ? "no rate" : code === "=" ? "nothing added" : /^\+[\d.]+$/.test(code) ? code + "%" : /^[\d.]+$/.test(code) ? code + "% in total" :
      / content$/.test(code) ? code.replace(" content", "% on the non-US content") : code;
  }
  function sayRate(mode, pct) { return pct === null || pct === undefined ? "no rate" : mode === "cap_inclusive" ? pct + "% in total" : "+" + pct + "%"; }

  /* A short fingerprint of a heading's wording, to notice that it changed. */
  function mark(text) {
    var s = clean(text).toLowerCase(), h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return ("0000000" + (h >>> 0).toString(16)).slice(-8);
  }

  /* ---------------------------------------------------------------- the schedule, indexed */
  function index(sched) {
    var at = {}, ch99 = {}, tens = {}, near;
    sched.rows.forEach(function (r) {
      var d = digits(r && r.htsno);
      if (!d) return;
      if (/^9903\d{4}$/.test(d)) ch99[r.htsno] = r;
      if (!at[d]) at[d] = r;
      if (d.length === 10) [8, 6].forEach(function (n) { (tens[d.slice(0, n)] = tens[d.slice(0, n)] || []).push(r); });
    });
    // The statistical codes a retired one may have moved to: under the same 8 digits, else under the same 6.
    near = function (code) {
      var d = digits(code);
      return (tens[d.slice(0, 8)] || tens[d.slice(0, 6)] || []).slice(0, 6).map(function (x) { return { code: x.htsno, desc: clean(x.description) }; });
    };
    return { at: at, ch99: ch99, near: near };
  }
  /* The row that carries a code's general rate: its own, or the 8- or 6-digit line above it. */
  function rateRow(ix, code) {
    var d = digits(code), n = [d.length, 8, 6];
    for (var i = 0; i < n.length; i++) {
      var r = ix.at[d.slice(0, n[i])];
      if (r && clean(r.general)) return r;
    }
    return null;
  }

  /* ---------------------------------------------------------------- where the data keeps the rate of a heading */
  /* measures.json names the heading behind each figure. One slot per heading: the rate now, and how to replace it. */
  function slots(snapshot) {
    var out = [];
    snapshot.measures.measures.forEach(function (m) {
      Object.keys(m.headings || {}).forEach(function (key) {
        var v = m.headings[key], s = { measure: m, key: key, heading: v }, o;
        if (m.metal_rates && key in m.metal_rates) {
          o = m.metal_rates[key];
          s.group = "metal"; s.mode = o && typeof o === "object" ? o.mode : "add"; s.pct = o && typeof o === "object" ? o.rate : o;
          s.set = function (pct, mode) { m.metal_rates[key] = mode === "add" ? pct : { mode: mode, rate: pct }; };
        } else if (m.vehicle_rate && typeof m.vehicle_rate === "object" && key in m.vehicle_rate) {
          s.group = "vehicle"; s.mode = "add"; s.fixed = true; s.pct = m.vehicle_rate[key];
          s.set = function (pct) { m.vehicle_rate[key] = pct; };
        } else if (m.by_origin && m.by_origin[key]) {
          o = m.by_origin[key];
          s.group = "origin"; s.holder = o; s.fixed = o.mode === "quota"; s.mode = o.mode === "quota" ? "add" : o.mode || "add"; s.pct = o.mode === "quota" ? o.in_rate : o.rate;
          s.set = function (pct, mode) { if (o.mode === "quota") o.in_rate = pct; else { o.rate = pct; o.mode = mode; } };
        } else if (m.list_col && key !== "*") {
          var left = snapshot.hs_catalog.filter(function (r) { return r[m.list_col] === key; });
          [].concat(v).forEach(function (e) {
            var part = typeof e === "string" ? { heading: e } : e, lines = part.codes ? left.filter(function (r) { return startsWithAny(r.code, part.codes); }) : left;
            left = left.filter(function (r) { return lines.indexOf(r) < 0; });
            if (lines.length) out.push({ measure: m, key: key, heading: part.heading, group: "list", mode: "add", fixed: true, lines: lines, pct: lines[0][m.rate_col],
              set: function (pct) { lines.forEach(function (r) { r[m.rate_col] = pct; }); } });
          });
          return;
        } else if (key === "*" && typeof m.rate === "number") {
          s.group = "all"; s.mode = "add"; s.fixed = true; s.pct = m.rate;
          s.set = function (pct) { m.rate = pct; };
        } else return;
        out.push(s);
      });
    });
    return out;
  }

  /* ---------------------------------------------------------------- the record of the last comparison */
  function reviewed(sched, snapshot) {
    var ix = index(sched), rates = {}, scope = {}, text = {}, r = check(snapshot, sched);
    Object.keys(ix.ch99).sort().forEach(function (h) {
      var c = short(rate(ix.ch99[h].general));
      (rates[c] = rates[c] || []).push(h.slice(5));
    });
    slots(snapshot).map(function (s) { return s.heading; }).sort().forEach(function (h) { if (ix.ch99[h]) scope[h] = mark(ix.ch99[h].description); });
    snapshot.hs_catalog.forEach(function (row) {
      var r = rateRow(ix, row.code);
      if (r && generalRate(r.general) === null) text[row.code] = clean(r.general);
    });
    var differ = r.changes.some(function (c) { return c.type === "base"; });
    return { release: sched.release || "", read: String(sched.read_at || "").slice(0, 10), same: differ ? 0 : r.lines, rates: rates, text: text, scope: scope };
  }
  function ratesOf(rec) {
    var out = {};
    Object.keys((rec && rec.rates) || {}).forEach(function (c) { rec.rates[c].forEach(function (h) { out["9903." + h] = c; }); });
    return out;
  }

  /* Headings about other goods. They are still listed, but last. */
  var CAR = /automobile|vehicle|batter|lithium|graphite|magnet|steel|alumin|copper|semiconductor|integrated circuit|electronic|machin|electric|bearing|tires|tyres|cable/i;
  var OTHER = /aircraft|textile|apparel|beef|lumber|timber|wood|furniture|cabinet|pharmaceutical|medicine|donation|informational|sugar|dairy|cheese|milk|polysilicon|photovoltaic|solar|crane|syringe|glove|wine|spirits|whisk|olive|footwear|washer|motorcycle|bond|agricultur|fruit|coffee|fertiliz/i;
  function minor(text) { return OTHER.test(text) && !CAR.test(text); }

  /* ---------------------------------------------------------------- the check */
  /* Returns a copy of the snapshot with the plain figures of the schedule, what changed, and what a person has to read. */
  function check(snapshot, sched, opts) {
    var ix = index(sched), base = !(opts && opts.base === false), S = JSON.parse(JSON.stringify(snapshot)), changes = [], review = [], lines = 0, headings = 0;
    var rec = snapshot.hts_reviewed || {}, before = ratesOf(rec), scope = rec.scope || {}, known = rec.text || {}, day = String(sched.read_at || "").slice(0, 10);
    var where = (sched.release || "the US tariff schedule") + (day ? ", read " + day : "");

    // ---- the general rate of every line in use
    if (base) S.hs_catalog.forEach(function (row) {
      var d = digits(row.code), r = rateRow(ix, row.code), pct = r ? generalRate(r.general) : null, old = row.rates.US;
      if (d.length < 8) return;
      if (!ix.at[d] && ix.at[d.slice(0, 4)])
        review.push({ type: "code", code: row.code, desc: row.desc, near: ix.near(row.code) });
      if (!r) return;
      lines++;
      if (pct === null) {
        if (known[row.code] !== clean(r.general)) review.push({ type: "text", code: row.code, desc: row.desc, from: known[row.code] || "", text: clean(r.general) });
        return;
      }
      if (!same(old, pct)) {
        changes.push({ type: "base", code: row.code, desc: row.desc, from: old === undefined ? null : old, to: pct, text: clean(r.general) });
        row.rates.US = pct;
      }
      row.basis.US = "official-live"; row.conf_us = "official";
    });

    // ---- the extra duties the data names a heading for
    var mapped = {}, any99 = Object.keys(ix.ch99).length > 0;
    if (any99) slots(S).forEach(function (s) {
      var h = s.heading, r = ix.ch99[h], m = s.measure, base = { measure: m.id, label: m.label, key: s.key, group: s.group, heading: h }, now = sayRate(s.mode, s.pct);
      if (s.lines) base.codes = s.lines.map(function (x) { return x.code; });
      mapped[h] = 1;
      if (!r) { review.push(Object.assign({ type: "gone", from: now }, base)); return; }
      var x = rate(r.general), mode = x.kind === "total" ? "cap_inclusive" : x.kind === "add" ? "add" : "";
      // A total in place of an add-on (or the reverse) can only be stored per country or class of metal.
      if (!mode || (mode !== s.mode && s.fixed)) { review.push(Object.assign({ type: "unclear", from: now, text: x.text, desc: clean(r.description) }, base)); return; }
      headings++;
      if (scope[h] && scope[h] !== mark(r.description)) review.push(Object.assign({ type: "scope", to: sayRate(mode, x.pct), desc: clean(r.description) }, base));
      if (mode === s.mode && same(s.pct, x.pct)) return;
      changes.push(Object.assign({ type: "duty", from: now, to: sayRate(mode, x.pct), pct: x.pct, text: x.text }, base));
      s.set(x.pct, mode);
      var note = "Heading " + h + " in " + where + ": " + sayRate(mode, x.pct) + ", before " + now + ". Taken over automatically, not yet reviewed by a person.";
      if (s.holder) s.holder.note = note; else m.note = note + (m.note ? " " + m.note : "");
    });

    // ---- the rest of Chapter 99: new, changed or gone since the data was last compared
    if (any99 && rec.rates) {
      Object.keys(ix.ch99).sort().forEach(function (h) {
        var c = short(rate(ix.ch99[h].general)), was = before[h], d = clean(ix.ch99[h].description);
        if (mapped[h] || was === c || (was === undefined && c === "")) return;
        review.push({ type: was === undefined ? "new" : "changed", heading: h, from: was === undefined ? "" : say(was), to: say(c), desc: d, minor: minor(d) });
      });
      // Only for a file that holds the whole of 9903: a part of the schedule says nothing about what is missing.
      if (Object.keys(ix.ch99).length > 0.8 * Object.keys(before).length)
        Object.keys(before).forEach(function (h) { if (!ix.ch99[h] && !mapped[h] && before[h] !== "") review.push({ type: "ended", heading: h, from: say(before[h]) }); });
    }
    if (day && day > S.meta.pulled_at) S.meta.pulled_at = day;
    S.meta.hts = { release: sched.release || "", read_at: sched.read_at || "", lines: lines, headings: headings, changes: changes, review: review };
    return { snapshot: S, changes: changes, review: review, lines: lines, headings: headings };
  }

  /* ---------------------------------------------------------------- in words */
  var CLASS = { metal: "goods of steel, aluminium or copper (Annex I-A)", deriv: "goods made with these metals (Annex I-B)", temp: "Annex III goods", passenger: "passenger cars", light_truck: "light trucks" };
  /* Which goods of a measure a figure is for: "Japan", "China List 3, 41 tariff codes", "passenger cars". */
  function goods(item, snapshot) {
    var T = (snapshot && snapshot.countries && snapshot.countries.territories) || {}, k = item.key;
    if (item.group === "list") return (k === "2024" ? "2024 review" : "List " + k) + ", " + (item.codes || []).length + " tariff codes here";
    return k === "*" ? (item.group === "all" ? "every origin without a rate of its own" : "") : T[k] ? T[k].name : CLASS[k] || k;
  }
  function titled(x, snapshot) { var g = goods(x, snapshot); return x.label + (g ? " (" + g + ")" : ""); }
  function figures(snapshot) {
    return slots(snapshot).filter(function (s) { return s.group !== "list"; }).map(function (s) {
      return { id: s.measure.id + "|" + s.key, heading: s.heading, title: titled({ label: s.measure.label, key: s.key, group: s.group }, snapshot), rate: sayRate(s.mode, s.pct) };
    });
  }
  function describe(x, snapshot) {
    var of = x.measure ? titled(x, snapshot) : "";
    switch (x.type) {
      case "base": return { title: x.code + " " + (x.desc || ""), text: "US normal rate " + (x.from === null ? "missing" : x.from + "%") + " → " + x.to + "%" };
      case "duty": return { title: of, text: x.from + " → " + x.to + " (heading " + x.heading + ")" };
      case "code": return { title: "Tariff code " + x.code + " is no longer in the schedule: " + (x.desc || ""),
        text: x.near && x.near.length ? "Codes there now: " + x.near.map(function (n) { return n.code + " " + n.desc; }).join("; ") + "." : "No code under the same subheading either." };
      case "text": return { title: x.code + " " + (x.desc || ""), text: "The normal rate now reads “" + x.text + "”, which is not a percentage. The rate in use stays." };
      case "gone": return { title: "Heading " + x.heading + " is no longer in the schedule", text: of + ". The rate in use stays: " + x.from + "." };
      case "unclear": return { title: "Heading " + x.heading + " no longer gives a plain rate", text: of + ". It reads “" + x.text + "”. The rate in use stays: " + x.from + "." };
      case "scope": return { title: "Heading " + x.heading + " is worded differently, its rate is " + x.to, text: of + ". It now reads: " + x.desc };
      case "new": return { title: "New heading " + x.heading + ": " + x.to, text: x.desc };
      case "changed": return { title: "Heading " + x.heading + ": " + x.from + " → " + x.to, text: x.desc };
      case "ended": return { title: "Heading " + x.heading + " is no longer in the schedule", text: "It was not used for any figure here (" + x.from + ")." };
    }
    return { title: x.heading || x.code || "", text: x.desc || "" };
  }

  /* The rows the check needs, with the names the export gives them: every heading in use, whole, and Chapter 99. */
  function trim(sched, snapshot) {
    var want = { 9903: 1 };
    snapshot.hs_catalog.forEach(function (row) { want[digits(row.code).slice(0, 4)] = 1; });
    return { release: sched.release || "", read_at: sched.read_at || "", rows: sched.rows.filter(function (r) {
      return want[digits(r && r.htsno).slice(0, 4)];
    }).map(function (r) { return { htsno: r.htsno, description: r.description, general: r.general }; }) };
  }

  return { read: read, rate: rate, generalRate: generalRate, say: say, mark: mark, slots: slots, reviewed: reviewed, check: check, describe: describe, figures: figures, trim: trim };
});
