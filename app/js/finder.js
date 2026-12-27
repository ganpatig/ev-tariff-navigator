/*
 * Part finder: look up any part by name, by something similar, by a misspelling or by tariff code, and see how it is
 * tariffed on its own and inside the subassembly it goes into. Rates only (% of customs value); no money amounts.
 *
 *   var fd = EVTN.finder.create(engine);   // Node: require("app/js/finder.js").create(engine)
 *   fd.search("chokes")            -> ranked matches across components, library parts and tariff lines. The array also
 *                                     carries .closest (no strong match: these are the nearest parts), .families (part
 *                                     families the query names) and .suggestion (a corrected query, if words look misspelled)
 *   fd.family(id)                  -> every item of a part family
 *   fd.item(kind, id)              -> one item (component, library part or tariff line)
 *   fd.rates(item, plant, origin)  -> its tariff into a plant country from an origin (engine.partImport)
 *   fd.explode(libId, plant, origin) -> a subassembly bought whole vs. bought as its components and assembled in the plant
 *   fd.lineFor(item, plant)        -> a parts-list line for the item
 *   fd.granular(state)             -> the most granular parts list
 *
 * Names: every part has its own name, the usual other names (components.csv, search_terms.json) and the many names in
 * part_names.csv: trade terms, abbreviations, brand names, and what one company calls it with the page that shows it.
 *
 * Search vocabulary comes from the snapshot (data/curated/search_terms.json): US/UK spellings, the short forms of parts
 * catalogues (PNL, BRKT), abbreviations, related words, part families, and words that do not say which part it is (LH,
 * assembly). Scoring, highest first: the whole name or another name, however it is spaced; the same without sizes, sides
 * and "assembly"; the same words in another order ("LAMP ASSY-HEAD, LH"); a name that starts or ends with the query; every
 * word found (a word may match the start of a longer word, or be one or two letters off); related words and families; and
 * the closest name by letter similarity. A query never comes back empty: with no strong match the nearest parts are
 * returned and flagged.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.EVTN = root.EVTN || {}).finder = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function lower(s) { return String(s || "").toLowerCase().replace(/[\u2013\u2014]/g, " ").replace(/[\u00b5\u03bc]/g, "u"); }
  function norm(s) {
    return lower(s).replace(/['\u2019\u00b4`]/g, "")                                        // ass'y, driver's
      .replace(/\b(?:[a-z]\.){2,}[a-z]?(?![a-z])/g, function (x) { return x.replace(/\./g, ""); })   // a.c., e.c.u.
      .replace(/(\d)[\s-]?v(?:olts?)?(?![a-z0-9])/g, "$1v")                                 // 12 V, 12-volt: 12v
      .replace(/(\d)\s?(mm2?|cm|inch|awg|ohms?|[unp]f|[um]h|nm|kg|kwh?|wh|ah|[kmg]?hz|amps?|watts?|w|a)(?![a-z0-9])/g, "$1$2")   // 250 amp, 10 uF
      .replace(/\bsub[\s.-]*(?=ass'?y|asm|assembl)/g, "")                                     // sub-assy
      .replace(/\bgen(?:eration)?[\s-]?(\d)/g, "gen$1")                                     // gen 2: a version, not a generator
      .replace(/[^a-z0-9.+\s/-]/g, " ").replace(/\s+/g, " ").trim();
  }
  function stem(w) {
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + "y";
    if (w.length > 4 && /(ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
  }
  function trigrams(w) { var t = {}, x = "  " + w + " "; for (var i = 0; i < x.length - 2; i++) t[x.slice(i, i + 3)] = 1; return t; }
  // Edit distance with adjacent transpositions (optimal string alignment), stopping early above max.
  function editDistance(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    var prev2 = null, prev = [], cur, i, j;
    for (j = 0; j <= b.length; j++) prev[j] = j;
    for (i = 1; i <= a.length; i++) {
      cur = [i];
      var rowMin = i;
      for (j = 1; j <= b.length; j++) {
        var cost = a[i - 1] === b[j - 1] ? 0 : 1;
        var v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
        if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
        cur[j] = v;
        if (v < rowMin) rowMin = v;
      }
      if (rowMin > max) return max + 1;
      prev2 = prev; prev = cur;
    }
    return prev[b.length];
  }
  function digits(s) { return String(s || "").replace(/\D/g, ""); }
  var STOP = { a: 1, an: 1, the: 1, to: 1, for: 1, of: 1, and: 1, or: 1, "in": 1, on: 1, "with": 1, my: 1, our: 1, need: 1, used: 1, use: 1, that: 1,
    "this": 1, which: 1, from: 1, by: 1, into: 1, at: 1, as: 1, is: 1, are: 1, be: 1, part: 1, thing: 1, some: 1, any: 1, like: 1, similar: 1, wo: 1, without: 1,
    what: 1, does: 1, "do": 1, call: 1, called: 1, find: 1, show: 1, me: 1, how: 1, much: 1, tariff: 1, duty: 1, hts: 1, hs: 1, code: 1, "import": 1, rate: 1 };

  var UNIT = { mm: 1, cm: 1, mm2: 1, mm3: 1, inch: 1, awg: 1, ohm: 1, uf: 1, nf: 1, pf: 1, uh: 1, mh: 1, nm: 1, kg: 1, kw: 1, kwh: 1, wh: 1, ah: 1, hz: 1, khz: 1,
    mhz: 1, volt: 1, watt: 1, pc: 1, pcs: 1, pn: 1, rev: 1, mk: 1, assy: 1, oem: 1, new: 1 };
  function sizeWord(w) { return /\d/.test(w) || UNIT[w] === 1; }

  // Column headings of a parts list and country names people use besides the tool's own.
  var COLUMNS = {
    name: ["name", "part", "part name", "part description", "description", "component", "item"],
    hs: ["hs", "hts", "tariff code", "hs code", "hts code", "hs_code", "hts_code", "hsn", "code"],
    origin: ["origin", "country", "supplier country", "country of origin", "coo", "source country", "made in"],
    qty: ["qty", "quantity"], value: ["value per piece", "value", "unit_cost", "unit cost", "unit value", "unit price", "piece price", "cost", "price"], share: ["share_pct", "share", "weight"],
    system: ["system"], subsystem: ["subsystem"], claim: ["claim_pref", "claim fta"], incoterm: ["incoterm"], mode: ["mode", "transport"]
  };
  var COUNTRY_ALSO = { US: "usa|u.s.|u.s.a.|united states of america|america", UK: "gb|gbr|great britain|england|scotland|wales|northern ireland", KR: "kor|korea|republic of korea|korea, republic of|korea, south",
    CN: "chn|prc|p.r.c.|p.r. china|mainland china|people's republic of china", SA: "sau|ksa|kingdom of saudi arabia", TR: "tur|turkey|turkiye", CZ: "cze|czech republic", AE: "are|uae|u.a.e.",
    VN: "vnm|viet nam", TW: "twn|taiwan, china|chinese taipei", NL: "nld|holland|the netherlands", CA: "can", MX: "mex", DE: "deu|ger", FR: "fra", IT: "ita", ES: "esp", HU: "hun", PL: "pol", SK: "svk", SE: "swe",
    BE: "bel", AT: "aut", PT: "prt", RO: "rou", NO: "nor", CH: "che", MA: "mar", JP: "jpn", TH: "tha", MY: "mys", ID: "idn", IN: "ind", BR: "bra", AU: "aus",
    LOCAL: "local|domestic|in-house|in house|own plant|same as factory" };

  function create(eng) {
    var T = (eng.snapshot && eng.snapshot.search_terms) || {};
    var SPELL = T.spellings || {}, ABBR = T.abbreviations || {}, REL = {}, FAMILIES = T.families || [], ALSO = T.also_called || {};
    var phraseSpell = Object.keys(SPELL).filter(function (k) { return k.indexOf(" ") >= 0; });
    var SHORT = T.shorthand || {}, NAMES = (eng.snapshot && eng.snapshot.part_names) || {};
    var vocab = Object.create(null);       // every word of the index
    var lettered = Object.create(null);    // words with a letter in front, as the names write them: "epump" (e-pump), "bpillar", "oring"
    // One word in the form the index uses: spelling and short form resolved, singular. A short form can stand for two words.
    function canon(w) {
      var c = SPELL[w] || SHORT[w];
      if (!c) { w = stem(w); c = SPELL[w] || SHORT[w]; }
      return c ? c.split(" ") : [w.length > 6 ? w.replace(/iz(e|ed|er|ing|ation)$/, "is$1") : w];     // immobilizer, immobiliser
    }
    /* The words of a text. mode "name" also learns the words written with a letter in front; mode "query" keeps the letter
       only where a name has it ("e-caliper" is searched as caliper). */
    function words(s, mode) {
      var t = " " + norm(s) + " ", out = [], ts;
      phraseSpell.forEach(function (k) { if (t.indexOf(" " + k + " ") >= 0) t = t.split(" " + k + " ").join(" " + SPELL[k] + " "); });
      ts = t.split(" ").map(function (x) { return x.replace(/^[-.+/]+|[-.+/]+$/g, ""); }).filter(Boolean);
      for (var i = 0; i < ts.length; i++) {
        var x = ts[i], m;
        if (x.length === 1 && ts[i + 1] && lettered[x + stem(ts[i + 1])]) { x = x + "-" + ts[++i]; }     // o ring, e motor
        if ((m = /^([a-z])[/-]([a-z])$/.exec(x))) x = m[1] + m[2];                                        // a/c, i/p, l/h
        else if ((m = /^([a-z])([/-])([a-z]{3,})(.*)$/.exec(x))) {                                        // b-pillar, o-ring, h/lamp
          var j = m[1] + m[3];
          if (SPELL[j] || SHORT[j]) x = j + m[4];
          else if (m[2] === "-" && (mode !== "query" || lettered[stem(j)])) { x = j + m[4]; if (mode === "name") lettered[stem(j)] = stem(m[3]); }
          else x = m[3] + m[4];
        }
        x.split(/\/|-(?=[a-z])/).forEach(function (w) {
          w = w.replace(/^[-.+]+|[-.+]+$/g, "");
          if (w && (w.length > 1 || /\d/.test(w)) && !STOP[w]) canon(w).forEach(function (c) { out.push(c); });
        });
      }
      return out;
    }
    function set(list) { var o = Object.create(null); (list || []).forEach(function (w) { canon(w).forEach(function (c) { o[c] = 1; }); }); return o; }
    var FILL = set(T.fillers), POSITION = set(T.positions), MATERIAL = set(T.materials);
    var HEADS = Object.create(null);       // the words that name a thing: the last word of each part name
    function soft(w) { return sizeWord(w) || FILL[w] === 1 || POSITION[w] === 1; }
    // Place of the word that names the thing: the last one that does in a part name, else the last that is not a size, side or material.
    function headOf(ws, lo, hi) {
      var i, last = -1, any = -1;
      for (i = hi - 1; i >= lo; i--) {
        if (soft(ws[i])) continue;
        if (any < 0) any = i;
        if (MATERIAL[ws[i]]) continue;
        if (HEADS[ws[i]] || !vocab[ws[i]]) return i;
        if (last < 0) last = i;
      }
      return last >= 0 ? last : any;
    }
    // Related words: word -> {word or phrase: 1}. A one-word entry also works the other way round.
    Object.keys(T.related || {}).forEach(function (k) {
      var a = canon(k).join(" ");
      (T.related[k] || []).forEach(function (v) {
        var ws = words(v), ph = ws.join(" ");
        if (!ws.length || ph === a) return;
        (REL[a] = REL[a] || {})[ph] = 1;
        if (ws.length === 1) (REL[ph] = REL[ph] || {})[a] = 1;
      });
    });
    FAMILIES.forEach(function (f) { f._words = {}; f.words.forEach(function (w) { words(w).forEach(function (x) { f._words[x] = 1; }); }); });

    // Company words: "chevrolet" -> gm. Suppliers count under their own name.
    var MAKER = {}, COMPANY = Object.create(null);
    ((eng.snapshot && eng.snapshot.automakers && eng.snapshot.automakers.companies) || []).forEach(function (c) { MAKER[c.id] = c.name.replace(/ \(.*\)$/, "").replace(/ Group$/, ""); });
    function companyName(id) { return MAKER[id] || id; }
    Object.keys(T.companies || {}).forEach(function (id) { T.companies[id].forEach(function (n) { COMPANY[words(n).join(" ")] = id; }); });
    Object.keys(NAMES).forEach(function (pid) { (NAMES[pid].by || []).forEach(function (b) { if (!MAKER[b.who]) COMPANY[words(b.who).join(" ")] = b.who; }); });

    /* The index. Every part has its names as phrases of canonical words; a word can also sit in its subsystem ("ctx"), its
       system ("sys") or its tariff description ("bag" holds all of them). The index keeps, for each word, the parts that have
       it; for each phrase, its form without spaces and its words in order, where it is; for each later word of a phrase, where
       it starts; and for each letter triple, the phrases with it. So a search only visits what can match, however many names
       the parts have. */
    var items = [], byKey = {}, FIELDS = ["name", "ctx", "sys", "bag"], at = {};
    var phItem = [], phRank = [], phText = [], phTri = [], phLabel = [], phWho = [], phHead = [], phLen = [];     // one entry per name of a part
    var phraseAt = Object.create(null), compactAt = Object.create(null), sortedAt = Object.create(null), triAt = Object.create(null), wordAt = Object.create(null), tails = [];
    FIELDS.forEach(function (f) { at[f] = Object.create(null); });
    function put(index, k, v) { var l = index[k]; if (!l) index[k] = [v]; else if (l[l.length - 1] !== v) l.push(v); }
    function without(ws, drop) { var l = ws.filter(function (w) { return !drop(w); }); return l.length ? l : ws; }
    function filler(w) { return FILL[w] === 1; }
    function sorted(ws) { return ws.slice().sort().filter(function (w, i, l) { return !i || l[i - 1] !== w; }).join(" "); }
    // A name and the form in brackets after it: "Battery Energy Control Module (BECM)" is known by both.
    function forms(name) { var m = /^(.{3,}?)\s*\(([^()]+)\)$/.exec(name); return m ? [m[1], m[2]] : [name]; }
    function namesOf(it) {
      var out = [], extra = (it.kind !== "line" && NAMES[it.id]) || {};
      it.aka = (it.aka || []).concat(it.kind !== "line" && ALSO[it.id] || []);
      it.names = extra.names || []; it.brands = extra.brands || []; it.by = extra.by || [];
      out.push({ t: it.name, rank: 0 });
      if (it.kind !== "line") {                                    // "Door latch / lock (left)": also "door latch"
        var base = it.name.replace(/\s*\([^()]*\)$/, ""), alt = base.split(/\s\/\s/);
        out.push({ t: base, rank: 0 });
        if (alt.length > 1) alt.forEach(function (x, i) { if (i === 0 || / /.test(x) || !/ /.test(alt[0])) out.push({ t: x, rank: 1, label: "name" }); });
      }
      it.aka.concat(it.names).forEach(function (n) { out.push({ t: n, rank: 1, label: "also called " + n }); });
      it.brands.forEach(function (n) { out.push({ t: n, rank: 1, label: "brand name " + n }); });
      it.by.forEach(function (b) { forms(b.name).forEach(function (t) { out.push({ t: t, rank: 1, who: b.who, label: "called " + b.name + " at " + companyName(b.who) }); }); });
      return out;
    }
    function add(it) {
      it.key = it.kind + ":" + it.id;
      it.n = items.length;
      var bag = Object.create(null), has = { name: Object.create(null), ctx: Object.create(null), sys: Object.create(null), bag: bag }, mine = Object.create(null);
      it.phrases = [];
      var all = namesOf(it), main = Object.create(null);       // main: the words of its own name, usual names and description, which place it in its families
      [it.name, it.desc, it.subsystem, eng.SYSTEM_LABELS[it.system] || ""].concat(it.aka).forEach(function (t) { words(t).forEach(function (w) { main[w] = 1; }); });
      all.forEach(function (nm, i) {
        var ws = words(nm.t, "name"), ph = ws.join(" "), id = phText.length, tri, core;
        if (!ph || (mine[ph] && !nm.who)) return;
        mine[ph] = 1;
        if (it.phrases.indexOf(ph) < 0) it.phrases.push(ph);
        tri = Object.keys(trigrams(ph)); core = without(ws, filler);
        phItem.push(it.n); phRank.push(nm.rank ? 3 + Math.min(i, 40) * 0.02 : 0); phText.push(ph); phTri.push(tri.length); phLabel.push(nm.label || "name"); phWho.push(nm.who || "");
        put(phraseAt, ph, id); put(compactAt, core.join(""), id); put(sortedAt, sorted(core), id);
        tri.forEach(function (t) { put(triAt, t, id); });
        for (var e = ws.length - 1; e > 0 && (soft(ws[e]) || MATERIAL[ws[e]]); e--);
        if (it.kind !== "line") HEADS[ws[e]] = 1;
        phHead.push(ws[e]); phLen.push(core.filter(function (w, k) { return core.indexOf(w) === k; }).length);
        ws.forEach(function (w) { put(wordAt, w, id); });
        ws.forEach(function (w, k) {
          has.name[w] = 1; bag[w] = 1; vocab[w] = 1;
          if (lettered[w]) { has.name[lettered[w]] = 1; bag[lettered[w]] = 1; vocab[lettered[w]] = 1; }       // an e-pump is a pump
          tails.push({ s: ws.slice(k).join(" "), id: id });
          if (k && ws[k - 1].length > 1 && w.length > 1 && !/\d/.test(ws[k - 1] + w)) { has.name[ws[k - 1] + w] = 1; vocab[ws[k - 1] + w] = 1; }  // hub cap -> hubcap
        });
      });
      if (it.kind !== "line") {
        words(it.subsystem).forEach(function (w) { has.ctx[w] = 1; bag[w] = 1; vocab[w] = 1; });
        words(eng.SYSTEM_LABELS[it.system] || it.system).forEach(function (w) { has.sys[w] = 1; bag[w] = 1; vocab[w] = 1; });
      }
      words(it.desc).forEach(function (w) { bag[w] = 1; vocab[w] = 1; });
      FIELDS.forEach(function (f) { for (var w in has[f]) put(at[f], w, it.n); });
      it.hasCtx = Object.keys(has.ctx).length > 0;
      it.code = digits(it.hs);
      it.families = FAMILIES.filter(function (f) {
        return f.codes.some(function (c) { return it.code.indexOf(digits(c)) === 0; }) || Object.keys(f._words).some(function (w) { return main[w]; });
      }).map(function (f) { return f.id; });
      items.push(it); byKey[it.key] = it;
    }
    (eng.components || []).forEach(function (c) {
      var row = eng.catalog[c.hs_code] || {};
      add({ kind: "component", id: c.id, name: c.name, aka: c.aka, system: c.system, subsystem: c.subsystem, hs: c.hs_code, desc: row.desc || "",
        origins: c.origins, usedIn: c.used_in, note: c.note, value: c.value_usd });
    });
    eng.library.forEach(function (p) {
      var row = eng.catalog[p.hs_code] || {};
      add({ kind: "library", id: p.id, name: p.name, aka: [], system: p.system, subsystem: p.subsystem, hs: p.hs_code, desc: row.desc || "",
        origins: eng.knownSources({ lib: p.id, hs: p.hs_code }), note: p.notes, value: p.unit_cost_usd });
    });
    Object.keys(eng.catalog).forEach(function (code) {
      var row = eng.catalog[code];
      if (row.code !== code) return;  // aliases of corrected codes point at the same row
      add({ kind: "line", id: code, name: row.desc, aka: [], system: "other", subsystem: "Tariff line", hs: code, desc: row.desc, origins: [] });
    });
    Object.keys(REL).forEach(function (w) { vocab[w] = 1; });
    var vocabList = Object.keys(vocab), indexed = Object.keys(at.bag).concat(Object.keys(at.name)).sort().filter(function (w, i, l) { return !i || l[i - 1] !== w; });
    tails.sort(function (x, y) { return x.s < y.s ? -1 : x.s > y.s ? 1 : 0; });
    // First position in a sorted list whose text is not before s.
    function from(list, s, text) {
      var lo = 0, hi = list.length;
      while (lo < hi) { var mid = (lo + hi) >> 1; if ((text ? list[mid].s : list[mid]) < s) lo = mid + 1; else hi = mid; }
      return lo;
    }

    /* The indexed words a query word can stand for: 1 the same word, .9 the start of a longer word, .8/.7 one/two letters
       off. A known word is not taken for a misspelling of another. */
    function like(w) {
      var out = [[w, 1]], k;
      if (w.length >= 3) for (k = from(indexed, w); k < indexed.length && indexed[k].indexOf(w) === 0; k++) if (indexed[k] !== w) out.push([indexed[k], 0.9]);
      if (w.length >= 4 && !vocab[w] && !/\d/.test(w)) {
        var dmax = w.length >= 8 ? 2 : 1, near = [];
        for (k = 0; k < indexed.length; k++) {
          if (indexed[k].length < 4 || Math.abs(indexed[k].length - w.length) > dmax) continue;
          var e = editDistance(w, indexed[k], dmax);
          if (e <= dmax && e > 0) near.push([indexed[k], e === 1 ? 0.8 : 0.7]);
        }
        out = out.concat(near.sort(function (x, y) { return y[1] - x[1]; }));
      }
      return out;
    }
    // How well a query word matches each part, per field.
    function hitsOf(w) {
      var H = { like: like(w) };
      FIELDS.forEach(function (f) { H[f] = new Float64Array(items.length); });
      H.like.forEach(function (x) {
        FIELDS.forEach(function (f) { var l = at[f][x[0]], h = H[f]; if (l) for (var i = 0; i < l.length; i++) if (h[l[i]] < x[1]) h[l[i]] = x[1]; });
      });
      return H;
    }
    // Other words that stand for a query word: a one-word abbreviation (cap -> capacitor) or a related word
    // (headlight -> headlamp, loom -> harness).
    function altsFor(w) {
      var out = [], ab = ABBR[w];
      if (ab && words(ab).length === 1) out.push({ w: words(ab)[0], ws: words(ab), weight: 0.95, kind: "abbr" });
      Object.keys(REL[w] || {}).forEach(function (x) { out.push({ w: x, ws: x.split(" "), weight: 0.85, kind: "rel" }); });
      return out;
    }
    function expandQuery(qw) {
      var out = [], seen = {};
      qw.forEach(function (w) { seen[w] = 1; });
      qw.forEach(function (w) {
        var ab = ABBR[w];
        if (ab) words(ab).forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push({ w: x, via: w, kind: "abbr" }); } });
        Object.keys(REL[w] || {}).forEach(function (x) { if (!seen[x]) { seen[x] = 1; out.push({ w: x, via: w, kind: "rel" }); } });
      });
      return out;
    }
    function suggestFor(qw) {
      var changed = false;
      var fixed = qw.map(function (w) {
        if (vocab[w] || ABBR[w] || REL[w] || FILL[w] || POSITION[w] || COMPANY[w] || /\d/.test(w) || w.length < 4) return w;
        for (var k = 0; k < vocabList.length; k++) if (vocabList[k].indexOf(w) === 0 || w.indexOf(vocabList[k]) === 0 && vocabList[k].length >= w.length - 1) return w;
        var best = null, bd = 3;
        for (var i = 0; i < vocabList.length; i++) {
          var v = vocabList[i], e = editDistance(w, v, 2);
          if (e < bd || (e === bd && best && (at.name[v] || []).length > (at.name[best] || []).length)) { bd = e; best = v; }
        }
        if (best && bd <= 2) { changed = true; return best; }
        return w;
      });
      return changed ? fixed.join(" ") : null;
    }

    /* The ways to read a query: as typed; with the thing first and its details after it put in the usual order ("LAMP
       ASSY-HEAD, LH", "Bolt, hex flange, M8"); and with abbreviations written out ("HV battery"). Each reading is a list of
       words and the place of the word that names the thing: the last one that is not a size, a side or "assembly". */
    function readings(q) {
      var raw = String(q == null ? "" : q);
      if (/\d\s?[unp\u00b5\u03bc]f\b/i.test(raw)) raw = raw.replace(/\bcap\b/gi, "capacitor");       // CAP CER 0.1UF
      var text = raw.replace(/\b(ass'?y|assm|asm|asy|assembly|compl?|complete)[.\s]*-\s*/gi, "$1, "), m = /^\s*([A-Z]{3,})-(?=[A-Z])/.exec(text);
      var dashed = m && !/[a-z]/.test(text) && canon(m[1].toLowerCase()).some(function (w) { return HEADS[w]; });     // BRACKET-FRT BUMPER
      function split(t) { return t.split(/[,;:()[\]]|\s[-\u2013\u2014]+\s/).map(function (x) { return words(x, "query"); }).filter(function (x) { return x.length; }); }
      var segs = split(text), out = [], seen = {}, whole = words(raw, "query");
      function push(ws, head) {
        var k = ws.join(" ") + "|" + head;
        if (ws.length && !seen[k]) { seen[k] = 1; out.push({ qw: ws, head: head >= 0 ? head : headOf(ws, 0, ws.length) }); }
      }
      function flat(l) { return l.reduce(function (x, y) { return x.concat(y); }, []); }
      push(whole, segs.length > 1 && flat(segs).join(" ") === whole.join(" ") ? headOf(whole, 0, segs[0].length) : -1);
      if (dashed) segs = split(text.replace(/^\s*([A-Z]{3,})-/, "$1, "));
      if (segs.length > 1) {
        var rest = flat(segs.slice(1)), turned = rest.concat(segs[0]);
        push(turned, headOf(turned, rest.length, turned.length));
      }
      out.slice().forEach(function (r) {
        var ws = [], head = -1, any = false;
        r.qw.forEach(function (w, i) {
          var ab = ABBR[w] ? words(ABBR[w]) : null, use = ab && ab.length > 1 && r.qw.length > 1 && ab.indexOf(w) < 0 ? ab : [w];
          if (use !== ab) { ws.push(w); } else { any = true; ws = ws.concat(ab); }
          if (i === r.head) head = ws.length - 1;
        });
        if (any) push(ws, head);
      });
      return out;
    }
    // The part names a reading matches as a phrase: part -> [score, name id].
    function phrasesFor(r) {
      var qw = r.qw, best = Object.create(null), full = qw.join(" "), k, l;
      function give(id, s) { var n = phItem[id]; s -= phRank[id]; if (r.who && phWho[id] === r.who) s += 3; if (!best[n] || s > best[n][0]) best[n] = [s, id]; }
      function all(list, s) { if (list) for (var i = 0; i < list.length; i++) give(list[i], s); }
      function reordered(ws, s) { if (ws.length > 1) (sortedAt[sorted(ws)] || []).forEach(function (id) { give(id, phHead[id] === qw[r.head] ? s : s - 22); }); }
      all(phraseAt[full], 98);
      // the same without "assembly" and sides; without sizes; without positions and colours
      var noFill = without(qw, filler), noSize = without(noFill, sizeWord), core = without(noSize, function (w) { return POSITION[w] === 1; }), bare = without(core, function (w) { return MATERIAL[w] === 1; });
      all(compactAt[noFill.join("")], 96); all(compactAt[noSize.join("")], 92); all(compactAt[core.join("")], 88);
      reordered(noFill, 90); reordered(noSize, 89); reordered(core, 82);
      if (bare.length < core.length) { all(compactAt[bare.join("")], 79); reordered(bare, 78); }
      var short = without(bare, function (w) { return VAGUE[w] === 1; });                    // "VESS unit"
      if (short.length < bare.length) all(compactAt[short.join("")], 74);
      for (k = 1; k <= r.head; k++) {                                                       // ends in the part's name: "power steering rack"
        var tail = qw.slice(k).filter(function (w) { return !filler(w); });
        if (tail.length > 1) all(compactAt[tail.join("")], 66);
      }
      // starts with it, and nothing after it names a thing ("traction inverter SiC", not "battery cover gasket")
      for (k = qw.length - 1; k > 1 && (soft(qw[k]) || MATERIAL[qw[k]] || !HEADS[qw[k]]); k--) all(phraseAt[qw.slice(0, k).join(" ")], 56);
      if (full.length >= 3) for (k = from(tails, full, true); k < tails.length && tails[k].s.indexOf(full) === 0; k++) {
        l = tails[k];
        if (phText[l.id].length === l.s.length) give(l.id, 86);                              // the name starts with it
        else if (l.s === full) give(l.id, qw.length > 1 ? 87 : 85);                          // it ends with it: a "wiper motor" is a motor
        else if (full.length >= 4) give(l.id, 76);
      }
      return best;
    }
    // How alike the query and each part's closest name are, by letter triples (0-1).
    function similarity(qphrase) {
      var sim = new Float64Array(items.length), shared = new Uint16Array(phText.length), touched = [], tri = Object.keys(trigrams(qphrase));
      tri.forEach(function (t) { (triAt[t] || []).forEach(function (id) { if (!shared[id]++) touched.push(id); }); });
      touched.forEach(function (id) {
        var s = shared[id] / (tri.length + phTri[id] - shared[id] || 1), n = phItem[id];
        if (s > sim[n]) sim[n] = s;
      });
      return sim;
    }

    /* How well each single name covers a reading: the share of the query's words it has, the share of its own words that are
       in the query, and whether both name the same kind of thing. Returns part -> [score, name id, every word found]. */
    var VAGUE = { unit: 1, module: 1, system: 1, device: 1, component: 1, element: 1 };
    var OPPOSITE = { front: "rear", rear: "front", upper: "lower", lower: "upper", inner: "outer", outer: "inner", interior: "exterior", exterior: "interior", high: "low", low: "high" };
    function namesFor(r, W) {
      var best = Object.create(null), acc = new Float64Array(phText.length), n = new Uint8Array(phText.length), pos = new Uint8Array(phText.length), head = new Float64Array(phText.length);
      var mark = new Int16Array(phText.length).fill(-1), touched = [], total = 0;
      W.forEach(function (x, wi) {
        var w = r.qw[wi], isSoft = soft(w) && wi !== r.head, wt = wi === r.head ? 2 : MATERIAL[w] ? 0.5 : 1;
        if (!isSoft) total += wt;
        // Words it can stand for, but not one that is in the query itself: that one counts on its own.
        var cand = x.H.like.concat(x.alts.filter(function (a) { return a.ws.length === 1; }).map(function (a) { return [a.w, a.weight]; }))
          .filter(function (c) { return c[0] === w || r.qw.indexOf(c[0]) < 0; });
        cand.sort(function (a, b) { return b[1] - a[1]; }).forEach(function (c) {
          (wordAt[c[0]] || []).forEach(function (id) {
            if (mark[id] === wi) return;
            if (!acc[id] && !pos[id]) touched.push(id);
            mark[id] = wi;
            if (isSoft) { if (c[1] === 1) pos[id]++; return; }
            acc[id] += wt * c[1]; n[id]++;
            if (wi === r.head && phHead[id] === c[0]) head[id] = c[1];
          });
        });
      });
      var against = r.qw.map(function (w) { return OPPOSITE[w]; }).filter(Boolean);
      touched.forEach(function (id) {
        if (!acc[id] || !total) return;
        var R = Math.min(1, acc[id] / total), P = Math.min(1, (n[id] + pos[id]) / phLen[id]), full = R > 0.89;
        var s = R * 40 + P * 18 + head[id] * 16 + (full ? 6 : 0) + Math.min(pos[id], 2) * 1.5 - phRank[id] * 0.5, it = phItem[id];
        if (against.length) { var t = " " + phText[id] + " "; if (against.some(function (w) { return t.indexOf(" " + w + " ") >= 0 && r.qw.indexOf(w) < 0; })) s -= 14; }
        if (r.who && phWho[id] === r.who) s += 3;
        if (!best[it] || s > best[it][0]) best[it] = [s, id, full];
      });
      return best;
    }

    // Scores every part for one reading of the query; take(n, score, why, plain) keeps the best.
    function scoreReading(r, kinds, fams, hit, take) {
      var qw = r.qw, head = r.head, qphrase = qw.join(" "), famIds = fams.map(function (f) { return f.id; });
      var byPhrase = phrasesFor(r), sims = similarity(qphrase);
      var W = qw.map(function (w) { return { w: w, H: hit(w), alts: altsFor(w).map(function (a) { a.H = a.ws.map(function (x) { return hit(x).name; }); return a; }) }; });
      var joined = qw.map(function (w, i) { return i ? hit(qw[i - 1] + w).name : null; });
      var single = namesFor(r, W), unknown = qw.filter(function (w, i) { return !soft(w) && !vocab[w] && W[i].H.like.length < 2 && !W[i].alts.length; }).length;
      var plainIds = head >= 0 ? {} : null;
      if (plainIds) (phraseAt[qw[head]] || []).forEach(function (id) { if (!phWho[id]) plainIds[phItem[id]] = 1; });
      // Multi-word abbreviations (bms -> battery management system): the parts with the whole phrase in a name.
      var abbr = qw.map(function (w, i) {
        var ab = ABBR[w] && qw.every(function (x) { return x === w || soft(x); }) ? words(ABBR[w]) : [];
        if (ab.length < 2) return null;
        var ph = ab.join(" "), o = { i: i, phrase: ph, parts: {}, H: ab.map(function (x) { return hit(x).name; }) };
        for (var k = from(tails, ph, true); k < tails.length && tails[k].s.indexOf(ph) === 0; k++) if (tails[k].s === ph || tails[k].s[ph.length] === " ") o.parts[phItem[tails[k].id]] = 1;
        return o;
      }).filter(Boolean);
      items.forEach(function (it) {
        if (kinds.indexOf(it.kind) < 0) return;
        var n = it.n, ph = byPhrase[n];
        // Each query word: a match in the name or another name counts fully; one only in the tariff description or the
        // system name counts .7; another word for it (abbreviation, related word) counts .95/.85 in the name. A size, a
        // side, a position or "assembly" that matches nothing is ignored rather than held against the part.
        var least = 1, used = 0, missing = false, sum = 0, weight = 0, headHit = false, inName = true, typo = false, via = null, ctx = false;
        var hw = W.map(function (x) {
          var h = x.H.name[n], t = h > 0 && h < 0.9, nm = h > 0, c = false, v = null, hc, f;
          if (h < 0.9 && it.hasCtx) {                                // the part's subsystem ("infotainment"), then its system
            f = x.H.ctx[n]; hc = f * 0.88;
            if (hc > h) { h = hc; t = f < 0.9; nm = true; c = it.subsystem; }
            f = x.H.sys[n]; hc = f * 0.8;
            if (hc > h) { h = hc; t = f < 0.9; nm = true; c = eng.SYSTEM_LABELS[it.system] || it.system; }
          }
          if (h < 0.9) {
            f = x.H.bag[n]; hc = f * 0.7;
            if (hc > h) { h = hc; t = f < 0.9; nm = false; c = false; }
          }
          if (h < 0.9) x.alts.forEach(function (a) {
            var ha = a.H.every(function (l) { return l[n] >= 0.9; }) ? a.weight : 0;
            if (ha > h) { h = ha; v = a; t = false; nm = true; c = false; }
          });
          return { h: h, t: t, nm: nm, c: c, v: v };
        });
        // two query words written as one in the name (sun roof -> sunroof)
        for (var j = 1; j < qw.length; j++) if (hw[j - 1].h < 1 && joined[j][n] === 1) hw[j - 1] = hw[j] = { h: 1, t: false, nm: true, c: false, v: null };
        hw.forEach(function (x, wi) {
          var w = qw[wi], loose = soft(w);
          if (loose && x.h < 0.9 && wi !== head && qw.length > 1) return;
          var wt = wi === head ? 2 : loose ? 0.5 : 1;
          if (x.h < least) least = x.h;
          if (x.h < 0.48 && !loose && !MATERIAL[w] && vocab[w]) missing = true;      // a word we know, and not this part's
          used++; sum += x.h * wt; weight += wt;
          if (wi === head && x.h > 0) headHit = true;
          if (x.h > 0 && !x.nm) inName = false;
          if (x.t) typo = true;
          if (x.c && !ctx) ctx = x.c;
          if (x.v && !via) via = x.v;
        });
        var cover = weight ? sum / weight : 0;
        if (used > 0 && least >= 0.48) {
          take(n, (inName ? 43 : 41) + cover * 11, via ? (via.kind === "abbr" ? "stands for " : "same as ") + via.w : typo ? "similar spelling" : !inName ? "tariff description" :
            ctx && qw.length === 1 ? "part of " + ctx : "every word");
        } else take(n, cover * 44, "some of the words");
        if (ph) take(n, ph[0] > 70 ? ph[0] : missing ? 50 + (ph[0] - 50) * 0.2 : ph[0] - unknown * 4, phLabel[ph[1]]);
        // All of it, or most of it, in one name. A word that is known but not this part's makes it a near match at best.
        var one = single[n];
        if (one) {
          var os = one[0] - unknown * 6;
          if (missing) os = Math.min(os, 40 + os * 0.074);
          take(n, os, one[2] && !missing && !unknown ? phLabel[one[1]] : "close to its name \u201c" + (phLabel[one[1]] === "name" ? it.name : phLabel[one[1]].replace(/^(also called|brand name|called) /, "").replace(/ at [^ ].*$/, "")) + "\u201d");
        }
        abbr.forEach(function (ap) {
          if (ap.parts[n]) { take(n, 90, "stands for " + ap.phrase); return; }
          var found = ap.H.filter(function (l) { return l[n] >= 0.9; }).length;
          if (found >= 2 && found / ap.H.length >= 0.6) take(n, 52 + 12 * found / ap.H.length, "stands for " + ap.phrase);
        });
        if (famIds.length && it.families.some(function (f) { return famIds.indexOf(f) >= 0; })) {
          take(n, 34 + cover * 10, "same family: " + fams.filter(function (f) { return it.families.indexOf(f.id) >= 0; })[0].name);
        }
        // the part whose own name is the word that names the thing ("stainless steel bolt": the bolt)
        if (plainIds && plainIds[n] === 1) take(n, 43 + cover * 2, "the plain " + qw[head], true);
        take(n, sims[n] * (headHit || !vocab[qw[head]] ? 64 : 48), "similar name");
      });
    }

    /* Ranked matches. opts: limit (default 30), kinds (array of "component" | "library" | "line"). Each match: item, score,
       why, plain (its own name is the word that names the thing) and who (the companies that use the name looked up). */
    function search(q, opts) {
      opts = opts || {};
      var limit = opts.limit || 30, kinds = opts.kinds || ["component", "library", "line"];
      var qd = digits(q), rs = readings(q), qw = rs.length ? rs[0].qw : [];
      var out = [];
      out.closest = false; out.families = []; out.suggestion = null; out.company = null;
      if (!qw.length && !qd) return out;
      var codeQuery = qd.length >= 4 && /^[\d.\s]+$/.test(String(q).trim()) && !phraseAt[qw.join(" ")];
      var best = new Float64Array(items.length), why = [], plain = [];
      if (codeQuery) {
        items.forEach(function (it) {
          if (kinds.indexOf(it.kind) >= 0 && it.code.indexOf(qd) === 0) out.push({ item: it, score: it.kind === "line" ? 84 : 85, why: "tariff code", plain: false, who: [] });
        });
      } else {
        // A company in the query ("Ford BECM") is a hint, not a word of the part's name.
        var named = null;
        rs = rs.map(function (r) {
          for (var len = Math.min(2, r.qw.length); len > 0; len--) for (var i = 0; i + len <= r.qw.length; i++) {
            var id = COMPANY[r.qw.slice(i, i + len).join(" ")];
            if (!id) continue;
            named = named || id;
            if (len === r.qw.length) return { qw: r.qw, head: r.head, only: id };
            var ws = r.qw.slice(0, i).concat(r.qw.slice(i + len)), h = r.head >= i + len ? r.head - len : r.head >= i ? -1 : r.head;
            return { qw: ws, head: h >= 0 ? h : ws.length - 1, who: id };
          }
          return r;
        });
        out.company = named;
        qw = rs[0].qw;
        var extra = expandQuery(qw), hitCache = Object.create(null), hit = function (w) { return hitCache[w] || (hitCache[w] = hitsOf(w)); };
        var fams = FAMILIES.filter(function (f) { return qw.some(function (w) { return f._words[w]; }) || extra.some(function (x) { return x.kind === "abbr" && f._words[x.w]; }); });
        out.families = fams.map(function (f) { return { id: f.id, name: f.name, count: items.filter(function (it) { return it.kind !== "line" && it.families.indexOf(f.id) >= 0; }).length }; });
        var take = function (n, s, w, p) { if (p) plain[n] = true; if (s > best[n]) { best[n] = s; why[n] = w; } };
        if (rs[0].only) {                                                                     // just a company: the parts it has a name for
          items.forEach(function (it) { var b = it.by.filter(function (x) { return x.who === rs[0].only; })[0]; if (b && kinds.indexOf(it.kind) >= 0) take(it.n, 70, "called " + b.name + " at " + companyName(b.who)); });
        } else rs.forEach(function (r) { scoreReading(r, kinds, fams, hit, take); });
        items.forEach(function (it) {
          var s = best[it.n];
          if (s <= 0) return;
          if (it.kind === "line") s -= 6;     // components and library parts before bare tariff lines
          out.push({ item: it, score: Math.round(s * 100) / 100, why: why[it.n], plain: !!plain[it.n], who: [] });
        });
      }
      // Best first; about as good: the single component before the subassembly it belongs to, then the more usual name.
      var kindRank = { component: 0, library: 1, line: 2 };
      out.sort(function (a, b) { return Math.round(b.score) - Math.round(a.score) || kindRank[a.item.kind] - kindRank[b.item.kind] || b.score - a.score || (a.item.name < b.item.name ? -1 : 1); });
      var strong = out.filter(function (m) { return m.score >= 30; });
      var res;
      if (!strong.length || strong[0].score < 46) {
        // No strong match: the nearest parts overall, so the query never comes back empty.
        res = out.length ? out.slice(0, Math.max(limit, 12)) : [];
        if (!res.length && !codeQuery) {
          res = items.filter(function (it) { return kinds.indexOf(it.kind) >= 0; }).slice(0, 12).map(function (it) { return { item: it, score: 0, why: "closest overall", plain: false, who: [] }; });
        }
        res.closest = true;
      } else {
        res = strong.slice(0, limit);
        res.closest = false;
      }
      // Who uses the name that was looked up.
      if (!codeQuery) {
        var forItem = Object.create(null);
        rs.forEach(function (r) { (compactAt[without(r.qw, filler).join("")] || []).forEach(function (id) { if (phWho[id]) { var l = forItem[phItem[id]] = forItem[phItem[id]] || []; if (l.indexOf(phWho[id]) < 0) l.push(phWho[id]); } }); });
        res.forEach(function (m) { m.who = forItem[m.item.n] || []; });
      }
      res.families = out.families;
      res.company = out.company;
      res.suggestion = codeQuery ? null : suggestFor(qw);
      // A corrected query is only offered when it leads to a part by name.
      if (res.suggestion === qw.join(" ") || (res.suggestion && res.closest && (opts.again || search(res.suggestion, { limit: 1, kinds: kinds, again: true }).closest))) res.suggestion = null;
      return res;
    }

    function family(id) {
      return items.filter(function (it) { return it.kind !== "line" && it.families.indexOf(id) >= 0; })
        .sort(function (a, b) { return (a.kind === "component" ? 0 : 1) - (b.kind === "component" ? 0 : 1) || (a.name < b.name ? -1 : 1); });
    }

    function item(kind, id) { return byKey[kind + ":" + id] || null; }

    function impOf(hs, plant, origin, options) {
      return eng.partImport({ hs: hs, origin: origin, assembly: plant, price: 100, qty: 1, incoterm: "FCA",
        mode: eng.defaultMode(origin, plant, "ocean"), claimPref: true, options: options });
    }
    /* Tariff of an item into a plant country, from one origin or (origin omitted) from each usual supplier country. */
    function rates(it, plant, origin, options) {
      var list = origin ? [origin] : (it.origins && it.origins.length ? it.origins : []);
      if (list.indexOf(plant) < 0 && !origin) list = list.concat([]);
      return list.filter(function (o) { return eng.countries[o]; }).map(function (o) {
        var imp = impOf(it.hs, plant, o, options);
        return { origin: o, name: eng.countryName(o), rate: Math.round(imp.totalRate * 100) / 100, domestic: !!imp.domestic, pref: imp.pref || null,
          layers: (imp.layers || []).filter(function (L) { return L.additional > 0; }).map(function (L) { return { label: L.label, add: L.additional }; }), conf: imp.conf };
      }).sort(function (a, b) { return a.rate - b.rate; });
    }

    /* The subassemblies a component goes into, with its share of each where the teardown has one. */
    function parentsOf(compId) {
      var c = eng.compById[compId];
      if (!c) return [];
      return c.used_in.map(function (pid) {
        var t = (eng.teardownsByParent[pid] || []).filter(function (x) { return x.component === compId; })[0];
        return { lib: eng.libById[pid], share: t ? t.share_pct : null };
      }).filter(function (x) { return x.lib; });
    }

    /* A subassembly bought whole vs. bought as its listed components and assembled in the plant, from one origin.
       unitRate: the subassembly's own rate. componentsRate: duty on the components as % of the subassembly's value
       (the unlisted remainder is assembly done in the plant, which carries no import duty). */
    function explode(libId, plant, origin, options) {
      var lib = eng.libById[libId], tear = eng.teardownsByParent[libId] || [];
      if (!lib || !tear.length) return null;
      var unit = impOf(lib.hs_code, plant, origin, options);
      var listed = 0, duty = 0;
      var parts = tear.map(function (t) {
        var c = eng.compById[t.component], l2 = c ? null : eng.libById[t.component];
        var hs = c ? c.hs_code : l2 ? l2.hs_code : null;
        if (!hs) return null;
        var imp = impOf(hs, plant, origin, options);
        listed += t.share_pct; duty += t.share_pct * imp.totalRate / 100;
        return { id: t.component, kind: c ? "component" : "library", name: c ? c.name : l2.name, hs: hs, share: t.share_pct,
          rate: Math.round(imp.totalRate * 100) / 100, domestic: !!imp.domestic, pref: imp.pref || null };
      }).filter(Boolean).sort(function (a, b) { return b.share - a.share; });
      return { lib: lib, plant: plant, origin: origin, unitRate: Math.round(unit.totalRate * 100) / 100, unitPref: unit.pref || null,
        parts: parts, listedShare: Math.round(listed * 10) / 10, assemblyShare: Math.round((100 - listed) * 10) / 10,
        componentsRate: Math.round(duty * 100) / 100,                                // % of the subassembly's value
        componentsAvg: listed > 0 ? Math.round(duty / listed * 10000) / 100 : 0 };    // % of the components' own value
    }

    /* A parts-list line for an item (component, library part or tariff line). */
    function lineFor(it, plant, veh, n) {
      if (it.kind === "library") return eng.lineFromLibrary(eng.libById[it.id], plant, veh, n);
      var origin = (it.origins && it.origins[0]) || "LOCAL";
      return { id: (it.kind === "component" ? it.id : "HS-" + digits(it.hs)) + (n ? "-" + n : ""), comp: it.kind === "component" ? it.id : undefined, lib: "",
        name: it.kind === "line" ? it.name.slice(0, 80) : it.name, system: it.kind === "line" ? "other" : it.system, subsystem: it.kind === "line" ? "Other" : it.subsystem,
        hs: it.hs, qty: 1, unit_cost: it.value || 10, origin: origin, incoterm: "FCA", mode: eng.defaultMode(origin, plant, "ocean"), claimPref: true, flags: {}, tags: [],
        notes: it.note || "" };
    }

    /* A number as people type it: 1,200.50 or 1.200,50 or 12,5. */
    function number(raw) {
      var s = String(raw || "").replace(/[^0-9.,]/g, ""), c = s.lastIndexOf(","), d = s.lastIndexOf(".");
      if (c > d && (d >= 0 || !/,\d{3}$/.test(s))) s = s.replace(/\./g, "").replace(",", ".");   // a decimal comma
      return Number(s.replace(/,/g, "")) || 0;
    }
    function country(raw) {
      var s = lower(raw).replace(/\s+/g, " ").trim(), hit = null;
      if (!s) return "";
      Object.keys(eng.countries).concat("LOCAL").forEach(function (c) {
        if (s === c.toLowerCase() || (eng.countries[c] && s === lower(eng.countries[c].name)) || (COUNTRY_ALSO[c] || "").split("|").indexOf(s) >= 0) hit = c;
      });
      return hit;
    }
    // The catalog line of a code: the same line, a corrected one, or the line sharing the most digits (at least the first 6).
    function catalogCode(raw) {
      var code = String(raw || "").trim(), d = digits(code), best = null, len = 5;
      if (eng.catalog[code]) return { hs: code, exact: true };
      if (eng.catalog[eng.currentCode(code)]) return { hs: eng.currentCode(code), exact: true };
      if (d.length >= 6) Object.keys(eng.catalog).forEach(function (c) {
        var x = digits(c), n = 0;
        while (n < x.length && n < d.length && x[n] === d[n]) n++;
        if (n > len) { best = c; len = n; }
      });
      return best ? { hs: best, exact: len === digits(best).length || len === d.length } : null;
    }

    /* A parts list people bring: rows of a CSV as objects keyed by lower-case column heading. The tariff code comes from
       the code column or, without one, from the part the name finds; the country from its name or code or, left blank,
       from the part's usual source; a value (theirs or the part's typical one) only weights the averages. A row that
       cannot be placed is left out and named, never counted as tariff-free.
       Returns { lines, fromName, nearCode, usual (counts of assumptions), skipped: [{ name, why }] }. */
    function importRows(rows, plant, veh) {
      var out = { lines: [], fromName: 0, nearCode: 0, usual: 0, skipped: [] }, open = [], own = [];
      var get = function (r, k) {
        for (var h in r) if (COLUMNS[k].indexOf(h.replace(/\(.*?\)/g, "").replace(/\s+/g, " ").trim()) >= 0 && String(r[h]).trim() !== "") return String(r[h]).trim();
        return "";
      };
      rows.forEach(function (r, i) {
        var name = get(r, "name"), raw = get(r, "hs"), from = get(r, "origin");
        if (!name && !raw) return;
        var label = name || raw, skip = function (why) { out.skipped.push({ name: label, why: why }); };
        var origin = country(from);
        if (origin === null) return skip("country \u201c" + from + "\u201d is not in this tool");
        var found = name ? search(name, { kinds: ["component", "library"], limit: 8 }) : [];
        var good = found.filter(function (m) { return !found.closest && m.score >= 58 || m.plain; }).map(function (m) { return m.item; });
        // A part of the typical car with exactly this name comes before a similar component.
        good = good.filter(function (it) { return it.kind === "library" && lower(it.name) === lower(name); }).concat(good);
        var code = catalogCode(raw), notes = [], tags = [], part = null, usual = false, byName = true;
        if (code) {
          var same = function (n) { return function (it) { return digits(it.hs).slice(0, n) === digits(code.hs).slice(0, n); }; };
          part = good.filter(same(6))[0] || good.filter(same(4))[0] || null;
          if (!part) { byName = false; part = items.filter(function (it) { return it.kind !== "line" && it.hs === code.hs; })[0] || null; }
          if (!code.exact) { out.nearCode++; tags.push("near code"); notes.push("Your code " + raw + " is not in this tool: the nearest line, " + code.hs + ", is used. Confirm the rate."); }
        } else if (good.length) {
          part = good[0]; code = { hs: part.hs };
          out.fromName++; tags.push("code from name");
          notes.push((raw ? "Your code " + raw + " is not in this tool: " : "No tariff code given: ") + code.hs + " taken from the matching part \u201c" + part.name + "\u201d. Confirm it.");
        } else return skip(raw ? "tariff code " + raw + " is not in this tool" : "no tariff code, and no part with that name");
        var like = part ? lineFor(part, plant, veh, 0) : null;
        if (!origin) { origin = like ? like.origin : "LOCAL"; usual = true; out.usual++; notes.push("No country given: " + (origin === "LOCAL" ? "made in the factory's country" : eng.countries[origin].name + ", a usual source for this part,") + " is assumed."); }
        var sys = lower(get(r, "system")), sysId = Object.keys(eng.SYSTEM_LABELS).filter(function (k) { return k === sys || lower(eng.SYSTEM_LABELS[k]) === sys; })[0];
        var qty = number(get(r, "qty")) || 1, given = number(get(r, "value")) || number(get(r, "share")) / qty, typical = like ? Number(like.unit_cost) : 0, val = given || typical;
        // A part known by name keeps its link to the catalog, and with it the countries that make it.
        var line = { id: "CSV-" + (i + 1), lib: byName && part && part.kind === "library" ? part.id : "", comp: byName && part && part.kind === "component" ? part.id : undefined, name: name || (part ? part.name : raw), system: sysId || (part ? part.system : "other"), subsystem: get(r, "subsystem") || (part ? part.subsystem : ""), hs: code.hs,
          qty: qty, unit_cost: val, origin: origin, incoterm: (get(r, "incoterm") || "FCA").toUpperCase(),
          mode: lower(get(r, "mode")) || eng.defaultMode(origin, plant, "ocean"), claimPref: !/^n/i.test(get(r, "claim") || "Y"), flags: {},
          tags: (like ? like.tags || [] : []).concat(tags, usual ? ["usual country"] : []), notes: notes.join(" ") || "From your parts list" };
        if (!val) open.push(line);
        if (given) own.push({ line: line, typical: typical });
        out.lines.push(line);
      });
      // Values are weights only: bring them to the scale of the typical car, so another currency or a list of shares
      // gives the same result, and parts with and without a value can stand in one list.
      var both = own.filter(function (x) { return x.typical > 0; }), tot = function (f) { return both.reduce(function (s, x) { return s + f(x) * x.line.qty; }, 0); };
      var scale = both.length ? tot(function (x) { return x.typical; }) / tot(function (x) { return x.line.unit_cost; }) : 1;
      own.forEach(function (x) { x.line.unit_cost *= scale; });
      // A part without any value to go by gets the middle one, so it still counts in the averages.
      var known = out.lines.map(function (l) { return l.unit_cost; }).filter(Boolean).sort(function (a, b) { return a - b; });
      open.forEach(function (l) { l.unit_cost = known.length ? known[Math.floor(known.length / 2)] : 1; });
      return out;
    }

    /* The most granular parts list: every subassembly that has a component split is replaced by its components (same
       supplier country, value = the subassembly's value x share) plus one line for the assembly done in the plant
       (local, no import), so totals and system roll-ups keep their weight. */
    function granular(state) {
      var A = state.program.assembly, veh = state.program.vehicle, out = [];
      state.bom.forEach(function (l) {
        var tear = l.lib && !l.comp ? (eng.teardownsByParent[l.lib] || []) : [];
        if (!tear.length) { out.push(l); return; }
        var listed = 0, short = String(l.name).split(" (")[0].split(" – ")[0];
        tear.forEach(function (t) {
          var c = eng.compById[t.component], lb = c ? null : eng.libById[t.component];
          if (!c && !lb) return;
          listed += t.share_pct;
          var line = c ? lineFor(byKey["component:" + c.id], A, veh, 0) : eng.lineFromLibrary(lb, A, veh, 0);
          line.id = l.id + "~" + t.component;
          line.name = (c ? c.name : lb.name) + " – in " + short;
          line.system = l.system; line.subsystem = l.subsystem;
          line.origin = l.origin; line.mode = l.mode; line.claimPref = l.claimPref;
          if (l.origin2) line.origin2 = l.origin2; else delete line.origin2;
          line.qty = Number(l.qty) || 1;
          line.unit_cost = Math.round(Number(l.unit_cost) * t.share_pct) / 100;
          line.parent = l.id;
          out.push(line);
        });
        if (listed < 99.95) {
          out.push(Object.assign({}, l, { id: l.id + "~asm", name: short + " – assembly in the plant", origin: "LOCAL", origin2: "LOCAL",
            unit_cost: Math.round(Number(l.unit_cost) * (100 - listed)) / 100, parent: l.id, tags: (l.tags || []).concat(["assembly"]) }));
        }
      });
      return out;
    }

    // The companies whose own names for parts are in the data, the one with the most first.
    var named = {};
    items.forEach(function (it) { it.by.forEach(function (b) { named[b.who] = (named[b.who] || 0) + 1; }); });
    var companies = Object.keys(named).sort(function (a, b) { return named[b] - named[a] || (companyName(a) < companyName(b) ? -1 : 1); });

    /* What each company calls a part, one entry per company: the user's own company first, the others in alphabetical order. */
    function byCompany(it, own) {
      var groups = {};
      it.by.forEach(function (b) { (groups[b.who] = groups[b.who] || { who: b.who, company: companyName(b.who), names: [] }).names.push({ name: b.name, url: b.url }); });
      function abc(a, b) { a = a.toLowerCase(); b = b.toLowerCase(); return a < b ? -1 : a > b ? 1 : 0; }
      return Object.keys(groups).map(function (k) { groups[k].names.sort(function (a, b) { return abc(a.name, b.name); }); return groups[k]; })
        .sort(function (a, b) { return (b.who === own) - (a.who === own) || abc(a.company, b.company); });
    }

    return { search: search, family: family, families: FAMILIES, companies: companies, byCompany: byCompany, item: item, rates: rates, parentsOf: parentsOf, explode: explode, lineFor: lineFor, granular: granular,
      importRows: importRows, country: country,
      items: items, norm: norm, words: words, editDistance: editDistance, companyName: companyName };
  }

  return { create: create };
});
