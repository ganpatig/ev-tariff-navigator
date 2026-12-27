/*
 * Sourcing analysis in tariff percentages. The app shows no money amounts: part values only weight the averages.
 *
 *   var src = EVTN.sourcing.create(engine);           // Node: require("app/js/sourcing.js").create(engine)
 *   src.importCode(hs, territory)  -> the tariff code the importing country uses for a catalog line
 *   src.analyse(state, result)     -> every BOM line with its rate from today's origin and from each realistic
 *                                     origin (lowest first), plus value-weighted system / subsystem roll-ups and
 *                                     the vehicle duty in each sales market
 *   src.originRanking(state, line, all) -> every origin's rate for one line (all = every origin country)
 *   src.compareAssembly(state, o)  -> each assembly country: average parts tariff and vehicle duty per market
 *
 * A line's rate is the ad valorem duty from the engine (MFN or preference plus every layer that applies),
 * in % of the customs value. Fees (MPF, HMF…) are shown in the breakdown but not in these rates.
 * Roll-ups are weighted by part value (FOB × quantity); with no values at all they are simple averages.
 * UMD: the browser gets EVTN.sourcing, Node tests require() the same code.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.EVTN = root.EVTN || {}).sourcing = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // How each territory's national tariff line is called, where the catalog only holds the 6-digit HS subheading.
  var NATIONAL = {
    CA: "Canadian tariff item (10 digits)", MX: "TIGIE fracción (8 digits + NICO)", JP: "Japanese statistical code (9 digits)",
    KR: "HSK (10 digits)", CN: "Chinese tariff line (8 digits)", IN: "ITC-HS (8 digits)", TH: "AHTN (8 digits)",
    MA: "Moroccan tariff line (10 digits)", SA: "Saudi integrated tariff (12-digit GCC code)", BR: "NCM (8 digits)",
    AU: "Australian tariff classification (8 digits)", NO: "Norwegian tariff (8 digits)", CH: "Swiss tariff (8 digits)"
  };
  var SYSTEM_ORDER = ["battery", "powertrain", "charging", "thermal", "body", "adas", "upstream", "other"];

  function wavg(items, rateOf) {
    var w = 0, s = 0, n = 0, plain = 0;
    items.forEach(function (it) {
      var r = rateOf(it);
      if (r === null || r === undefined || isNaN(r)) return;
      n++; plain += r;
      if (it.weight > 0) { w += it.weight; s += r * it.weight; }
    });
    if (!n) return null;
    return w > 0 ? s / w : plain / n;
  }
  // Four decimals, because the screen rounds again: 1.2463 must show as 1.2, not as 1.25 and then 1.3.
  function rd(x) { return Math.round(x * 1e4) / 1e4; }

  function create(eng) {
    var cache = {};

    function hs6Dotted(row) {
      var d = String(row.hs6 || row.code || "").replace(/\D/g, "").slice(0, 6);
      return d.length === 6 ? d.slice(0, 4) + "." + d.slice(4) : String(row.hs6 || "");
    }
    function spaced10(c) { var d = String(c).replace(/\D/g, ""); return d.length === 10 ? d.slice(0, 4) + " " + d.slice(4, 6) + " " + d.slice(6, 8) + " " + d.slice(8) : c; }

    /* The code the importing customs territory uses for a catalog line, as precisely as the data allows. */
    function importCode(hs, terr) {
      var row = eng.catalog[hs];
      if (!row) return { code: hs, scheme: "HS", digits: 0, exact: false, note: "Not in the tariff catalog: check the code." };
      var hs6 = hs6Dotted(row);
      if (terr === "US") return { code: row.code, scheme: "US HTS", digits: 10, exact: true, hs6: hs6 };
      if ((terr === "EU" || terr === "TR" || terr === "UK") && !row.eu_cn && !((row.uk_codes && row.uk_codes[0]) || row.uk_code)) {
        return { code: hs6, scheme: "HS 6-digit", digits: 6, exact: false, hs6: hs6,
          note: (terr === "UK" ? "UK commodity code" : "CN 8-digit code") + " not recorded for this line: the HS subheading is international, the national digits must be confirmed." };
      }
      if (terr === "EU") return { code: row.eu_cn, scheme: "EU CN", digits: 8, exact: true, hs6: hs6, note: "TARIC adds 2 digits for measures." };
      if (terr === "TR") return { code: row.eu_cn, scheme: "Turkish tariff (CN-aligned)", digits: 8, exact: false, hs6: hs6, note: "Türkiye's first 8 digits follow the EU CN; it adds 4 national digits." };
      if (terr === "UK") {
        var uk = (row.uk_codes && row.uk_codes[0]) || row.uk_code;
        return uk ? { code: spaced10(uk), scheme: "UK commodity code", digits: 10, exact: true, hs6: hs6, alt: (row.uk_codes || []).slice(1).map(spaced10) }
          : { code: row.eu_cn, scheme: "UK (CN-based)", digits: 8, exact: false, hs6: hs6, note: "UK commodity code not recorded: the first 8 digits usually follow the CN." };
      }
      return { code: hs6, scheme: "HS 6-digit", digits: 6, exact: false, hs6: hs6,
        note: (NATIONAL[terr] || "National tariff line") + " not in the catalog: the HS subheading is international, the national digits must be confirmed." };
    }
    /* Every code the catalog holds for a line (for exports and the part drawer). */
    function allCodes(hs) {
      var row = eng.catalog[hs] || {};
      var uk = (row.uk_codes && row.uk_codes[0]) || row.uk_code;
      return { hs6: row.code ? hs6Dotted(row) : "", us: row.code || hs, eu: row.eu_cn || "", uk: uk ? spaced10(uk) : "" };
    }

    function impFor(state, line, origin) {
      var P = state.program, A = P.assembly;
      var key = [line.hs, origin, A, line.incoterm || "FCA", line.claimPref !== false ? 1 : 0, JSON.stringify(line.flags || {}), line.system || "",
        JSON.stringify(P.options || {}), P.eval_date || "", P.sop_year || "", line.mode || ""].join("|");
      if (!cache[key]) {
        cache[key] = eng.partImport({ hs: line.hs, origin: origin, assembly: A, price: 100, qty: 1, incoterm: line.incoterm || "FCA",
          mode: eng.defaultMode(origin, A, line.mode || "ocean"), claimPref: line.claimPref !== false, flags: line.flags || {}, system: line.system,
          options: P.options, evalDate: P.eval_date, year: P.sop_year });
      }
      return cache[key];
    }
    function optionOf(imp, origin, current, known) {
      return { origin: origin, name: eng.countryName(origin), rate: rd(imp.totalRate), domestic: !!imp.domestic, pref: imp.pref || null, known: known !== false,
        base: imp.base ? imp.base.id : "MFN", layers: (imp.layers || []).map(function (L) { return { id: L.id, label: L.label, add: rd(L.additional || 0), status: L.status, category: L.category }; }),
        conf: imp.conf, current: !!current };
    }
    function sortOptions(list) {
      return list.sort(function (a, b) {
        return (a.rate - b.rate) || ((b.current ? 1 : 0) - (a.current ? 1 : 0)) || ((b.domestic ? 1 : 0) - (a.domestic ? 1 : 0)) ||
          ((b.pref ? 1 : 0) - (a.pref ? 1 : 0)) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
      });
    }

    /* Rates for one line from each candidate origin, lowest first. all=false: the line's realistic supply base
       (library sources for every region, near-shore hubs, the general base) plus today's origin and the plant's
       own country; all=true: every origin country in the data. */
    function originRanking(state, line, all) {
      var A = state.program.assembly, cur = eng.resolveOrigin(line.origin, A);
      var list = all ? eng.originCountries().map(function (c) { return c.code; }) : eng.supplyBase(line, A).slice();
      [cur, A].forEach(function (c) { if (c && eng.countries[c] && list.indexOf(c) < 0) list.push(c); });
      // known: the country already makes this part (parts library). With no library match every country counts.
      var ks = eng.knownSources ? eng.knownSources(line) : [];
      function known(o) { return !ks.length || o === cur || ks.indexOf(o) >= 0; }
      return sortOptions(list.map(function (o) { return optionOf(impFor(state, line, o), o, o === cur, known(o)); }));
    }

    function lineView(state, x) {
      var A = state.program.assembly, terr = eng.territoryOf(A), l = x.line;
      var ranking = originRanking(state, l, false);
      var imports = ranking.filter(function (o) { return !o.domestic; });
      // The recommendation stays with countries that already make the part; a cheaper country that does not is
      // reported separately (otherOption), so a free-trade partner never looks like a supplier it is not.
      var knownImports = imports.filter(function (o) { return o.known; });
      var bestImport = knownImports[0] || null;
      var rate = rd(x.imp.totalRate);
      var current = ranking.filter(function (o) { return o.current; })[0] || optionOf(x.imp, x.origin, true);
      // The lowest rate reachable by changing the supplier country. A domestic line is already at 0%; otherwise the
      // best import origin counts only if it is strictly lower than today's rate.
      var best = !x.imp.domestic && bestImport && bestImport.rate < rate - 1e-9 ? bestImport : current;
      var row = eng.catalog[l.hs] || {};
      return {
        id: l.id, name: l.name, system: l.system || "other", subsystem: l.subsystem || "", lib: l.lib || "", hs: l.hs, desc: row.desc || "",
        code: importCode(l.hs, terr), codes: allCodes(l.hs), origin: x.origin, originName: eng.countryName(x.origin), domestic: !!x.imp.domestic,
        rate: rate, pref: x.imp.pref || null, conf: x.imp.conf, base: x.imp.base ? { id: x.imp.base.id, label: x.imp.base.label, rate: rd(x.imp.base.rate || 0) } : null,
        layers: (x.imp.layers || []).map(function (L) { return { id: L.id, label: L.label, add: rd(L.additional || 0), status: L.status, category: L.category }; }),
        weight: Math.max(0, (x.imp.perVehicle && x.imp.perVehicle.fob) || 0),
        options: ranking, bestImport: bestImport, best: best, bestRate: best ? best.rate : rate,
        gain: best ? rd(Math.max(0, rate - best.rate)) : 0, lowerCount: knownImports.filter(function (o) { return o.rate < rate - 1e-9; }).length,
        otherOption: imports.filter(function (o) { return !o.known && o.rate < (best ? best.rate : rate) - 1e-9; })[0] || null,
        localOption: ranking.filter(function (o) { return o.domestic; })[0] || null
      };
    }

    /* The whole program in percentages. */
    function analyse(state, result) {
      cache = {};
      var r = result || eng.runProgram(state);
      var subOf = function (l) { return l.subsystem || "Other"; };
      var lines = r.lines.map(function (x) { return lineView(state, x); });
      var bySys = {};
      lines.forEach(function (lv) { (bySys[lv.system] = bySys[lv.system] || []).push(lv); });
      var order = SYSTEM_ORDER.filter(function (s) { return bySys[s]; }).concat(Object.keys(bySys).filter(function (s) { return SYSTEM_ORDER.indexOf(s) < 0; }));
      var systems = order.map(function (s) {
        var ls = bySys[s], subs = {}, subOrder = [];
        ls.forEach(function (lv) { var k = subOf(lv); if (!subs[k]) { subs[k] = []; subOrder.push(k); } subs[k].push(lv); });
        return {
          id: s, name: eng.SYSTEM_LABELS[s] || s, rate: wavg(ls, function (lv) { return lv.rate; }), bestRate: wavg(ls, function (lv) { return lv.bestRate; }),
          lines: ls, count: ls.length, dutiable: ls.filter(function (lv) { return lv.rate > 0; }).length, withGain: ls.filter(function (lv) { return lv.gain > 0; }).length,
          maxRate: Math.max.apply(null, ls.map(function (lv) { return lv.rate; })),
          subsystems: subOrder.map(function (k) {
            var sl = subs[k];
            return { name: k, rate: wavg(sl, function (lv) { return lv.rate; }), bestRate: wavg(sl, function (lv) { return lv.bestRate; }), lines: sl,
              codes: sl.map(function (lv) { return lv.code.code; }).filter(function (c, i, a) { return a.indexOf(c) === i; }) };
          })
        };
      });
      var markets = r.markets.map(function (m) {
        var v = m.vehicle || {};
        return { code: m.code, name: m.name, rate: v.domestic ? 0 : rd(v.totalRate || 0), domestic: !!v.domestic, pref: v.pref || null, blocked: !!m.blocked,
          blockReason: m.blockReason || "", hts: v.hts || "", roo: (v.roo || []).map(function (ro) { return { agreement: ro.agreement, name: ro.name, met: ro.met }; }),
          layers: (v.layers || []).map(function (L) { return { id: L.id, label: L.label, add: rd(L.additional || 0) }; }), base: v.base ? rd(v.base.rate || 0) : 0 };
      });
      var top = systems.slice().sort(function (a, b) { return (b.rate || 0) - (a.rate || 0); })[0] || null;
      return {
        assembly: r.assembly, assemblyName: eng.countryName(r.assembly), territory: eng.territoryOf(r.assembly), lines: lines, systems: systems, markets: markets,
        overall: { rate: wavg(lines, function (lv) { return lv.rate; }), bestRate: wavg(lines, function (lv) { return lv.bestRate; }), count: lines.length,
          dutiable: lines.filter(function (lv) { return lv.rate > 0; }).length, withGain: lines.filter(function (lv) { return lv.gain > 0; }).length,
          imported: lines.filter(function (lv) { return !lv.domestic; }).length, top: top },
        result: r
      };
    }

    /* Value-weighted parts rate of a program result (all lines; domestic lines count at 0%). */
    function partsRate(r) {
      return wavg(r.lines.map(function (x) { return { weight: Math.max(0, x.imp.perVehicle.fob || 0), rate: x.imp.totalRate }; }), function (it) { return it.rate; });
    }

    /* Each assembly country in percentages: same suppliers (remap=false) or each region's default supply base. */
    function compareAssembly(state, o) {
      o = o || {};
      return eng.assemblyCountries().map(function (c) {
        var a = c.code;
        var r = eng.runProgram(state, { assembly: a, remap: !!o.remap });
        return { assembly: a, name: c.name, current: a === state.program.assembly, partsRate: rd(partsRate(r) || 0),
          blocked: r.markets.some(function (m) { return m.blocked; }),
          markets: r.markets.map(function (m) { return { code: m.code, name: m.name, rate: m.vehicle.domestic ? 0 : rd(m.vehicle.totalRate || 0), pref: m.vehicle.pref || null,
            domestic: !!m.vehicle.domestic, blocked: !!m.blocked }; }),
          critical: r.flags.filter(function (f) { return f.severity === "critical"; }).length };
      }).sort(function (a, b) { return (a.blocked - b.blocked) || (a.partsRate - b.partsRate) || (a.name < b.name ? -1 : 1); });
    }

    return { importCode: importCode, allCodes: allCodes, originRanking: originRanking, analyse: analyse, partsRate: partsRate,
      compareAssembly: compareAssembly, NATIONAL: NATIONAL };
  }

  return { create: create };
});
