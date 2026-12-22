/*
 * Two plants and their routes to market, in tariff percentages (no money amounts on screen).
 *
 *   var pl = EVTN.plants.create(engine, sourcing);   // Node: require("app/js/plants.js").create(engine, sourcing)
 *   pl.plantState(state, 2)       -> the program as plant 2 runs it (plant 2's country, its supplier countries)
 *   pl.analyse(state, r1, a1, label) -> both plants, every market from each plant, and each part along each route;
 *                                    label(no) names plant no (default: its country's name)
 *   pl.withPlants(state, country) -> a state with a second plant in that country, its home market added and supplied by it
 *
 * Program fields: program.assembly is plant 1; program.plant2 is plant 2's country ("" = one plant);
 * program.plant2_sourcing is "same" (plant 2 buys from plant 1's supplier countries) or "regional" (its own region's
 * supply base); a line's origin2 overrides plant 2's supplier country; a market's plant (1 or 2) says which plant
 * supplies it. Route figures:
 *   parts rate      value-weighted duty on parts into the plant, % of the parts' customs value
 *   refund          share of that duty the plant gets back when the car is exported (engine refundRule)
 *   vehicle rate    duty on the finished car in the market, % of its customs value (0 when sold where it is built)
 *   total           (parts duty kept + car duty) as % of the car's ex-works value; parts are partsShare % of that value
 * A part along a route: its own rate into the plant, less any refund, plus the car's rate in the market. The car's
 * value holds both the part and the duty kept on it, so the car's rate falls on both: 15% kept and a 27.5% car rate
 * give 15 + 27.5 x 1.15 = 46.6%.
 * UMD: the browser gets EVTN.plants, Node tests require() the same code.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.EVTN = root.EVTN || {}).plants = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Four decimals, because the screen rounds again: 1.2463 must show as 1.2, not as 1.25 and then 1.3.
  function rd(x) { return Math.round(x * 1e4) / 1e4; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function sum(a, f) { var s = 0; for (var i = 0; i < a.length; i++) s += f(a[i]); return s; }

  function create(eng, src) {

    function hasPlant2(state) {
      var P = state.program;
      return !!(P.plant2 && eng.countries[P.plant2] && P.plant2 !== P.assembly);
    }

    /* The program as plant 2 runs it. */
    function plantState(state, which) {
      if (which !== 2 || !hasPlant2(state)) return state;
      var P = state.program, A1 = P.assembly, A2 = P.plant2;
      var st = clone(state);
      st.program.assembly = A2;
      var regional = P.plant2_sourcing === "regional" ? eng.remapOrigins(st.bom, A2) : null;
      st.bom = st.bom.map(function (l, i) {
        var o = l.origin2 || (regional ? regional[i].origin : eng.resolveOrigin(l.origin, A1));
        var n = Object.assign({}, l, { origin: o });
        delete n.origin2;
        n.mode = eng.defaultMode(eng.resolveOrigin(o, A2), A2, l.mode);
        return n;
      });
      return st;
    }

    /* Plant 1 = program.assembly; plant 2 = the given country, whose home market is added and supplied by it. */
    function withPlants(state, country) {
      var st = clone(state), P = st.program;
      if (!country || !eng.countries[country] || country === P.assembly) return st;
      P.plant2 = country;
      P.plant2_sourcing = P.plant2_sourcing || "same";
      var t2 = eng.territoryOf(P.plant2);
      P.markets = (P.markets || []).map(function (m) { return Object.assign({ plant: m.code === t2 ? 2 : 1 }, m); });
      if (!P.markets.some(function (m) { return m.code === t2; })) P.markets.push({ code: t2, units: 12000, plant: 2 });
      return st;
    }

    function plantOf(state, marketCode) {
      var m = (state.program.markets || []).filter(function (x) { return x.code === marketCode; })[0];
      return m && Number(m.plant) === 2 && hasPlant2(state) ? 2 : 1;
    }

    function routeOf(pl, mres) {
      var r = pl.result, vi = mres.vehicle, exw = r.exw || 1;
      var keptParts = r.partsDuty - mres.drawback - (mres.offset || 0);
      var refundPct = r.partsDuty > 0 ? mres.drawback / r.partsDuty * 100 : 0;
      var partsRate = pl.analysis.overall.rate || 0;
      return {
        plant: pl.no, plantCode: pl.country, plantName: pl.name, market: mres.code, marketName: mres.name,
        domestic: !!vi.domestic, zone: !!vi.zone, blocked: !!mres.blocked, blockReason: mres.blockReason || "",
        partsRate: rd(partsRate), refundPct: rd(refundPct), refundRule: mres.refund ? mres.refund.rule.label : "", refundKind: mres.refund ? mres.refund.rule.kind : "none",
        refundSources: mres.refund && mres.refund.rule.sources || [],
        keptRate: rd(partsRate * (1 - refundPct / 100)),
        offsetPct: rd((mres.offset || 0) / exw * 100),
        partsShare: rd(r.material / exw * 100),
        partsPctOfValue: rd(keptParts / exw * 100),
        vehicleRate: vi.domestic ? 0 : rd(vi.totalRate || 0), miss: eng.originMiss(vi),
        vehiclePctOfValue: rd((vi.domestic ? 0 : vi.duty) / exw * 100),
        totalPctOfValue: rd((keptParts + (vi.domestic ? 0 : vi.duty)) / exw * 100),
        pref: vi.pref || null, base: vi.base ? { label: vi.base.label, rate: rd(vi.base.rate || 0) } : null,
        layers: (vi.layers || []).map(function (L) { return { id: L.id, label: L.label, add: rd(L.additional || 0), status: L.status }; }),
        refundByLine: mres.refund ? mres.refund.byLine : {}
      };
    }

    function plantView(no, state, r, a, label) {
      return { no: no, country: r.assembly, countryName: eng.countryName(r.assembly), name: (label && label(no)) || eng.countryName(r.assembly),
        territory: eng.territoryOf(r.assembly), state: state, result: r, analysis: a };
    }

    /* Both plants, every market from each, and each part along each route. r1/a1: plant 1's result and analysis (optional). */
    function analyse(state, r1, a1, label) {
      r1 = r1 || eng.runProgram(state);
      a1 = a1 || src.analyse(state, r1);
      var p1 = plantView(1, state, r1, a1, label), p2 = null;
      if (hasPlant2(state)) {
        var st2 = plantState(state, 2), r2_ = eng.runProgram(st2);
        p2 = plantView(2, st2, r2_, src.analyse(st2, r2_), label);
      }
      var plants = p2 ? [p1, p2] : [p1];
      var routes = r1.markets.map(function (m1, i) {
        var from = plants.map(function (pl) { return routeOf(pl, pl.result.markets[i]); });
        var built = plantOf(state, m1.code);
        var lowest = from.filter(function (x) { return !x.blocked; }).sort(function (a, b) { return a.totalPctOfValue - b.totalPctOfValue; })[0] || null;
        return { market: m1.code, name: m1.name, built: built, chosen: from[built - 1] || from[0], from: from, lowest: lowest ? lowest.plant : null };
      });
      // Each part in each plant, and along each route.
      var byId2 = {};
      if (p2) p2.analysis.lines.forEach(function (lv) { byId2[lv.id] = lv; });
      var dutyById = function (pl) { var o = {}; pl.result.lines.forEach(function (x) { o[x.line.id] = x.imp.perVehicle.duty || 0; }); return o; };
      var d1 = dutyById(p1), d2 = p2 ? dutyById(p2) : {};
      function partRoute(lv, pl, duties, route) {
        if (!lv) return null;
        var duty = duties[lv.id] || 0, ref = (route.refundByLine || {})[lv.id] || 0;
        var share = duty > 0 ? Math.min(1, ref / duty) : 0;
        var kept = rd(lv.rate * (1 - share)), car = rd((route.vehicleRate || 0) * (1 + kept / 100));
        return { plant: pl.no, market: route.market, rate: lv.rate, refundPts: rd(lv.rate - kept), kept: kept, vehicleRate: route.vehicleRate,
          carPts: car, total: rd(kept + car), domestic: route.domestic };
      }
      var lines = a1.lines.map(function (lv1) {
        var lv2 = byId2[lv1.id] || null;
        var out = { id: lv1.id, name: lv1.name, system: lv1.system, subsystem: lv1.subsystem, hs: lv1.hs, p1: lv1, p2: lv2, routes: {} };
        routes.forEach(function (rt) {
          out.routes[rt.market] = [partRoute(lv1, p1, d1, rt.from[0]), p2 ? partRoute(lv2, p2, d2, rt.from[1]) : null];
        });
        out.diff = lv2 ? rd(lv2.rate - lv1.rate) : 0;
        return out;
      });
      // Systems and subsystems side by side.
      var sys2 = {};
      if (p2) p2.analysis.systems.forEach(function (s) { sys2[s.id] = s; });
      var systems = a1.systems.map(function (s1) {
        var s2 = sys2[s1.id] || null, subs2 = {};
        if (s2) s2.subsystems.forEach(function (sb) { subs2[sb.name] = sb; });
        return { id: s1.id, name: s1.name, rate1: rd(s1.rate || 0), rate2: s2 ? rd(s2.rate || 0) : null, best1: rd(s1.bestRate || 0), best2: s2 ? rd(s2.bestRate || 0) : null,
          count: s1.count, subsystems: s1.subsystems.map(function (sb) {
            var sb2 = subs2[sb.name];
            return { name: sb.name, rate1: rd(sb.rate || 0), rate2: sb2 ? rd(sb2.rate || 0) : null, codes1: sb.codes, codes2: sb2 ? sb2.codes : [] };
          }) };
      });
      // Flags from both plants, each once, with the plant it came from.
      var flags = [], seen = {};
      plants.forEach(function (pl) {
        pl.result.flags.forEach(function (f) {
          var k = f.id + "|" + (f.parts || []).join(",");
          if (seen[k]) { seen[k].plants.push(pl.name); return; }
          seen[k] = Object.assign({}, f, { plants: [pl.name] });
          flags.push(seen[k]);
        });
      });
      var chosen = routes.map(function (rt) { return rt.chosen; });
      return { plants: plants, two: !!p2, routes: routes, lines: lines, systems: systems, flags: flags,
        summary: { parts1: rd(a1.overall.rate || 0), parts2: p2 ? rd(p2.analysis.overall.rate || 0) : null,
          best1: rd(a1.overall.bestRate || 0), best2: p2 ? rd(p2.analysis.overall.bestRate || 0) : null,
          routes: chosen.length, lowerElsewhere: routes.filter(function (rt) { return rt.lowest && rt.lowest !== rt.built; }).map(function (rt) { return rt.market; }) } };
    }

    return { analyse: analyse, plantState: plantState, withPlants: withPlants, hasPlant2: hasPlant2, plantOf: plantOf };
  }

  return { create: create };
});
