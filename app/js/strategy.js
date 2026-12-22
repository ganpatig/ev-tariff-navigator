/*
 * EV Tariff Navigator – per-system sourcing strategies (UMD: browser `EVTN.strategy`, Node `require`).
 *
 * Answers "where, and how, should this system be made?" for one EV system, on top of the engine:
 *   strat = EVTN.strategy.create(engine)
 *   strat.lanes(state, system, {premium})        -> strategy lanes: today, nearshore, friend-shore, localize,
 *                                                  buy the complete unit, best mix (and "your plan" if given)
 *   strat.whereOptions(state, base, system, sub)  -> countries ranked for one subassembly (part-level, fast)
 *   strat.completeOptions(state, system, opts)    -> "buy it built" options per country, with an FTA content test
 *   strat.planScenario(state, system, plan, opts) -> scenario object (lineOrigin / priceDelta / replace) for a user plan
 *   strat.roadmap(state, base, system, moves)     -> moves sequenced into 0–6 / 6–18 / 18–36 month horizons
 *
 * Every lane is re-run through engine.runProgram, so duties, fees, the Section 232 offset, drawback and
 * rules of origin on vehicle exports stay consistent with the rest of the app. Prices stay the same unless
 * a premium (%) is given; then every moved line (or bought-in unit) is re-priced by that premium.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else { root.EVTN = root.EVTN || {}; root.EVTN.strategy = factory(); }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var HORIZONS = [
    { id: "h1", label: "0–6 months", short: "0–6 mo", max: 6 },
    { id: "h2", label: "6–18 months", short: "6–18 mo", max: 18 },
    { id: "h3", label: "18–36 months", short: "18–36 mo", max: 1e9 }
  ];
  var REGION_KEYS = ["NA", "EU", "EA", "SEA", "SA", "AF", "ME"];
  var NEAR_EXTRA = { EU: ["MA"], AF: ["ES", "PT", "FR"], SA: ["TH"], ME: ["TR", "MA", "IN"] };
  var UNIT_EXTRA = ["KR", "JP", "DE", "PL", "HU", "CZ", "MX", "US", "CA", "CN", "TH", "IN", "MA", "TR", "SA"];
  var WHERE_EXTRA = ["US", "MX", "CA", "DE", "PL", "HU", "CZ", "ES", "MA", "TR", "UK", "JP", "KR", "TW", "CN", "TH", "VN", "IN", "SA"];

  function sum(a, f) { var s = 0; for (var i = 0; i < a.length; i++) s += f ? f(a[i], i) : a[i]; return s; }
  function uniq(a) { var o = []; a.forEach(function (x) { if (x && o.indexOf(x) < 0) o.push(x); }); return o; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  function create(eng) {
    var RM = eng.snapshot.roadmap || {};
    var LEAD = RM.lead_months || {};
    var UNITS = RM.complete_units || [];
    var ORIGINS = uniq(eng.originCountries().map(function (c) { return c.code; }).concat(eng.assemblyCountries().map(function (c) { return c.code; })));

    function subOf(l) { return l.subsystem || "Other"; }
    function leadMonths(sub, kind) {
      var e = LEAD[sub] || LEAD["default"] || { resource: 9, localize: 18 };
      return e[kind] || e.resource || 9;
    }
    function horizonOf(months) {
      for (var i = 0; i < HORIZONS.length; i++) if (months <= HORIZONS[i].max) return HORIZONS[i];
      return HORIZONS[HORIZONS.length - 1];
    }
    function unitFor(system) { return UNITS.filter(function (u) { return u.system === system; })[0] || null; }
    function regionKey(c) { var r = eng.regionOf(c); return REGION_KEYS.indexOf(r) >= 0 ? r : "EA"; }
    function valid(c) { return ORIGINS.indexOf(c) >= 0; }
    /* A tier-1 that builds a unit imports components, so only countries whose part tariffs are in the data qualify. */
    var BUILDERS = eng.assemblyCountries().map(function (c) { return c.code; });
    function canBuild(c) { return BUILDERS.indexOf(c) >= 0; }

    /* Country groups relative to the plant. */
    function nearSet(A) {
      var reg = eng.regionOf(A);
      var out = ORIGINS.filter(function (c) { return c !== A && eng.regionOf(c) === reg; });
      (NEAR_EXTRA[reg] || []).forEach(function (c) { if (c !== A && valid(c) && out.indexOf(c) < 0) out.push(c); });
      return out;
    }
    function friendSet(A) {
      var reg = eng.regionOf(A), terr = eng.territoryOf(A);
      return ORIGINS.filter(function (c) { return c !== "CN" && eng.regionOf(c) !== reg && eng.territoryOf(c) !== terr; });
    }

    /* Totals for one system (or one subassembly) in a program result. */
    function sysTotals(res, system) {
      var t = 0, fob = 0, mat = 0, landed = 0, n = 0, duty = 0;
      res.lines.forEach(function (x) {
        if (x.line.system !== system) return;
        t += x.imp.perVehicle.tariff; fob += x.imp.perVehicle.fob; mat += x.imp.perVehicle.material; landed += x.imp.perVehicle.landed; n++;
        duty += (x.imp.totalRate || 0) * (x.imp.perVehicle.fob || 0) / 100;
      });
      // rate: duties and fees over goods value. dutyRate: each part's duty rate weighted by its value (what the app shows,
      // the same definition as sourcing.js, so a system reads the same in every panel).
      return { tariff: t, fob: fob, material: mat, landed: landed, lines: n, rate: fob > 0 ? t / fob * 100 : 0, dutyRate: fob > 0 ? duty / fob * 100 : 0 };
    }
    function subTotals(res, system) {
      var m = {}, order = [];
      res.lines.forEach(function (x) {
        if (x.line.system !== system) return;
        var k = subOf(x.line);
        var g = m[k];
        if (!g) { g = m[k] = { sub: k, tariff: 0, duty: 0, fob: 0, landed: 0, lines: [], origins: [], domestic: true, unit: x.line.unit || null }; order.push(k); }
        g.tariff += x.imp.perVehicle.tariff; g.duty += (x.imp.totalRate || 0) * (x.imp.perVehicle.fob || 0) / 100; g.fob += x.imp.perVehicle.fob; g.landed += x.imp.perVehicle.landed;
        g.lines.push(x);
        if (g.origins.indexOf(x.origin) < 0) g.origins.push(x.origin);
        if (!x.imp.domestic) g.domestic = false;
      });
      return order.map(function (k) { var g = m[k]; g.rate = g.fob > 0 ? g.tariff / g.fob * 100 : 0; g.dutyRate = g.fob > 0 ? g.duty / g.fob * 100 : 0; return g; })
        .sort(function (a, b) { return b.tariff - a.tariff || b.landed - a.landed; });
    }

    /* One line imported from `origin` at the plant, optionally re-priced by `premium` %. */
    function partAt(line, origin, state, res, premium) {
      var A = state.program.assembly, o = eng.resolveOrigin(origin, A);
      return eng.partImport({ hs: line.hs, origin: o, assembly: A, price: (Number(line.unit_cost) || 0) * (1 + (premium || 0) / 100), qty: Number(line.qty) || 1,
        incoterm: line.incoterm, mode: eng.defaultMode(o, A, line.mode), claimPref: line.claimPref !== false, flags: line.flags || {}, system: line.system,
        options: res.options, evalDate: res.evalDate, year: res.year });
    }

    function moveKind(to, A) { return to === A || eng.territoryOf(to) === eng.territoryOf(A) ? "localize" : "resource"; }
    function describeMove(m, A) {
      var kind = moveKind(m.to, A), lead = leadMonths(m.sub, kind);
      m.kind = kind; m.lead = lead; m.horizon = horizonOf(lead).id;
      m.fromName = eng.countryName(m.from); m.toName = eng.countryName(m.to);
      m.label = m.name + ": " + m.fromName + " → " + m.toName;
      return m;
    }

    /*
     * Greedy lane: for each dutiable line of the system, find the cheapest landed origin among `cands(line)`
     * (part level), then accept moves one by one, largest first, only if the program's weighted landed cost
     * per vehicle falls. Program-level acceptance keeps rules-of-origin and offset effects honest.
     */
    function greedy(state, base, system, cands, premium, o) {
      o = o || {};
      var A = state.program.assembly, items = [];
      var prem = typeof premium === "function" ? premium : function () { return premium || 0; };
      base.lines.forEach(function (x) {
        if (x.line.system !== system || x.imp.perVehicle.tariff < 0.5) return;
        var best = null;
        uniq(cands(x.line)).forEach(function (o) {
          if (!valid(o) || o === x.origin) return;
          var imp = partAt(x.line, o, state, base, prem(x.line));
          var saving = x.imp.perVehicle.landed - imp.perVehicle.landed;
          if (saving > 0.5 && (!best || saving > best.saving)) best = { origin: o, saving: saving, imp: imp };
        });
        if (best) items.push({ lineId: x.line.id, name: x.line.name, sub: subOf(x.line), from: x.origin, to: best.origin, partSaving: best.saving,
          tariffBefore: x.imp.perVehicle.tariff, tariffAfter: best.imp.perVehicle.tariff, rateBefore: x.imp.effRate, rateAfter: best.imp.effRate,
          prefAfter: best.imp.pref, value: (Number(x.line.unit_cost) || 0) * (Number(x.line.qty) || 1) });
      });
      items.sort(function (a, b) { return b.partSaving - a.partSaving; });
      var sc = { lineOrigin: {}, priceDelta: {} }, cur = base, moves = [];
      items.forEach(function (m) {
        var trial = clone(sc), pm = prem({ id: m.lineId });
        trial.lineOrigin[m.lineId] = m.to;
        if (pm) trial.priceDelta[m.lineId] = pm;
        var r = eng.runProgram(state, trial);
        var need = o.minSaving ? o.minSaving(m) : 0.5;
        if (r.summary.landedPerVehicle < cur.summary.landedPerVehicle - need) {
          m.programSaving = cur.summary.landedPerVehicle - r.summary.landedPerVehicle;
          m.tariffSaving = cur.summary.tariffPerVehicle - r.summary.tariffPerVehicle;
          m.annualSaving = cur.summary.annualLanded - r.summary.annualLanded;
          // Rough walk-away premium: how much dearer the new source could be before the move stops paying.
          m.breakEvenPremium = pm + (m.value > 0 ? m.programSaving / m.value * 100 : 0);
          sc = trial; cur = r; moves.push(describeMove(m, A));
        }
      });
      return { sc: sc, result: cur, moves: moves };
    }

    /*
     * Best mix, phased the way a supply manager would run it: first move dutiable parts to existing suppliers abroad
     * (library supply base, near-shore and friend-shore countries; resourcing lead time), then localize in the
     * plant country only the parts that still carry duty and only where it saves at least $5 or 2% of the part.
     */
    function phasedBest(state, base, system, premium) {
      var A = state.program.assembly, aTerr = eng.territoryOf(A), near = nearSet(A), friend = friendSet(A);
      var g1 = greedy(state, base, system, function (line) {
        return eng.supplyBase(line, A).concat(near, friend).filter(function (c) { return eng.territoryOf(c) !== aTerr; });
      }, premium);
      var moved = {};
      g1.moves.forEach(function (m) { moved[m.lineId] = 1; });
      var st1 = eng.applyScenario(state, g1.sc);
      var g2 = greedy(st1, g1.result, system, function () { return [A]; }, function (line) { return moved[line.id] ? 0 : premium; },
        { minSaving: function (m) { return Math.max(5, 0.02 * m.value); } });
      var sc = clone(g1.sc), first = g1.moves.slice();
      g2.moves.forEach(function (m) {
        sc.lineOrigin[m.lineId] = m.to;
        if (premium) sc.priceDelta[m.lineId] = premium;
        m.value = m.value / (moved[m.lineId] && premium ? 1 + premium / 100 : 1);
        m.stage = 2;
        // A part re-sourced in stage 1 and then localized in stage 2 is one move from its original source.
        var m1 = first.filter(function (x) { return x.lineId === m.lineId; })[0];
        if (m1) {
          first.splice(first.indexOf(m1), 1);
          m.from = m1.from; m.tariffBefore = m1.tariffBefore; m.rateBefore = m1.rateBefore;
          m.programSaving += m1.programSaving; m.tariffSaving += m1.tariffSaving; m.annualSaving += m1.annualSaving;
          m.breakEvenPremium = (premium || 0) + (m.value > 0 ? m.programSaving / m.value * 100 : 0);
          describeMove(m, A);
        }
      });
      var r = g2.moves.length ? eng.runProgram(state, sc) : g1.result;
      return { sc: sc, result: r, moves: first.concat(g2.moves) };
    }

    /* ---------------------------------------------------------------- complete units ("buy it built") */
    function contentNeed(ag, unit, year) {
      if (unit.rvc && unit.rvc[ag.id] !== undefined) return unit.rvc[ag.id];
      var vr = ag.vehicle_roo || {};
      if (vr.type === "USMCA") return (unit.rvc && unit.rvc.USMCA) || 70;
      if (vr.type === "MAXNOM") {
        var by = (vr.by_year || {})[String(year)] || {};
        var mx = unit.system === "battery" ? (by.battery_maxnom || vr.battery_maxnom || by.maxnom || vr.maxnom) : (by.maxnom || vr.maxnom);
        return 100 - (mx || 50);
      }
      return vr.rvc_bd || vr.rvc_nc || 40;
    }

    /*
     * The unit a tier-1 in country X would ship: its components (from the BOM lines in the unit's subsystems),
     * sourced either the way that tier-1 would source them ("regional": the parts library's sources for X's region)
     * or exactly as today ("today": route the same components through X). Its price is the components, plus the
     * duty the tier-1 pays importing them into X (no IMMEX or drawback assumed), plus assembly value-add.
     * Preference into the plant is claimed only if the unit passes a simplified content test for the agreement.
     */
    function unitLine(state, base, unit, X, build, premium) {
      var A = state.program.assembly;
      var comps = state.bom.filter(function (l) { return l && l.system === unit.system && unit.subsystems.indexOf(subOf(l)) >= 0 && Number(l.qty) > 0; });
      if (!comps.length) return null;
      var compOrigins = comps.map(function (l) {
        if (build === "today") return eng.resolveOrigin(l.origin, A);
        var lib = eng.libById[l.lib];
        if (!lib) return eng.resolveOrigin(l.origin, A);
        var o = lib.origin[regionKey(X)];
        return !o || o === "LOCAL" ? X : o;
      });
      var xTerr = eng.territoryOf(X), aTerr = eng.territoryOf(A);
      var compValue = 0, embedded = 0, cnValue = 0, tags = [];
      comps.forEach(function (l, i) {
        var v = (Number(l.unit_cost) || 0) * (Number(l.qty) || 1), o = compOrigins[i];
        compValue += v;
        if (o === "CN") cnValue += v;
        if (eng.territoryOf(o) !== xTerr) {
          embedded += eng.partImport({ hs: l.hs, origin: o, assembly: X, price: Number(l.unit_cost) || 0, qty: Number(l.qty) || 1, incoterm: l.incoterm,
            mode: eng.defaultMode(o, X, l.mode), claimPref: true, flags: l.flags || {}, system: l.system, options: base.options, evalDate: base.evalDate, year: base.year }).perVehicle.tariff;
        }
        (l.tags || []).forEach(function (t) { if (tags.indexOf(t) < 0 && t !== "cell") tags.push(t); });
      });
      // 45X follows the cells: keep the "cell" tag only if every cell component is made where the unit is built.
      var cellIdx = comps.map(function (l, i) { return (l.tags || []).indexOf("cell") >= 0 ? i : -1; }).filter(function (i) { return i >= 0; });
      if (cellIdx.length && cellIdx.every(function (i) { return compOrigins[i] === X; })) tags.push("cell");
      var va = (compValue + embedded) * (unit.value_add_pct || 0) / 100;
      var value = (compValue + embedded + va) * (1 + (premium || 0) / 100);
      var test = null;
      if (xTerr !== aTerr) {
        var ag = eng.agreementsBetween(xTerr, aTerr, state.program.eval_date).filter(function (a) { return a.parts_pref === 0; })[0];
        if (ag) {
          var zone = ag.cumulation && ag.cumulation.length ? ag.cumulation : ag.parties;
          var orig = va + sum(comps, function (l, i) { return zone.indexOf(eng.territoryOf(compOrigins[i])) >= 0 ? (Number(l.unit_cost) || 0) * (Number(l.qty) || 1) : 0; });
          var share = orig / (compValue + embedded + va) * 100, need = contentNeed(ag, unit, Number(state.program.sop_year) || 2027);
          test = { agreement: ag.id, name: ag.name, share: share, need: need, met: share >= need };
        }
      }
      var line = { id: unit.id + "-" + X, lib: null, unit: unit.id, name: unit.name + " – built in " + eng.countryName(X), system: unit.system, subsystem: "Complete unit",
        hs: unit.hs, qty: 1, unit_cost: Math.round(value * 100) / 100, origin: X, incoterm: "FCA", mode: eng.defaultMode(X, A, "ocean"),
        claimPref: !test || test.met, flags: test && !test.met ? { non_originating: true } : {}, tags: tags,
        notes: unit.note + (build === "today" ? " Built from today's component sources." : " Components sourced in " + (eng.regionNames[regionKey(X)] || regionKey(X)) + ".") };
      return { unit: unit, X: X, build: build, line: line, comps: comps, compOrigins: compOrigins, compValue: compValue, embedded: embedded, valueAdd: va,
        value: value, test: test, cnShare: compValue > 0 ? cnValue / compValue * 100 : 0, domestic: xTerr === aTerr };
    }

    function unitCandidates(state, unit) {
      var A = state.program.assembly;
      var list = [A].concat(nearSet(A));
      state.bom.forEach(function (l) { if (l.system === unit.system && unit.subsystems.indexOf(subOf(l)) >= 0) list = list.concat(eng.supplyBase(l, A)); });
      return uniq(list.concat(UNIT_EXTRA)).filter(canBuild);
    }

    function completeOptions(state, system, o) {
      o = o || {};
      var unit = unitFor(system);
      if (!unit) return [];
      var base = o.base || eng.runProgram(state), premium = o.premium || 0, A = state.program.assembly;
      var out = [];
      (o.countries || unitCandidates(state, unit)).forEach(function (X) {
        (o.builds || ["regional", "today"]).forEach(function (build) {
          var u = unitLine(state, base, unit, X, build, premium);
          if (!u) return;
          if (build === "today" && out.some(function (p) { return p.X === X && p.build === "regional" && p.u.compOrigins.join() === u.compOrigins.join(); })) return;
          // The tier-1's assembly value-add replaces your own assembly labour one-for-one (conversion credit),
          // but it is part of the unit's customs value, so duty is paid on it.
          var sc = { replace: { remove: u.comps.map(function (l) { return l.id; }), add: [u.line] }, conversion_cost: Math.max(0, base.conversion - u.valueAdd) };
          var r = eng.runProgram(state, sc);
          var x = r.lines.filter(function (y) { return y.line.id === u.line.id; })[0];
          var item = { X: X, name: eng.countryName(X), build: build, u: u, sc: sc, result: r, sys: sysTotals(r, system),
            unitRate: x ? x.imp.effRate : 0, unitDutyRate: x ? x.imp.totalRate : 0, unitTariff: x ? x.imp.perVehicle.tariff : 0, pref: x ? x.imp.pref : null,
            deltaLanded: base.summary.landedPerVehicle - r.summary.landedPerVehicle, deltaTariff: base.summary.tariffPerVehicle - r.summary.tariffPerVehicle,
            annual: base.summary.annualLanded - r.summary.annualLanded, lead: unit.lead_months || 24, credit: u.valueAdd, marketEffects: marketEffects(base, r) };
          item.horizon = horizonOf(item.lead).id;
          // Substantial-transformation risk: mostly Chinese components assembled elsewhere may keep Chinese origin.
          if (X !== "CN" && u.cnShare >= 40 && eng.territoryOf(X) !== eng.territoryOf(A)) {
            var asCN = eng.partImport({ hs: unit.hs, origin: "CN", assembly: A, price: u.value, qty: 1, incoterm: "FCA", mode: eng.defaultMode("CN", A, "ocean"),
              claimPref: false, flags: {}, system: system, options: base.options, evalDate: base.evalDate, year: base.year });
            item.originRisk = { cnShare: u.cnShare, tariffIfCN: asCN.perVehicle.tariff, extra: asCN.perVehicle.tariff - item.unitTariff, rateIfCN: asCN.totalRate };
          }
          out.push(item);
        });
      });
      out.sort(function (a, b) { return b.deltaLanded - a.deltaLanded; });
      return out;
    }

    /* ---------------------------------------------------------------- subassembly "where" options */
    function whereOptions(state, base, system, sub, premium) {
      var A = state.program.assembly;
      var lines = base.lines.filter(function (x) { return x.line.system === system && subOf(x.line) === sub && !x.line.unit; });
      if (!lines.length) return [];
      var cands = [A].concat(nearSet(A));
      lines.forEach(function (x) { cands = cands.concat(eng.supplyBase(x.line, A)); });
      cands = uniq(cands.concat(WHERE_EXTRA)).filter(valid);
      var today = sum(lines, function (x) { return x.imp.perVehicle.tariff; }), todayLanded = sum(lines, function (x) { return x.imp.perVehicle.landed; });
      return cands.map(function (o) {
        var t = 0, landed = 0, fob = 0, duty = 0, prefs = [], layers = [];
        lines.forEach(function (x) {
          var imp = partAt(x.line, o, state, base, premium);
          t += imp.perVehicle.tariff; landed += imp.perVehicle.landed; fob += imp.perVehicle.fob; duty += (imp.totalRate || 0) * (imp.perVehicle.fob || 0) / 100;
          if (imp.pref) prefs.push(imp.pref);
          imp.layers.forEach(function (L) { if (L.additional > 0) layers.push(L.label); });
        });
        return { origin: o, name: eng.countryName(o), tariff: t, landed: landed, rate: fob > 0 ? t / fob * 100 : 0, dutyRate: fob > 0 ? duty / fob * 100 : 0, deltaTariff: t - today, deltaLanded: landed - todayLanded,
          pref: uniq(prefs)[0] || null, layers: uniq(layers), domestic: eng.territoryOf(o) === eng.territoryOf(A), today: lines.every(function (x) { return x.origin === o; }) };
      }).sort(function (a, b) { return a.landed - b.landed; });
    }

    /* ---------------------------------------------------------------- user plan */
    /* plan = { where: { <subsystem>: <country> }, unit: { X, build } | null } */
    function planScenario(state, system, plan, o) {
      o = o || {};
      var premium = o.premium || 0, A = state.program.assembly, unit = unitFor(system);
      var base = o.base || eng.runProgram(state);
      var useUnit = !!(plan && plan.unit && plan.unit.X && unit);
      var sc = { lineOrigin: {}, priceDelta: {} }, moves = [];
      state.bom.forEach(function (l) {
        if (!l || l.system !== system || Number(l.qty) <= 0) return;
        var sub = subOf(l), X = plan && plan.where ? plan.where[sub] : null;
        if (!X || (useUnit && unit.subsystems.indexOf(sub) >= 0)) return;
        var from = eng.resolveOrigin(l.origin, A);
        if (from === X) return;
        sc.lineOrigin[l.id] = X;
        if (premium) sc.priceDelta[l.id] = premium;
        moves.push(describeMove({ lineId: l.id, name: l.name, sub: sub, from: from, to: X, value: (Number(l.unit_cost) || 0) * (Number(l.qty) || 1) }, A));
      });
      var u = null;
      if (useUnit) {
        u = unitLine(state, base, unit, plan.unit.X, plan.unit.build || "regional", premium);
        if (u) {
          sc.replace = { remove: u.comps.map(function (l) { return l.id; }), add: [u.line] };
          sc.conversion_cost = Math.max(0, base.conversion - u.valueAdd);
          var lead = unit.lead_months || 24;
          moves.push({ kind: "complete", unit: unit.id, name: unit.name, sub: "Complete unit", from: "", to: u.X, toName: eng.countryName(u.X), fromName: "",
            label: "Buy " + unit.name.toLowerCase() + " from " + eng.countryName(u.X) + (u.build === "today" ? " (built from today's components)" : ""),
            lead: lead, horizon: horizonOf(lead).id, replace: sc.replace, credit: u.valueAdd, test: u.test, value: u.value });
        }
      }
      return { sc: sc, moves: moves, unitLine: u };
    }

    /* ---------------------------------------------------------------- roadmap */
    function addMove(sc, m, premium) {
      if (m.kind === "complete") { sc.replace = (sc.replace || []).concat([m.replace]); sc.credit = (sc.credit || 0) + (m.credit || 0); return; }
      sc.lineOrigin[m.lineId] = m.to;
      if (premium) sc.priceDelta[m.lineId] = premium;
    }
    function runCum(state, base, cum) {
      var sc = clone(cum);
      if (sc.credit) sc.conversion_cost = Math.max(0, base.conversion - sc.credit);
      delete sc.credit;
      return { sc: sc, r: eng.runProgram(state, sc) };
    }
    function roadmap(state, base, system, moves, premium) {
      var cum = { lineOrigin: {}, priceDelta: {}, replace: [] }, prev = base, steps = [], scOut = { lineOrigin: {} };
      HORIZONS.forEach(function (h) {
        var inH = (moves || []).filter(function (m) { return m.horizon === h.id; });
        inH.forEach(function (m) { addMove(cum, m, premium); });
        var r = prev;
        if (inH.length) { var run = runCum(state, base, cum); r = run.r; scOut = run.sc; }
        var a = sysTotals(prev, system), b = sysTotals(r, system);
        steps.push({ horizon: h, moves: inH, result: r, sysTariff: b.tariff, sysDelta: a.tariff - b.tariff, sysRateBefore: a.dutyRate, sysRate: b.dutyRate,
          landedDelta: prev.summary.landedPerVehicle - r.summary.landedPerVehicle, tariffDelta: prev.summary.tariffPerVehicle - r.summary.tariffPerVehicle,
          annualDelta: prev.summary.annualLanded - r.summary.annualLanded });
        prev = r;
      });
      return { start: sysTotals(base, system), end: sysTotals(prev, system), steps: steps, result: prev, sc: scOut,
        landedDelta: base.summary.landedPerVehicle - prev.summary.landedPerVehicle, tariffDelta: base.summary.tariffPerVehicle - prev.summary.tariffPerVehicle,
        annualDelta: base.summary.annualLanded - prev.summary.annualLanded };
    }

    /* ---------------------------------------------------------------- lanes */
    /* How a scenario changes vehicle duty in each export market, and which rule-of-origin tests flipped. */
    function marketEffects(base, r) {
      var tot = r.totalUnits || 1, out = [];
      r.markets.forEach(function (m) {
        var b = base.markets.filter(function (x) { return x.code === m.code; })[0];
        if (!b || m.vehicle.domestic) return;
        var d = m.vehicle.tariff - b.vehicle.tariff, w = d * (m.units || 0) / tot;
        if (Math.abs(w) < 1) return;
        var failing = [], fixed = [];
        (m.vehicle.roo || []).forEach(function (ro) {
          var bro = (b.vehicle.roo || []).filter(function (x) { return x.agreement === ro.agreement; })[0];
          ro.metrics.forEach(function (mt) {
            var bm = bro && bro.metrics.filter(function (x) { return x.label === mt.label; })[0];
            if (bm && bm.ok && !mt.ok) failing.push({ agreement: ro.agreement, label: mt.label, value: mt.value, threshold: mt.threshold, dir: mt.dir });
            if (bm && !bm.ok && mt.ok) fixed.push({ agreement: ro.agreement, label: mt.label, value: mt.value, threshold: mt.threshold, dir: mt.dir });
          });
        });
        out.push({ code: m.code, name: m.name, units: m.units, perUnit: d, weighted: w, prefBefore: b.vehicle.pref, prefAfter: m.vehicle.pref, failing: failing, fixed: fixed,
          rateBefore: b.vehicle.totalRate || 0, rateAfter: m.vehicle.totalRate || 0 });
      });
      return out.sort(function (a, b) { return Math.abs(b.weighted) - Math.abs(a.weighted); });
    }
    function prefChanges(base, r) {
      var out = [];
      r.markets.forEach(function (m) {
        var b = base.markets.filter(function (x) { return x.code === m.code; })[0];
        if (!b || m.vehicle.domestic) return;
        if (!!b.vehicle.pref !== !!m.vehicle.pref) out.push({ code: m.code, name: m.name, gained: !!m.vehicle.pref, agreement: m.vehicle.pref || b.vehicle.pref });
      });
      return out;
    }
    function lane(id, name, desc, base, system, r, moves, sc, extra) {
      var l = { id: id, name: name, desc: desc, result: r, moves: moves, sc: sc, sys: sysTotals(r, system),
        deltaLanded: base.summary.landedPerVehicle - r.summary.landedPerVehicle, deltaTariff: base.summary.tariffPerVehicle - r.summary.tariffPerVehicle,
        deltaParts: base.summary.partsTariffPerVehicle - r.summary.partsTariffPerVehicle, deltaVehicle: base.summary.vehicleTariffPerVehicle - r.summary.vehicleTariffPerVehicle,
        annual: base.summary.annualLanded - r.summary.annualLanded, prefChanges: prefChanges(base, r), marketEffects: marketEffects(base, r),
        newBlockers: r.flags.filter(function (f) { return f.severity === "critical"; }).length - base.flags.filter(function (f) { return f.severity === "critical"; }).length };
      return Object.assign(l, extra || {});
    }
    function names(list, n) {
      var s = list.slice(0, n).map(function (c) { return eng.countryName(c); });
      return s.join(", ") + (list.length > n ? "…" : "");
    }

    function lanes(state, system, o) {
      o = o || {};
      var premium = o.premium || 0, base = o.base || eng.runProgram(state), A = state.program.assembly;
      var near = nearSet(A), friend = friendSet(A);
      var out = [lane("today", "Today", "Your BOM as it stands.", base, system, base, [], { lineOrigin: {} })];
      var defs = [
        { id: "near", name: "Nearshore", desc: "Dutiable parts move to the plant's own region (" + names(near, 4) + ").", cands: function () { return near; } },
        { id: "friend", name: "Friend-shore", desc: "Dutiable parts move to partners outside the region and outside China (" + names(friend.filter(function (c) { return ["KR", "JP", "DE", "PL", "TW", "UK", "MX", "US", "IN", "TH"].indexOf(c) >= 0; }), 4) + ").", cands: function () { return friend; } },
        { id: "local", name: "Make it in " + eng.countryName(A), desc: "Dutiable parts are made in the plant country.", cands: function () { return [A]; } },
        { id: "best", name: "Best mix (phased)", desc: "First re-source dutiable parts to existing suppliers abroad, then make in " + eng.countryName(A) + " only what still carries duty. Checked at program level." }
      ];
      defs.forEach(function (d) {
        var g = d.id === "best" ? phasedBest(state, base, system, premium) : greedy(state, base, system, d.cands, premium);
        out.push(lane(d.id, d.name, d.desc, base, system, g.result, g.moves, g.sc));
      });
      var unit = unitFor(system);
      if (unit) {
        var opts = completeOptions(state, system, { base: base, premium: premium, builds: ["regional"] });
        var best = opts[0];
        if (best) {
          var lead = unit.lead_months || 24;
          var mv = { kind: "complete", unit: unit.id, name: unit.name, sub: "Complete unit", from: "", fromName: "", to: best.X, toName: best.name,
            label: "Buy " + unit.name.toLowerCase() + " from " + best.name, lead: lead, horizon: horizonOf(lead).id, replace: best.sc.replace, credit: best.credit, test: best.u.test, value: best.u.value,
            programSaving: best.deltaLanded, tariffSaving: best.deltaTariff, annualSaving: best.annual };
          out.push(lane("unit", "Buy it built: " + best.name, "A tier-1 in " + best.name + " builds the " + unit.name.toLowerCase() + " (HS " + unit.hs + ") with its own regional suppliers; you import one unit instead of its parts.",
            base, system, best.result, [mv], best.sc, { unit: unit, option: best }));
        }
      }
      if (o.plan) {
        var p = planScenario(state, system, o.plan, { base: base, premium: premium });
        if (p.moves.length) {
          var rp = eng.runProgram(state, p.sc);
          out.push(lane("plan", "Your plan", "The where/how choices you set for each subassembly below.", base, system, rp, p.moves, p.sc, { plan: p }));
        }
      }
      out.forEach(function (l) {
        l.rm = roadmap(state, base, system, l.moves, premium);
        l.within18 = l.rm.steps[0].landedDelta + l.rm.steps[1].landedDelta;
      });
      var real = out.filter(function (l) { return l.id !== "today"; });
      var top = real.slice().sort(function (a, b) { return b.deltaLanded - a.deltaLanded; })[0];
      if (top && top.deltaLanded > 0.5) top.largest = true;
      var fast = real.slice().sort(function (a, b) { return b.within18 - a.within18; })[0];
      if (fast && fast.within18 > 0.5) fast.fastest = true;
      return out;
    }

    return {
      HORIZONS: HORIZONS, lanes: lanes, greedy: greedy, phasedBest: phasedBest, completeOptions: completeOptions, unitLine: unitLine, unitFor: unitFor, whereOptions: whereOptions,
      planScenario: planScenario, roadmap: roadmap, marketEffects: marketEffects, sysTotals: sysTotals, subTotals: subTotals, nearSet: nearSet, friendSet: friendSet,
      leadMonths: leadMonths, horizonOf: horizonOf, subOf: subOf, units: UNITS
    };
  }

  return { create: create, HORIZONS: HORIZONS };
});
