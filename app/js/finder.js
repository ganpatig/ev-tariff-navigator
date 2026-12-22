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
 * Search vocabulary comes from the snapshot (data/curated/search_terms.json): US/UK spellings, abbreviations, related
 * words and part families. Scoring, highest first: the whole name or another name; a name that starts with the query;
 * every word found (a word may match the start of a longer word, or be one or two letters off); related words and
 * families; and the closest name by letter similarity. A query never comes back empty: with no strong match the
 * nearest parts are returned and flagged.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.EVTN = root.EVTN || {}).finder = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  function lower(s) { return String(s || "").toLowerCase().replace(/[\u2013\u2014]/g, " "); }
  function norm(s) { return lower(s).replace(/[^a-z0-9.+\s/-]/g, " ").replace(/\s+/g, " ").trim(); }
  function stem(w) {
    if (w.length > 4 && /ies$/.test(w)) return w.slice(0, -3) + "y";
    if (w.length > 4 && /(ches|shes|xes|sses)$/.test(w)) return w.slice(0, -2);
    if (w.length > 3 && /s$/.test(w) && !/(ss|us|is)$/.test(w)) return w.slice(0, -1);
    return w;
  }
  function trigrams(w) { var t = {}, x = "  " + w + " "; for (var i = 0; i < x.length - 2; i++) t[x.slice(i, i + 3)] = 1; return t; }
  function trigramSim(ta, tb) {
    var inter = 0, na = 0, nb = 0, k;
    for (k in ta) { na++; if (tb[k]) inter++; }
    for (k in tb) nb++;
    return inter / (na + nb - inter || 1);
  }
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
    "this": 1, which: 1, from: 1, by: 1, into: 1, at: 1, as: 1, is: 1, are: 1, be: 1, part: 1, thing: 1, some: 1, any: 1, like: 1, similar: 1 };

  var UNIT = { mm: 1, cm: 1, mm2: 1, mm3: 1, inch: 1, awg: 1, ohm: 1, uf: 1, nf: 1, pf: 1, uh: 1, mh: 1, nm: 1, kg: 1, kw: 1, kwh: 1, wh: 1, ah: 1, hz: 1, khz: 1,
    mhz: 1, amp: 1, volt: 1, watt: 1, pc: 1, pcs: 1, pn: 1, rev: 1, assy: 1, oem: 1, new: 1 };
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
    function canon(w) { return SPELL[w] && SPELL[w].indexOf(" ") < 0 ? SPELL[w] : w; }
    function words(s) {
      var t = " " + norm(s) + " ";
      phraseSpell.forEach(function (k) { if (t.indexOf(" " + k + " ") >= 0) t = t.split(" " + k + " ").join(" " + SPELL[k] + " "); });
      return t.split(/[\s/]+|(?=[a-z])-|-(?=[a-z])/).map(function (w) { return w.replace(/^[-.+]+|[-.+]+$/g, ""); })
        .filter(function (w) { return w && (w.length > 1 || /\d/.test(w)) && !STOP[w]; }).map(function (w) { return canon(stem(w)); });
    }
    // Related words: word -> {word or phrase: 1}. A one-word entry also works the other way round.
    Object.keys(T.related || {}).forEach(function (k) {
      var a = canon(stem(k));
      (T.related[k] || []).forEach(function (v) {
        var ws = words(v), ph = ws.join(" ");
        if (!ws.length || ph === a) return;
        (REL[a] = REL[a] || {})[ph] = 1;
        if (ws.length === 1) (REL[ph] = REL[ph] || {})[a] = 1;
      });
    });
    FAMILIES.forEach(function (f) { f._words = {}; f.words.forEach(function (w) { words(w).forEach(function (x) { f._words[x] = 1; }); }); });

    var items = [], byKey = {}, vocab = {};
    function add(it) {
      it.key = it.kind + ":" + it.id;
      if (it.kind !== "line" && ALSO[it.id]) it.aka = (it.aka || []).concat(ALSO[it.id]);
      it.phrases = [it.name].concat(it.aka || []).map(function (p) { return words(p).join(" "); }).filter(Boolean);
      var bag = {}, nbag = {}, cbag = {}, sbag = {};
      it.phrases.forEach(function (ph) {
        var ws = ph.split(" ");
        ws.forEach(function (w, i) {
          nbag[w] = 1; bag[w] = 1; vocab[w] = 1;
          if (i && ws[i - 1].length > 1 && w.length > 1 && !/\d/.test(ws[i - 1] + w)) { nbag[ws[i - 1] + w] = 1; vocab[ws[i - 1] + w] = 1; }  // hub cap -> hubcap
        });
      });
      if (it.kind !== "line") {
        words(it.subsystem).forEach(function (w) { cbag[w] = 1; bag[w] = 1; vocab[w] = 1; });
        words(eng.SYSTEM_LABELS[it.system] || it.system).forEach(function (w) { sbag[w] = 1; bag[w] = 1; vocab[w] = 1; });
      }
      words(it.desc).forEach(function (w) { bag[w] = 1; vocab[w] = 1; });
      it.nameWords = Object.keys(nbag);
      it.ctxWords = Object.keys(cbag);
      it.sysWords = Object.keys(sbag);
      it.words = Object.keys(bag);
      it.tri = it.phrases.map(trigrams);
      var hd = digits(it.hs);
      it.families = FAMILIES.filter(function (f) {
        return f.codes.some(function (c) { return hd.indexOf(digits(c)) === 0; }) || it.words.some(function (w) { return f._words[w]; });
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
    var vocabList = Object.keys(vocab);

    // How well one query word matches an item's words: 1 exact, .9 start of a longer word, .8/.7 one/two letters off.
    // hitTypo says whether the best hit was a misspelling.
    var hitTypo = false;
    function wordHit(w, itemWords) {
      var best = 0;
      hitTypo = false;
      for (var i = 0; i < itemWords.length; i++) {
        var iw = itemWords[i];
        if (iw === w) { hitTypo = false; return 1; }
        if (w.length >= 3 && iw.indexOf(w) === 0) { if (best < 0.9) { best = 0.9; hitTypo = false; } continue; }
        if (w.length >= 4 && iw.length >= 4 && best < 0.8 && !vocab[w]) {       // a known word is not a misspelling of another
          var dmax = w.length >= 8 ? 2 : 1, e = editDistance(w, iw, dmax);
          if (e <= dmax && (e === 1 ? 0.8 : 0.7) > best) { best = e === 1 ? 0.8 : 0.7; hitTypo = true; }
        }
      }
      return best;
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
        if (vocab[w] || ABBR[w] || REL[w] || /\d/.test(w) || w.length < 4) return w;
        for (var k = 0; k < vocabList.length; k++) if (vocabList[k].indexOf(w) === 0 || w.indexOf(vocabList[k]) === 0 && vocabList[k].length >= w.length - 1) return w;
        var best = null, bd = 3;
        for (var i = 0; i < vocabList.length; i++) {
          var v = vocabList[i], e = editDistance(w, v, 2);
          if (e < bd || (e === bd && best && v.length < best.length)) { bd = e; best = v; }
        }
        if (best && bd <= 2) { changed = true; return best; }
        return w;
      });
      return changed ? fixed.join(" ") : null;
    }

    /* Ranked matches. opts: limit (default 30), kinds (array of "component" | "library" | "line"). */
    function search(q, opts) {
      opts = opts || {};
      var limit = opts.limit || 30, kinds = opts.kinds || ["component", "library", "line"];
      var qd = digits(q), qw = words(q);
      var out = [];
      out.closest = false; out.families = []; out.suggestion = null;
      if (!qw.length && !qd) return out;
      var codeQuery = qd.length >= 4 && /^[\d.\s]+$/.test(String(q).trim());
      var qphrase = qw.join(" "), qtri = trigrams(qphrase);
      // Without sizes and units ("M8 bolt" is a bolt), and the word that names the thing: the last one ("stainless steel bolt").
      var core = qw.filter(function (w) { return !sizeWord(w); }), cphrase = core.length && core.length < qw.length ? core.join(" ") : "";
      var head = qw.lastIndexOf(core[core.length - 1]);
      var extra = codeQuery ? [] : expandQuery(qw);
      var alts = qw.map(altsFor);
      var abbrPhrases = codeQuery ? [] : qw.filter(function (w) { return ABBR[w]; }).map(function (w) { return { w: w, phrase: words(ABBR[w]).join(" ") }; })
        .filter(function (ap) { return ap.phrase.indexOf(" ") > 0; });
      var fams = codeQuery ? [] : FAMILIES.filter(function (f) { return qw.some(function (w) { return f._words[w]; }) || extra.some(function (x) { return x.kind === "abbr" && f._words[x.w]; }); });
      out.families = fams.map(function (f) { return { id: f.id, name: f.name, count: items.filter(function (it) { return it.kind !== "line" && it.families.indexOf(f.id) >= 0; }).length }; });
      var famIds = fams.map(function (f) { return f.id; });
      items.forEach(function (it) {
        if (kinds.indexOf(it.kind) < 0) return;
        var score = 0, why = "";
        function take(s, w) { if (s > score) { score = s; why = w; } }
        if (codeQuery) {
          if (digits(it.hs).indexOf(qd) === 0) take(90 - (it.kind === "line" ? 0 : 5), "tariff code");
        } else {
          it.phrases.forEach(function (ph, i) {
            var alias = i ? "also called " + (it.aka[i - 1] || ph) : "name";
            if (ph === qphrase) take(98 - (i ? 3 : 0), alias);
            else if (qphrase.length >= 3 && ph.indexOf(qphrase) === 0) take(86 - (i ? 3 : 0), alias);
            else if (qphrase.length >= 4 && (" " + ph + " ").indexOf(" " + qphrase) >= 0) take(76 - (i ? 3 : 0), alias);
            if (cphrase && ph === cphrase) take(88 - (i ? 3 : 0), alias);
            // a longer query that ends in one of the part's names of two words or more ("power steering rack")
            if (ph.indexOf(" ") > 0 && qphrase.length > ph.length && (" " + qphrase).slice(-ph.length - 1) === " " + ph) take(66 - (i ? 3 : 0), alias);
          });
          // Each query word: a match in the name or another name counts fully; one only in the tariff description or
          // the system name counts .7; another word for it (abbreviation, related word) counts .95/.85 in the name.
          // A size or other token with digits ("m8", "12v") that matches nothing is ignored rather than held against
          // the part.
          var hits = [], used = 0, sum = 0, weight = 0, headHit = false, inName = true, typo = false, via = null, ctx = false;
          var hw = qw.map(function (w, wi) {
            var h = wordHit(w, it.nameWords), t = h > 0 && hitTypo, nm = h > 0, c = false;
            if (h < 0.9 && it.ctxWords.length) {                       // the part's subsystem ("infotainment"), then its system
              var hc = wordHit(w, it.ctxWords) * 0.88;
              if (hc > h) { h = hc; t = hitTypo; nm = true; c = it.subsystem; }
              hc = wordHit(w, it.sysWords) * 0.8;
              if (hc > h) { h = hc; t = hitTypo; nm = true; c = eng.SYSTEM_LABELS[it.system] || it.system; }
            }
            if (h < 0.9) {
              var hd = wordHit(w, it.words) * 0.7;
              if (hd > h) { h = hd; t = hitTypo; nm = false; c = false; }
            }
            var v = null;
            if (h < 0.9) alts[wi].forEach(function (a) {
              var ha = a.ws.every(function (x) { return wordHit(x, it.nameWords) >= 0.9; }) ? a.weight : 0;
              if (ha > h) { h = ha; v = a; t = false; nm = true; c = false; }
            });
            return { h: h, t: t, nm: nm, c: c, v: v };
          });
          // two query words written as one in the name (sun roof -> sunroof)
          for (var j = 1; j < qw.length; j++) {
            if (hw[j - 1].h < 1 && it.nameWords.indexOf(qw[j - 1] + qw[j]) >= 0) hw[j - 1] = hw[j] = { h: 1, t: false, nm: true, c: false, v: null };
          }
          hw.forEach(function (x, wi) {
            if (x.h === 0 && sizeWord(qw[wi]) && qw.length > 1) return;
            var wt = wi === head ? 2 : 1;
            hits.push(x.h); used++; sum += x.h * wt; weight += wt;
            if (wi === head && x.h > 0) headHit = true;
            if (x.h > 0 && !x.nm) inName = false;
            if (x.t) typo = true;
            if (x.c && !ctx) ctx = x.c;
            if (x.v && !via) via = x.v;
          });
          var cover = weight ? sum / weight : 0;
          var allIn = used > 0 && hits.every(function (h) { return h >= 0.48; });
          if (allIn) {
            take((inName ? 58 : 48) + cover * 12, via ? (via.kind === "abbr" ? "stands for " : "same as ") + via.w : typo ? "similar spelling" : !inName ? "tariff description" :
              ctx && qw.length === 1 ? "part of " + ctx : "every word");
          } else take(cover * 52, "some of the words");
          // A multi-word abbreviation (bms -> battery management system) found in a name.
          abbrPhrases.forEach(function (ap) {
            if (it.phrases.some(function (ph) { return (" " + ph + " ").indexOf(" " + ap.phrase + " ") >= 0; })) { take(90, "stands for " + ap.phrase); return; }
            var pw = ap.phrase.split(" "), n = pw.filter(function (x) { return wordHit(x, it.nameWords) >= 0.9; }).length;
            if (n >= 2 && n / pw.length >= 0.6) take(52 + 12 * n / pw.length, "stands for " + ap.phrase);
          });
          if (famIds.length && it.families.some(function (f) { return famIds.indexOf(f) >= 0; })) {
            var fam = fams.filter(function (f) { return it.families.indexOf(f.id) >= 0; })[0];
            take(34 + cover * 10, "same family: " + fam.name);
          }
          // the part whose own name is the word that names the thing ("stainless steel bolt": the bolt)
          var plain = head >= 0 && it.phrases.indexOf(qw[head]) >= 0;
          if (plain) take(43 + cover * 2, "the plain " + qw[head]);
          var sim = 0;
          it.tri.forEach(function (t) { var s = trigramSim(qtri, t); if (s > sim) sim = s; });
          take(sim * (headHit || !vocab[qw[head]] ? 64 : 48), "similar name");
          it._sim = sim;
        }
        if (score > 0) {
          if (it.kind === "line") score -= 6;     // components and library parts before bare tariff lines
          out.push({ item: it, score: Math.round(score * 10) / 10, why: why, plain: !!plain });
        }
      });
      out.sort(function (a, b) { return b.score - a.score || (a.item.kind === "component" ? -1 : b.item.kind === "component" ? 1 : 0) || (a.item.name < b.item.name ? -1 : 1); });
      var strong = out.filter(function (m) { return m.score >= 30; });
      var res;
      if (!strong.length || strong[0].score < 46) {
        // No strong match: the nearest parts overall, so the query never comes back empty.
        res = out.length ? out.slice(0, Math.max(limit, 12)) : [];
        if (!res.length && !codeQuery) {
          res = items.filter(function (it) { return kinds.indexOf(it.kind) >= 0; }).map(function (it) {
            var s = 0; it.tri.forEach(function (t) { s = Math.max(s, trigramSim(qtri, t)); });
            return { item: it, score: Math.round(s * 640) / 10, why: "closest overall" };
          }).sort(function (a, b) { return b.score - a.score; }).slice(0, 12);
        }
        res.closest = true;
      } else {
        res = strong.slice(0, limit);
        res.closest = false;
      }
      res.families = out.families;
      res.suggestion = codeQuery ? null : suggestFor(qw);
      if (res.suggestion === qphrase) res.suggestion = null;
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

    return { search: search, family: family, families: FAMILIES, item: item, rates: rates, parentsOf: parentsOf, explode: explode, lineFor: lineFor, granular: granular,
      importRows: importRows, country: country,
      items: items, norm: norm, words: words, editDistance: editDistance };
  }

  return { create: create };
});
