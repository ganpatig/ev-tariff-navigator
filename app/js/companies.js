/*
 * Automakers and their public plant footprint (data/curated/automakers.json, carried in the snapshot as "automakers"),
 * and the user's choice of company and factories. Tariff rates never depend on the company: it only pre-fills where
 * the vehicle is built and which markets it serves.
 *
 *   var co = EVTN.companies.create(engine, sourcing);   // Node: require("app/js/companies.js").create(eng, src)
 *   co.list()                        -> companies A–Z, each with its plants, plant countries and counts
 *   co.get(id), co.plant(plantId)    -> one company; { company, plant } for a plant id
 *   co.defaults(companyId)           -> suggested main factory, comparison factory and markets
 *   co.apply(state, companyId, pick) -> the program set up for a company (factories, plant countries, markets, EU CVD group);
 *                                       a main factory in another region takes that region's usual supplier countries
 *   co.setFactory(state, which, key) -> main (1) or comparison (2) factory: a plant id, "country:XX", or "" (no comparison);
 *                                       moving the main factory keeps every part's supplier country, as co.compare assumes
 *   co.label(state, which)           -> "Factory ZERO (US)", or the country's name when no factory is named
 *   co.compare(state, countries)     -> each candidate country: parts tariff today and from the lowest-tariff supplier
 *                                       countries, and the total tariff on the car in each market from there
 *   co.useCellPlant(state, plantId)  -> the battery cells sourced from one of the company's battery plants
 *
 * Program fields: program.company (company id, "" = none chosen), program.factory1 and program.factory2 (plant ids,
 * "" = a country without a named factory). program.assembly and program.plant2 stay the plant countries that every
 * other module reads. UMD: the browser gets EVTN.companies, Node tests require() the same code.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else (root.EVTN = root.EVTN || {}).companies = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Four decimals, because the screen rounds again: 1.2463 must show as 1.2, not as 1.25 and then 1.3.
  function rd(x) { return Math.round(x * 1e4) / 1e4; }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  var STATUS_RANK = { operating: 0, ramping: 1, retooling: 2, under_construction: 3, idle: 4 };
  var EV_RANK = { yes: 0, planned: 1, "": 2, no: 3 };
  var STATUS_LABEL = { operating: "Operating", ramping: "Ramping up", retooling: "Retooling", under_construction: "Under construction", idle: "Idle" };
  var TYPE_LABEL = { vehicle: "Vehicle assembly", battery: "Battery", components: "Components" };
  var NEIGHBOURS = ["MX", "CA"];   // after EV-building plants, a comparison plant is looked for here first, then at home

  function create(eng, src) {
    var data = (eng.snapshot && eng.snapshot.automakers) || {};
    var assembly = {};
    eng.assemblyCountries().forEach(function (c) { assembly[c.code] = 1; });
    var markets = {};
    eng.marketList().forEach(function (m) { markets[m.code] = 1; });

    var companies = (data.companies || []).map(function (c) {
      var countries = [];
      c.plants.forEach(function (p) { if (countries.indexOf(p.country) < 0) countries.push(p.country); });
      var veh = c.plants.filter(function (p) { return p.type === "vehicle"; });
      return Object.assign({}, c, {
        countries: countries,
        vehiclePlants: veh,
        usVehicle: veh.filter(function (p) { return p.country === "US"; }).length,
        evPlants: c.plants.filter(function (p) { return p.ev === "yes"; }).length
      });
    }).sort(function (a, b) { return a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1; });
    var byId = {}, plantById = {};
    companies.forEach(function (c) {
      byId[c.id] = c;
      c.plants.forEach(function (p) { plantById[p.id] = { company: c, plant: p }; });
    });

    function get(id) { return byId[id] || null; }
    function plant(id) { return plantById[id] || null; }
    function canAssemble(p) { return p && p.type === "vehicle" && !!assembly[p.country]; }
    function rankPlant(a, b) {
      return (EV_RANK[a.ev] - EV_RANK[b.ev]) || (STATUS_RANK[a.status] - STATUS_RANK[b.status]);
    }

    /* The main factory: the company's best US vehicle plant (building EVs, operating), else its best plant anywhere.
       The comparison factory: its best EV-building vehicle plant in another country, Mexico and Canada first, then home. */
    function defaults(companyId) {
      var c = get(companyId);
      if (!c) return { main: null, compare: null, markets: ["US", "CA", "MX"] };
      var veh = c.vehiclePlants.filter(canAssemble);
      var us = veh.filter(function (p) { return p.country === "US"; }).sort(rankPlant);
      var main = us[0] || veh.slice().sort(rankPlant)[0] || null;
      var others = veh.filter(function (p) { return main && p.country !== main.country; });
      var order = function (p) {
        var i = NEIGHBOURS.indexOf(p.country);
        return i >= 0 ? i : p.country === c.hq ? NEIGHBOURS.length : NEIGHBOURS.length + 1;
      };
      var compare = others.slice().sort(function (a, b) {
        return (EV_RANK[a.ev] - EV_RANK[b.ev]) || (order(a) - order(b)) || (STATUS_RANK[a.status] - STATUS_RANK[b.status]);
      })[0] || null;
      var mk = ["US", "CA", "MX"];
      if (main && mk.indexOf(eng.territoryOf(main.country)) < 0 && markets[eng.territoryOf(main.country)]) mk.unshift(eng.territoryOf(main.country));
      if (compare && markets[eng.territoryOf(compare.country)] && mk.indexOf(eng.territoryOf(compare.country)) < 0) mk.push(eng.territoryOf(compare.country));
      return { main: main ? main.id : null, compare: compare ? compare.id : null, markets: mk };
    }

    // "gm-ramos-arizpe" -> { country: "MX", factory: "gm-ramos-arizpe" }; "country:MX" -> { country: "MX", factory: "" }
    function resolveKey(key) {
      if (!key) return null;
      if (String(key).indexOf("country:") === 0) {
        var cc = String(key).slice(8);
        return assembly[cc] ? { country: cc, factory: "" } : null;
      }
      var hit = plant(key);
      return hit && canAssemble(hit.plant) ? { country: hit.plant.country, factory: hit.plant.id } : null;
    }

    // Markets each supplied by plant 2 when it is that plant's home market, else by plant 1; plant 2's home market is
    // added when it is a sales market of the model.
    function assignMarkets(P, addHome) {
      var t2 = P.plant2 ? eng.territoryOf(P.plant2) : null;
      if (t2 && addHome && markets[t2] && !P.markets.some(function (m) { return m.code === t2; })) P.markets.push({ code: t2, units: 10000, plant: 2 });
      P.markets.forEach(function (m) {
        if (!t2) m.plant = 1;
        else if (m.code === t2) m.plant = 2;
        else if (Number(m.plant) !== 2) m.plant = 1;
      });
    }

    /* The program set up for a company. pick: { main, compare, markets } overrides the defaults (plant ids or
       "country:XX"; compare "" = none; markets = territory codes). The parts list is kept. */
    function apply(state, companyId, pick) {
      pick = pick || {};
      var st = clone(state), P = st.program, c = get(companyId), d = defaults(companyId);
      var m1 = resolveKey(pick.main !== undefined ? pick.main : d.main) || { country: P.assembly || "US", factory: "" };
      if (eng.regionOf(m1.country) !== eng.regionOf(P.assembly || "US")) st.bom = eng.remapOrigins(st.bom, m1.country);
      var m2 = resolveKey(pick.compare !== undefined ? pick.compare : d.compare);
      if (m2 && m2.country === m1.country) m2 = null;
      P.company = c ? c.id : "";
      P.assembly = m1.country; P.factory1 = m1.factory;
      P.plant2 = m2 ? m2.country : ""; P.factory2 = m2 ? m2.factory : "";
      P.plant2_sourcing = P.plant2_sourcing || "same";
      var mk = (pick.markets || d.markets).filter(function (code) { return markets[code]; });
      if (!mk.length) mk = ["US"];
      var old = {};
      (P.markets || []).forEach(function (m) { old[m.code] = m; });
      P.markets = mk.map(function (code) { return { code: code, units: old[code] ? old[code].units : 10000, plant: 1 }; });
      assignMarkets(P, false);
      P.vehicle = P.vehicle || {};
      P.vehicle.oem = c && c.cvd ? c.cvd : "OTHER";
      return st;
    }

    /* Main (1) or comparison (2) factory. key: a plant id, "country:XX", or "" to drop the comparison plant. */
    function setFactory(state, which, key) {
      var st = clone(state), P = st.program, r = resolveKey(key);
      if (which === 2) {
        if (!r || r.country === P.assembly) { P.plant2 = ""; P.factory2 = ""; assignMarkets(P, false); return st; }
        P.plant2 = r.country; P.factory2 = r.factory;
        P.plant2_sourcing = P.plant2_sourcing || "same";
        assignMarkets(P, true);
        return st;
      }
      if (!r) return st;
      var A0 = P.assembly;
      if (r.country !== A0) st.bom.forEach(function (l) {   // parts made next to the old main factory now ship from there
        if (!l.origin || l.origin === "LOCAL") l.origin = A0;
        l.mode = eng.defaultMode(eng.resolveOrigin(l.origin, r.country), r.country, l.mode);
      });
      P.assembly = r.country; P.factory1 = r.factory;
      if (P.plant2 === P.assembly) {   // the comparison plant cannot be in the same country: the two swap roles
        P.plant2 = state.program.assembly !== r.country ? state.program.assembly : "";
        P.factory2 = P.plant2 ? (state.program.factory1 || "") : "";
      }
      assignMarkets(P, false);
      return st;
    }

    function label(state, which) {
      var P = state.program, country = which === 2 ? P.plant2 : P.assembly, f = which === 2 ? P.factory2 : P.factory1;
      if (!country) return "";
      var hit = f ? plant(f) : null;
      return hit && hit.plant.country === country ? hit.plant.name + " (" + country + ")" : eng.countryName(country);
    }
    function factoryOf(state, which) {
      var f = which === 2 ? state.program.factory2 : state.program.factory1;
      var hit = f ? plant(f) : null, country = which === 2 ? state.program.plant2 : state.program.assembly;
      return hit && hit.plant.country === country ? hit.plant : null;
    }

    // The program built in another country with the same supplier countries (parts made next to the main plant are
    // shipped over), like plant 2 in plants.js.
    function stateAt(state, country) {
      var A1 = state.program.assembly, st = clone(state);
      st.program.assembly = country;
      st.program.plant2 = ""; st.program.factory2 = "";
      st.bom = st.bom.map(function (l) {
        var o = eng.resolveOrigin(l.origin, A1);
        var n = Object.assign({}, l, { origin: o });
        delete n.origin2;
        n.mode = eng.defaultMode(eng.resolveOrigin(o, country), country, l.mode);
        return n;
      });
      return st;
    }

    /* Each candidate country: parts tariff (value-weighted, % of the parts' customs value) today and from the
       lowest-tariff supplier countries, and per market the car duty and the total tariff (parts duty kept + car duty,
       % of the car's ex-works value). */
    function compare(state, countries) {
      var seen = {}, list = [];
      (countries || []).forEach(function (c) { if (assembly[c] && !seen[c]) { seen[c] = 1; list.push(c); } });
      var P = state.program;
      return list.map(function (c) {
        var st = c === P.assembly ? state : stateAt(state, c);
        var r = eng.runProgram(st), a = src.analyse(st, r), exw = r.exw || 1;
        var mk = r.markets.map(function (m) {
          var vi = m.vehicle, kept = r.partsDuty - (m.drawback || 0) - (m.offset || 0);
          return { code: m.code, name: m.name, blocked: !!m.blocked, domestic: !!vi.domestic, pref: vi.pref || null, miss: eng.originMiss(vi),
            carRate: vi.domestic ? 0 : rd(vi.totalRate || 0), total: rd((kept + (vi.domestic ? 0 : vi.duty)) / exw * 100) };
        });
        return { country: c, name: eng.countryName(c), current: c === P.assembly ? 1 : c === P.plant2 ? 2 : 0,
          partsRate: rd(a.overall.rate || 0), bestRate: rd(a.overall.bestRate || 0), markets: mk,
          critical: r.flags.filter(function (f) { return f.severity === "critical"; }).length };
      });
    }

    /* Battery cells (library part BAT-CELL and lines tagged "cell") from one of the company's battery plants. */
    function useCellPlant(state, plantId) {
      var hit = plant(plantId), st = clone(state);
      if (!hit || hit.plant.type !== "battery") return st;
      var c = hit.plant.country, n = 0;
      st.bom.forEach(function (l) {
        if (l.lib === "BAT-CELL" || (l.tags || []).indexOf("cell") >= 0) {
          l.origin = c === st.program.assembly ? "LOCAL" : c;
          l.mode = eng.defaultMode(c, st.program.assembly, l.mode);
          n++;
        }
      });
      st._changed = n;
      return st;
    }

    return { list: function () { return companies; }, get: get, plant: plant, defaults: defaults, apply: apply, setFactory: setFactory,
      label: label, factoryOf: factoryOf, compare: compare, useCellPlant: useCellPlant, canAssemble: canAssemble,
      asOf: data.as_of || "", STATUS_LABEL: STATUS_LABEL, TYPE_LABEL: TYPE_LABEL };
  }

  return { create: create };
});
