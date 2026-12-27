/*
 * EV Tariff Navigator – calculation engine (UMD: browser global `TariffEngine`, Node `require`).
 *
 * Pure functions over a data snapshot (window.EVTN_SNAPSHOT / data/snapshots/<id>/snapshot.json).
 * No DOM access. Every number it returns carries the layer, rule and source ids that produced it,
 * so the UI can show a citation for each rate.
 *
 * Main entry points
 *   const eng = TariffEngine.create(snapshot)
 *   eng.defaultState()                        -> program + BOM from the EV system library
 *   eng.runProgram(state, scenario?)          -> per-line duties, per-market vehicle duties, ROO, flags, totals
 *   eng.partImport({...})                     -> stacked rate breakdown for one part into one territory
 *   eng.vehicleImport({...})                  -> stacked rate breakdown for the finished vehicle
 *   eng.compareOrigins(state, lineId)         -> every origin for one part, ranked
 *   eng.compareAssembly(state, {remap})       -> every assembly country, ranked
 *   eng.opportunities(state)                  -> best re-sourcing moves (program-level, incl. ROO)
 *   eng.breakEven(state, lineId, origin)      -> unit price at which an alternative origin breaks even
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.TariffEngine = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var CATEGORY_PRIORITY = { s232_auto: 1, s232_auto_cert: 1.5, s232_metal: 2 };
  var PRC_LINKED_OEMS = ["BYD", "GEELY", "SAIC", "COOP", "ALL"];
  var OEMS = [
    { code: "OTHER", label: "Non-Chinese OEM", cvd: "COOP" },
    { code: "TESLA", label: "Tesla (Shanghai)", cvd: "TESLA" },
    { code: "VW-ANHUI", label: "VW Anhui (EU price undertaking)", cvd: "VW-ANHUI" },
    { code: "BYD", label: "BYD", cvd: "BYD" },
    { code: "GEELY", label: "Geely group", cvd: "GEELY" },
    { code: "SAIC", label: "SAIC", cvd: "SAIC" },
    { code: "COOP", label: "Other cooperating Chinese OEM", cvd: "COOP" },
    { code: "ALL", label: "Other Chinese OEM (non-cooperating)", cvd: "ALL" }
  ];
  var INCOTERMS = ["EXW", "FCA", "FOB", "CPT", "CFR", "CIP", "CIF", "DAP", "DDP"];
  var SYSTEM_LABELS = {
    battery: "Battery & BMS", powertrain: "E-Powertrain", charging: "Charging & Power Electronics",
    thermal: "Thermal", body: "Body, Chassis & BIW", adas: "ADAS, Infotainment & Cockpit", upstream: "Upstream cell materials"
  };
  var US_FTA_IDS = ["USMCA", "KORUS", "US-MA", "US-AU"];

  function r2(x) { return Math.round(x * 100) / 100; }
  function clamp(x, lo, hi) { return Math.max(lo, Math.min(hi, x)); }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function sum(arr, f) { var s = 0; for (var i = 0; i < arr.length; i++) s += f ? f(arr[i]) : arr[i]; return s; }
  function uniq(arr) { var o = []; arr.forEach(function (x) { if (o.indexOf(x) < 0) o.push(x); }); return o; }

  function create(snapshot) {
    var S = snapshot;
    var meta = S.meta;
    var countries = {}, territories = S.countries.territories, regionNames = S.countries.regions;
    S.countries.countries.forEach(function (c) { countries[c.code] = c; });
    var catalog = {};
    S.hs_catalog.forEach(function (r) { catalog[r.code] = r; });
    // Codes corrected against the official schedules keep resolving, so saved BOMs and CSV imports with an old code still work.
    var aliases = {};
    (S.hs_code_changes || []).forEach(function (c) { if (catalog[c.new] && !catalog[c.old]) { aliases[c.old] = c.new; catalog[c.old] = catalog[c.new]; } });
    var sources = {};
    S.sources.forEach(function (s) { sources[s.id] = s; });
    var agreements = S.agreements.agreements;
    var measures = S.measures.measures;
    var vrates = S.vehicle_rates;
    var PF = S.programs_flags;
    var library = S.library;
    var libById = {};
    library.forEach(function (p) { libById[p.id] = p; });
    // Granular components (bolts, transistors, chokes…) and how they split a library subassembly (teardowns).
    var components = S.components || [], compById = {}, teardownsByParent = {};
    components.forEach(function (c) { compById[c.id] = c; });
    (S.teardowns || []).forEach(function (t) { (teardownsByParent[t.parent] = teardownsByParent[t.parent] || []).push(t); });
    var LOG = PF.logistics;

    /* ---------------------------------------------------------------- codes */
    function territoryOf(code) {
      if (!code) return null;
      if (countries[code]) return countries[code].territory;
      return territories[code] ? code : null;
    }
    function regionOf(code) {
      if (countries[code]) return countries[code].region;
      if (code === "EU") return "EU";
      return null;
    }
    function countryName(code) {
      if (code === "LOCAL") return "Local (assembly country)";
      if (countries[code]) return countries[code].name;
      if (territories[code]) return territories[code].name;
      return code;
    }
    function resolveOrigin(origin, assembly) { return !origin || origin === "LOCAL" ? assembly : origin; }
    function inList(list, country) {
      if (!list || !list.length) return false;
      var t = territoryOf(country);
      return list.indexOf("*") >= 0 || list.indexOf(country) >= 0 || (t && list.indexOf(t) >= 0);
    }
    function overrideFor(map, country) {
      if (!map) return null;
      return map[country] || map[territoryOf(country)] || null;
    }
    function dateOk(item, evalDate) {
      var eff = item.effective || item.in_force;
      if (eff && eff > evalDate) return false;
      if (item.expires && item.expires < evalDate) return false;
      return true;
    }
    function marketList() {
      return Object.keys(vrates.rates).map(function (k) { return { code: k, name: territories[k] ? territories[k].name : k }; });
    }
    function assemblyCountries() {
      return S.countries.countries.filter(function (c) { return c.roles.indexOf("assembly") >= 0; });
    }
    function originCountries() {
      return S.countries.countries.filter(function (c) { return c.roles.indexOf("origin") >= 0; });
    }

    /* ---------------------------------------------------------------- options */
    function defaultOptions() {
      var o = {};
      Object.keys(PF.options).forEach(function (k) { o[k] = PF.options[k].default; });
      o.lvc_tech_credit = 5;
      o.avg_entry_value_usd = LOG.avg_entry_value_usd;
      return o;
    }

    /* ---------------------------------------------------------------- agreements */
    function agreementsBetween(originTerr, destTerr, evalDate, includePending) {
      if (!originTerr || !destTerr || originTerr === destTerr) return [];
      return agreements.filter(function (a) {
        if (a.parties.indexOf(originTerr) < 0 || a.parties.indexOf(destTerr) < 0) return false;
        if (a.grants && (a.grants[destTerr] || []).indexOf(originTerr) < 0) return false;
        if (a.status === "pending") return !!includePending;
        return dateOk(a, evalDate);
      });
    }
    function pendingAgreements(originTerr, destTerr) {
      return agreements.filter(function (a) {
        return a.status === "pending" && a.parties.indexOf(originTerr) >= 0 && a.parties.indexOf(destTerr) >= 0 && originTerr !== destTerr;
      });
    }

    /* ---------------------------------------------------------------- base rates */
    var NO_COLUMN_DEFAULT = { NO: 0, CH: 0, AU: 5, BR: 16 };
    function mfnPartRate(row, destTerr) {
      if (!row) return { rate: 0, conf: "estimate", basis: "no catalog line" };
      var v = row.rates[destTerr];
      if (v === undefined || v === null) {
        if (NO_COLUMN_DEFAULT[destTerr] !== undefined) return { rate: NO_COLUMN_DEFAULT[destTerr], conf: "estimate", basis: "territory default" };
        return { rate: 0, conf: "estimate", basis: "no data" };
      }
      var basis = row.basis[destTerr];
      var conf = basis && basis.indexOf("official") === 0 ? "official" : basis && basis.indexOf("derived") === 0 ? "estimate"
        : destTerr === "US" ? row.conf_us : destTerr === "EU" ? row.conf_eu : "curated";
      return { rate: v, conf: conf, basis: basis || "curated" };
    }
    function vehicleMfn(destTerr, vclass, cifValue) {
      var vr = vrates.rates[destTerr];
      if (!vr) return { rate: 0, conf: "estimate", sources: [], note: "No vehicle rate in snapshot" };
      var rate = vr[vclass] !== undefined ? vr[vclass] : vr.passenger;
      var note = vr.note;
      if (vr.value_tiers && vr.value_tiers[vclass]) {
        var tiers = vr.value_tiers[vclass];
        for (var i = 0; i < tiers.length; i++) {
          if (tiers[i].max_usd === null || cifValue <= tiers[i].max_usd) { rate = tiers[i].rate; break; }
        }
        note = "The tier for this car's customs value applies. " + note;
      }
      return { rate: rate, conf: vr.conf, sources: vr.sources, note: note, hts: vr.hts ? vr.hts[vclass] : "" };
    }

    /* ---------------------------------------------------------------- logistics */
    function freightPct(originCountry, destCountry, mode) {
      if (originCountry === destCountry) return LOG.same_country_pct;
      if (mode === "air") return LOG.air_pct;
      var ro = regionOf(originCountry), rd = regionOf(destCountry);
      if (ro && rd && ro === rd) return LOG.same_region_pct;
      var lane = LOG.lanes[ro + "-" + rd];
      return lane !== undefined ? lane : LOG.default_intercontinental_pct;
    }
    function transitDays(originCountry, destCountry, mode) {
      var T = LOG.transit_days;
      if (mode === "air") return T.air;
      var ro = regionOf(originCountry), rd = regionOf(destCountry);
      if (originCountry === destCountry || ro === rd) return T.same_region;
      return T[ro + "-" + rd] || T[rd + "-" + ro] || T["default"];
    }

    /* Road/rail is possible inside one territory and inside North America or Europe; elsewhere a "land" lane is treated as ocean. */
    function landLane(origin, assembly) {
      if (origin === assembly || territoryOf(origin) === territoryOf(assembly)) return true;
      var ro = regionOf(origin);
      return ro === regionOf(assembly) && (ro === "NA" || ro === "EU");
    }
    function effectiveMode(origin, assembly, mode) {
      if (mode === "air") return "air";
      if (origin === assembly || territoryOf(origin) === territoryOf(assembly)) return "land";
      var land = landLane(origin, assembly);
      if (mode === "land" && !land) return "ocean";
      return mode || (land ? "land" : "ocean");
    }
    /* Natural mode after a part moves to a new origin: keep air freight, otherwise land where possible, else ocean. */
    function defaultMode(origin, assembly, prev) {
      var o = resolveOrigin(origin, assembly);
      if (prev === "air") return "air";
      return landLane(o, assembly) ? "land" : "ocean";
    }

    /* Realistic supply base for a BOM line: the parts library's regional sources (LOCAL = that region's hubs),
       plus near-shore hubs for the plant's region; Canada is added for aluminium/steel parts in North America. */
    var LOCAL_HUBS = { NA: ["US", "MX"], EU: ["DE", "PL", "CZ", "HU", "ES"], EA: ["CN", "JP", "KR"], SEA: ["TH"], SA: ["IN"], AF: ["MA"], ME: ["SA"] };
    var NEAR_HUBS = { NA: ["US", "MX"], EU: ["PL", "CZ", "HU", "MA", "TR", "UK"], EA: ["CN", "JP", "KR"], SEA: ["TH", "VN"], SA: ["IN"], AF: ["MA"], LATAM: ["MX", "BR"], OC: ["AU"],
      ME: ["SA", "TR", "MA", "IN"] };
    var GENERAL_BASE = ["US", "MX", "DE", "PL", "CZ", "HU", "ES", "JP", "KR", "CN", "TW", "TH", "VN", "IN", "MA", "TR", "SA"];
    /* Countries that already make a part: the parts library's source for each region (LOCAL read as that region's
       hubs). A line without a library part borrows the sources of library parts with the same tariff code. */
    function knownSources(line) {
      if (line.comp && compById[line.comp]) return compById[line.comp].origins.filter(function (c) { return countries[c]; });
      var libs = line.lib && libById[line.lib] ? [libById[line.lib]] : library.filter(function (q) { return q.hs_code === line.hs; });
      var out = [];
      libs.forEach(function (lib) {
        Object.keys(lib.origin || {}).forEach(function (rk) {
          var v = lib.origin[rk];
          (v === "LOCAL" ? (LOCAL_HUBS[rk] || []) : [v]).forEach(function (c) { if (c && countries[c] && out.indexOf(c) < 0) out.push(c); });
        });
      });
      return out;
    }
    function supplyBase(line, assembly) {
      var lib = libById[line.lib], out = [];
      function add(c) { if (c && c !== "LOCAL" && countries[c] && out.indexOf(c) < 0) out.push(c); }
      if (line.comp && compById[line.comp]) compById[line.comp].origins.forEach(add);
      else if (lib && lib.origin) {
        Object.keys(lib.origin).forEach(function (rk) {
          var v = lib.origin[rk];
          if (v === "LOCAL") (LOCAL_HUBS[rk] || []).forEach(add); else add(v);
        });
      } else GENERAL_BASE.forEach(add);
      var ra = regionOf(assembly);
      (NEAR_HUBS[ra] || []).forEach(add);
      var tags = line.tags || [];
      if (ra === "NA" && (tags.indexOf("aluminium") >= 0 || tags.indexOf("steel_al") >= 0)) add("CA");
      return out;
    }

    /* ---------------------------------------------------------------- measures */
    function yearRate(map, year) {
      var keys = Object.keys(map).map(Number).sort(function (a, b) { return a - b; });
      var pick = keys[0];
      keys.forEach(function (k) { if (k <= year) pick = k; });
      return map[String(pick)];
    }

    function measureApplies(m, ctx) {
      if (m.dest !== ctx.destTerr && m.dest !== "*") return false;
      if (ctx.kind === "part" && m.scope === "vehicle") return false;
      if (ctx.kind === "vehicle" && m.scope === "part") return false;
      if (!dateOk(m, ctx.evalDate)) return false;
      if (m.status === "pending" || m.status === "terminated") return false;
      if (ctx.disabled && ctx.disabled.indexOf(m.id) >= 0) return false;
      if (!inList(m.origins, ctx.origin)) return false;
      if (m.origins_except && inList(m.origins_except, ctx.origin)) return false;
      if (m.option && ctx.options[m.option] === false) return false;
      var mt = m.match || {};
      if (ctx.kind === "part") {
        var row = ctx.row;
        if (mt.hs_flag && (!row || mt.hs_flag.values.indexOf(row[mt.hs_flag.col]) < 0)) return false;
        if (mt.hs_prefix && !mt.hs_prefix.some(function (p) { return ctx.hs.indexOf(p) === 0; })) return false;
        if (mt.part_flag && !(ctx.flags && ctx.flags[mt.part_flag])) return false;
        if (mt.systems && mt.systems.indexOf(ctx.system) < 0) return false;
        if (mt.vehicle_types || mt.vehicle_classes) { /* vehicle-only conditions ignored for parts */ }
      } else {
        if (mt.vehicle_types && mt.vehicle_types.indexOf(ctx.vtype) < 0) return false;
        if (mt.vehicle_classes && mt.vehicle_classes.indexOf(ctx.vclass) < 0) return false;
        if (mt.hs_flag || mt.hs_prefix || mt.part_flag || mt.systems) return false;
      }
      return true;
    }

    /* The Chapter 99 heading of the US tariff schedule a duty is declared under (measures.json: headings), or "". */
    function headingOf(m, ctx, quotaOut) {
      var h = m.headings, v;
      if (!h) return "";
      if (m.metal_rates) v = ctx.row && h[ctx.row.us_232_metal];
      else if (m.vehicle_rate && ctx.kind === "vehicle") v = h[ctx.vclass];
      else if (m.list_col) v = ctx.row && h[ctx.row[m.list_col]];
      else v = quotaOut ? h["*"] : h[ctx.origin] || h[territoryOf(ctx.origin)] || h["*"];
      if (Array.isArray(v)) {
        var d = ctx.row.code.replace(/\D/g, "");
        v = (v.filter(function (e) { return !e.codes || e.codes.some(function (c) { return d.indexOf(c.replace(/\D/g, "")) === 0; }); })[0] || {}).heading;
      }
      return v || "";
    }

    /* Resolve one measure into a layer (or null when it contributes nothing). */
    function measureLayer(m, ctx, baseRate) {
      var ov = overrideFor(m.by_origin, ctx.origin) || {};
      if (ov.mode === "none") return null;
      var mode = ov.mode || m.mode || "add";
      var rate, note = ov.note || m.note || "", conf = ov.conf || m.conf, srcs = uniq((ov.sources || []).concat(m.sources || []));
      if (m.metal_rates) {
        rate = ctx.row ? m.metal_rates[ctx.row.us_232_metal] : undefined;
        if (rate && typeof rate === "object") { mode = rate.mode || mode; rate = rate.rate; }
      }
      else if (ctx.kind === "vehicle" && m.vehicle_rate !== undefined) rate = typeof m.vehicle_rate === "object" ? m.vehicle_rate[ctx.vclass] : m.vehicle_rate;
      else if (m.rate_col) rate = ctx.row ? ctx.row[m.rate_col] : 0;
      else if (m.year_rates) rate = yearRate(m.year_rates, ctx.year);
      else if (m.oem_rates) { rate = m.oem_rates[ctx.oemCvd]; if (rate === undefined) rate = m.oem_rates.ALL; note = "OEM rate (" + ctx.oemCvd + "). " + note; }
      else rate = ov.rate !== undefined ? ov.rate : m.rate;
      if (m.by_vehicle_type && ctx.kind === "vehicle" && m.by_vehicle_type[ctx.vtype] !== undefined) rate = m.by_vehicle_type[ctx.vtype];
      if (m.list_col && ctx.row && ctx.kind === "part") { // which official list this line is on
        var ls = ctx.row[m.list_col];
        if (m.list_labels && m.list_labels[ls]) note = m.list_labels[ls] + ". " + note;
        if (m.list_conf && m.list_conf[ls]) conf = m.list_conf[ls];
      }
      var additional = 0, quotaState = null;
      if (mode === "quota") {
        var inQuota = !!ctx.options[ov.option];
        additional = inQuota ? ov.in_rate : ov.out_rate;
        quotaState = inQuota ? "in quota" : "out of quota";
        note = (ov.quota ? ov.quota + " – " : "") + quotaState + ". " + note;
        rate = additional;
      } else if (mode === "cap_inclusive") {
        additional = Math.max(0, rate - baseRate);
        note = "Capped at " + rate + "% including the " + r2(baseRate) + "% base rate. " + note;
      } else {
        additional = rate;
      }
      if (rate === undefined || rate === null) {
        return { id: m.id, label: m.label, category: m.category, rate: null, additional: 0, amount: 0, mode: mode, conf: conf,
          status: m.status, sources: srcs, note: "Not quantified in this snapshot (company-specific). " + note, stacking: m.stacking, unquantified: true, excludes: m.excludes || [], exempt_if: m.exempt_if || [], m: m };
      }
      if (rate === 0 && additional === 0 && mode !== "quota" && !m.oem_rates) return null;
      return { id: m.id, label: m.label, category: m.category, rate: rate, additional: additional, mode: mode, conf: conf,
        status: m.status, sources: srcs, note: note.trim(), stacking: m.stacking || "", excludes: m.excludes || [], exempt_if: m.exempt_if || [],
        base: m.base || "full", base_if_qualifying: m.base_if_qualifying || null, min_amount_usd: m.min_amount_usd || null, heading: headingOf(m, ctx, quotaState === "out of quota"), m: m };
    }

    /* Layers for a good. An elective measure (one the importer can choose) is used only when the total gets lower. */
    function stackLayers(ctx, baseRate, prefId, extra) {
      var all = measures.concat(extra || []);
      var plain = stackOnce(all.filter(function (m) { return !m.elective; }), ctx, baseRate, prefId);
      var elect = all.filter(function (m) { return m.elective && measureApplies(m, ctx); })[0];
      if (!elect) return plain;
      var alt = stackOnce(all.filter(function (m) { return !m.elective || m === elect; }), ctx, baseRate, prefId);
      var add = function (st) { return sum(st.applied, function (L) { return L.additional; }); };
      if (add(alt) >= add(plain) - 1e-9) return plain;
      alt.elected = { id: elect.id, label: elect.label, note: elect.note || "", withoutRate: r2(baseRate + add(plain)), sources: elect.sources || [] };
      return alt;
    }

    /* Collect, exempt and exclude layers. prefId = agreement id when preference is applied. */
    function stackOnce(list, ctx, baseRate, prefId) {
      var cands = [];
      list.forEach(function (m) {
        if (!measureApplies(m, ctx)) return;
        var L = measureLayer(m, ctx, baseRate);
        if (L) cands.push(L);
      });
      cands.sort(function (a, b) { return (CATEGORY_PRIORITY[a.category] || 9) - (CATEGORY_PRIORITY[b.category] || 9); });
      var applied = [], dropped = [], excluded = {};
      cands.forEach(function (L) {
        if (L.exempt_if.length && prefId && L.exempt_if.indexOf(prefId) >= 0) {
          dropped.push(Object.assign({}, L, { reason: "Exempt: " + prefId + "-qualifying" }));
          // The good stays a listed good at 0%, so the measures this one replaces do not come back.
          if (L.m.exempt_keeps_excludes) L.excludes.forEach(function (c) { if (!excluded[c]) excluded[c] = L.label; });
          return;
        }
        if (excluded[L.category]) {
          dropped.push(Object.assign({}, L, { reason: "Not applied: excluded by " + excluded[L.category] })); return;
        }
        var ex = L.m.exempt_flag;
        if (ex && ctx.row && ex.values.indexOf(ctx.row[ex.col]) >= 0) {
          dropped.push(Object.assign({}, L, { reason: ex.reason })); return;
        }
        applied.push(L);
        L.excludes.forEach(function (c) { if (!excluded[c]) excluded[c] = L.label; });
      });
      return { applied: applied, dropped: dropped };
    }

    function pendingNotes(destTerr, evalDate) {
      var jurs = [destTerr];
      if (["US", "CA", "MX"].indexOf(destTerr) >= 0) jurs.push("USMCA");
      return PF.timeline.filter(function (t) {
        return t.date > evalDate && t.jur.split("/").some(function (j) { return jurs.indexOf(j) >= 0; });
      }).slice(0, 4);
    }

    /* ---------------------------------------------------------------- part import */
    /*
     * p: { hs, origin (country), assembly (country), price (contract unit price at incoterm, USD),
     *      qty, incoterm, mode, claimPref (default true), flags, system, options, evalDate, year, shocks }
     * Returns per-unit and per-vehicle (x qty) values.
     */
    function partImport(p) {
      var opts = p.options || defaultOptions();
      var evalDate = p.evalDate || meta.pulled_at;
      var origin = p.origin, assembly = p.assembly;
      var oTerr = territoryOf(origin), dTerr = territoryOf(assembly);
      var row = catalog[p.hs];
      var qty = p.qty || 1;
      var inc = (p.incoterm || "FCA").toUpperCase();
      var mode = effectiveMode(origin, assembly, p.mode || "ocean");
      var f = freightPct(origin, assembly, mode) / 100;
      var ins = LOG.insurance_pct / 100, oc = LOG.origin_charges_pct / 100, dc = LOG.destination_charges_pct / 100;
      var valuation = (territories[dTerr] || {}).valuation || "CIF";
      var domestic = oTerr === dTerr;
      var out = {
        hs: p.hs, desc: row ? row.desc : "Unknown HS line", origin: origin, originTerr: oTerr, dest: dTerr, assembly: assembly,
        incoterm: inc, mode: mode, qty: qty, domestic: domestic, valuation: valuation, freightPct: r2(f * 100),
        transitDays: transitDays(origin, assembly, mode), riskBearer: inc === "DDP" ? "Supplier (DDP)" : "Buyer (" + inc + ")",
        layers: [], dropped: [], fees: [], pref: null, prefNote: "", pending: [], conf: "curated"
      };
      if (domestic) {
        var fob0 = inc === "EXW" ? p.price * (1 + oc) : p.price;
        var fr0 = ["EXW", "FCA", "FOB"].indexOf(inc) >= 0 ? fob0 * f : 0;
        out.unit = { fob: fob0, freight: fr0, insurance: 0, cif: fob0 + fr0, customsValue: 0, duty: 0, fees: 0, destCharges: 0, landed: fob0 + fr0 };
        out.baseRate = 0; out.totalRate = 0; out.base = { id: "DOMESTIC", label: "No customs border (same customs territory)", rate: 0, sources: [] };
        finishPart(out, qty);
        return out;
      }
      // Base rate: MFN or preference
      var mfn = mfnPartRate(row, dTerr);
      var base = { id: "MFN", label: "MFN / general rate (" + ((territories[dTerr] || {}).schedule || dTerr) + ")", rate: mfn.rate, conf: mfn.conf, basis: mfn.basis, sources: (territories[dTerr] || {}).sources || [] };
      var ags = agreementsBetween(oTerr, dTerr, evalDate);
      var prefAg = null;
      if (p.claimPref !== false) {
        ags.forEach(function (a) { if (!prefAg && a.parts_pref === 0) prefAg = a; });
      }
      if (prefAg) {
        base = { id: "PREF", label: "Preferential – " + prefAg.name, rate: 0, conf: prefAg.conf, sources: prefAg.sources, agreement: prefAg.id,
          note: "Assumes the supplier certifies origin under " + prefAg.id + "." };
        out.pref = prefAg.id;
      } else {
        var partial = ags.filter(function (a) { return a.parts_pref === "partial"; });
        if (partial.length) out.prefNote = "Partial preference may exist under " + partial.map(function (a) { return a.id; }).join(", ") + " – MFN shown.";
        if (ags.length && p.claimPref === false) out.prefNote = "Preference available under " + ags.map(function (a) { return a.id; }).join(", ") + " but not claimed.";
        if (dTerr === "MX" && opts.mx_prosec && base.rate > 5) {
          base.rate = 5; base.label = "PROSEC sectoral rate (capped at 5%, simplified)"; base.conf = "estimate";
        }
        if (dTerr === "SA" && opts.sa_sez && base.rate > 0) {
          base.rate = 0; base.label = "Duty suspended in a Saudi special economic zone (option)"; base.conf = "secondary";
          base.sources = ["SRC-SA-SEZ-CUSTOMS"];
          base.note = "Inputs stay under duty suspension in the zone; a car sold into Saudi Arabia pays duty as an import instead.";
        }
        if (dTerr === "CA" && opts.ca_oem_parts && base.rate > 0 && !/^401[123]/.test(p.hs)) {
          base.rate = 0; base.label = "Tariff item 9958.00.00: parts for building cars, duty-free (option)"; base.conf = "official";
          base.note = "For original equipment in car production; the general rate is " + r2(mfn.rate) + "%.";
        }
        if (dTerr === "SA" && opts.sa_industrial_exemption && base.rate > 0) {
          base.rate = 0; base.label = "Saudi industrial customs exemption (MIM-licensed plant, option)"; base.conf = "secondary";
          base.sources = ["SRC-SA-MIM-EXEMPTION"];
          base.note = "Exemption assumed granted for this input; items made by Saudi factories are excluded.";
        }
      }
      var pend = pendingAgreements(oTerr, dTerr);
      if (pend.length) out.prefNote += (out.prefNote ? " " : "") + "Pending: " + pend.map(function (a) { return a.id; }).join(", ") + ".";
      var ctx = { kind: "part", destTerr: dTerr, origin: origin, row: row, hs: p.hs, flags: p.flags || {}, system: p.system,
        options: opts, evalDate: evalDate, year: p.year || 2027, disabled: p.disabled };
      var st = stackLayers(ctx, base.rate, out.pref, p.shocks);
      out.base = base; out.baseRate = base.rate; out.layers = st.applied; out.dropped = st.dropped; out.elected = st.elected || null;
      var addRate = sum(st.applied, function (L) { return L.additional; });
      var totalRate = base.rate + addRate;
      // Fees (rates in %)
      var feeRate = 0;
      (PF.fees[dTerr] || []).forEach(function (fee) {
        if (fee.waived_if_pref && out.pref && (dTerr !== "US" || US_FTA_IDS.indexOf(out.pref) >= 0)) return;
        if (fee.mode && fee.mode !== mode) return;
        var rate = fee.rate;
        if (fee.per === "entry" && opts.avg_entry_value_usd) {
          var lo = fee.min_usd / opts.avg_entry_value_usd * 100, hi = fee.max_usd / opts.avg_entry_value_usd * 100;
          rate = clamp(rate, lo, hi);
        }
        feeRate += rate;
        out.fees.push({ id: fee.id, label: fee.label, rate: r2(rate * 1000) / 1000, sources: fee.sources, note: fee.note });
      });
      // Valuation & incoterm normalisation
      var v = valuation === "FOB" ? 1 : (1 + f) * (1 + ins);
      var rt = totalRate / 100, fr = feeRate / 100, P = p.price, fob;
      switch (inc) {
        case "EXW": fob = P * (1 + oc); break;
        case "CPT": case "CFR": fob = P / (1 + f); break;
        case "CIP": case "CIF": fob = P / ((1 + f) * (1 + ins)); break;
        case "DAP": fob = P / ((1 + f) * (1 + ins) + dc); break;
        case "DDP": fob = P / ((1 + f) * (1 + ins) + dc + (rt + fr) * v); break;
        default: fob = P;
      }
      var freight = fob * f, insurance = (fob + freight) * ins, cif = fob + freight + insurance;
      var cv = valuation === "FOB" ? fob : cif;
      var duty = cv * rt, fees = cv * fr, destCharges = fob * dc;
      out.unit = { fob: fob, freight: freight, insurance: insurance, cif: cif, customsValue: cv, duty: duty, fees: fees, destCharges: destCharges, landed: cif + duty + fees + destCharges };
      out.totalRate = totalRate;
      out.feeRate = feeRate;
      out.layers.forEach(function (L) { L.amountUnit = cv * L.additional / 100; });
      out.base.amountUnit = cv * base.rate / 100;
      out.pending = pendingNotes(dTerr, evalDate);
      var confs = [base.conf].concat(st.applied.map(function (L) { return L.conf; }));
      out.conf = confs.indexOf("estimate") >= 0 ? "estimate" : confs.indexOf("curated") >= 0 ? "curated" : confs.indexOf("secondary") >= 0 ? "secondary" : "official";
      out.flagsInLayers = st.applied.filter(function (L) { return L.status === "litigation" || L.status === "verify" || L.unquantified; }).map(function (L) { return L.id; });
      finishPart(out, qty);
      return out;
    }
    function finishPart(out, qty) {
      var u = out.unit;
      out.perVehicle = { fob: u.fob * qty, freight: u.freight * qty, insurance: u.insurance * qty, cif: u.cif * qty, customsValue: u.customsValue * qty,
        duty: u.duty * qty, fees: u.fees * qty, destCharges: u.destCharges * qty, landed: u.landed * qty };
      out.perVehicle.tariff = out.perVehicle.duty + out.perVehicle.fees;
      out.perVehicle.material = out.perVehicle.landed - out.perVehicle.tariff;
      (out.layers || []).forEach(function (L) { L.amount = (L.amountUnit || 0) * qty; });
      if (out.base) out.base.amount = (out.base.amountUnit || 0) * qty;
      out.effRate = out.perVehicle.fob > 0 ? out.perVehicle.tariff / out.perVehicle.fob * 100 : 0;
      out.status = out.domestic ? "local" : out.effRate < 3 ? "good" : out.effRate < 10 ? "warning" : "critical";
    }

    /* ---------------------------------------------------------------- rules of origin */
    function lineOriginating(line, ag) {
      var cum = ag.cumulation && ag.cumulation.length ? ag.cumulation : ag.parties;
      return cum.indexOf(line.originTerr) >= 0;
    }
    function evaluateROO(ag, ctx) {
      var R = ag.vehicle_roo || {};
      var year = String(ctx.year);
      var rule = Object.assign({}, R, (R.by_year && R.by_year[year]) || {});
      var lines = ctx.lines; // [{value, originTerr, origin, system, tags}]
      var total = sum(lines, function (l) { return l.value; });
      var vnm = sum(lines, function (l) { return lineOriginating(l, ag) ? 0 : l.value; });
      var nc = total + ctx.conversion;
      var asmTerr = ctx.assemblyTerr;
      var asmOriginating = (ag.cumulation || ag.parties).indexOf(asmTerr) >= 0;
      var res = { agreement: ag.id, name: ag.name, type: rule.type, met: false, metrics: [], gaps: [], notes: ag.note || "", conf: ag.conf, sources: ag.sources };
      if (!asmOriginating) { res.gaps.push("Assembly territory is not a party to " + ag.id + "."); return res; }
      function metric(label, value, threshold, dir, unit) {
        var ok = dir === "max" ? value <= threshold + 1e-9 : value >= threshold - 1e-9;
        res.metrics.push({ label: label, value: r2(value), threshold: threshold, dir: dir, ok: ok, unit: unit || "%" });
        return ok;
      }
      if (rule.type === "CU") { res.met = true; res.metrics.push({ label: "Free circulation (customs union)", value: 1, threshold: 1, ok: true, unit: "" }); return res; }
      if (rule.type === "NONPREF") {
        var on = rule.option ? !!ctx.options[rule.option] : true;
        res.met = on;
        res.metrics.push({ label: "Non-preferential origin (assembly confers origin)", value: on ? 1 : 0, threshold: 1, ok: on, unit: "" });
        if (!on) res.gaps.push("Option '" + (PF.options[rule.option] || {}).label + "' is off.");
        return res;
      }
      if (rule.type === "MAXNOM") {
        var exw = ctx.exw, share = vnm / exw * 100;
        var ok1 = metric("Non-originating materials (MaxNOM)", share, rule.maxnom, "max");
        if (!ok1) res.gaps.push("Move parts worth " + short(share - rule.maxnom) + "% of the car's price to originating suppliers.");
        var ok2 = true;
        if (rule.battery_maxnom !== undefined && (ctx.vtype === "BEV" || ctx.vtype === "PHEV" || !rule.ev_only)) {
          var bl = lines.filter(function (l) { return l.system === "battery"; });
          var bt = sum(bl, function (l) { return l.value; });
          var bn = sum(bl, function (l) { return lineOriginating(l, ag) ? 0 : l.value; });
          var bshare = bt > 0 ? bn / bt * 100 : 0;
          ok2 = metric("Battery non-originating content", bshare, rule.battery_maxnom, "max");
          if (!ok2) res.gaps.push("Battery: move " + short(bshare - rule.battery_maxnom) + "% of its value to originating suppliers (the cells usually decide it).");
        }
        res.met = ok1 && ok2;
        return res;
      }
      if (rule.type === "RVC") {
        var okAny = false, msgs = [];
        if (rule.rvc_nc !== undefined) {
          var rvcnc = (nc - vnm) / nc * 100;
          var a = metric("RVC – net cost", rvcnc, rule.rvc_nc, "min");
          okAny = okAny || a;
          if (!a) msgs.push("the net-cost method needs " + short(rule.rvc_nc - rvcnc) + "% more originating content");
        }
        if (rule.rvc_bd !== undefined) {
          var tv = ctx.exw, rvcbd = (tv - vnm) / tv * 100;
          var b = metric("RVC – build-down (transaction value)", rvcbd, rule.rvc_bd, "min");
          okAny = okAny || b;
          if (!b) msgs.push("the build-down method needs " + short(rule.rvc_bd - rvcbd) + "% more originating content");
        }
        res.met = okAny;
        if (!okAny) res.gaps.push("Either method passes: " + msgs.join("; ") + ".");
        return res;
      }
      if (rule.type === "USMCA") {
        var rvc = (nc - vnm) / nc * 100;
        var okR = metric("RVC – net cost (vehicle)", rvc, rule.rvc_nc, "min");
        if (!okR) res.gaps.push("Vehicle content: " + short(rule.rvc_nc - rvc) + "% more of the net cost from North America.");
        var core = lines.filter(function (l) { return l.tags.indexOf("core") >= 0; });
        var coreT = sum(core, function (l) { return l.value; });
        var coreN = sum(core, function (l) { return lineOriginating(l, ag) ? 0 : l.value; });
        var coreR = coreT > 0 ? (coreT - coreN) / coreT * 100 : 100;
        var okC = metric("Core parts RVC (battery, body, chassis, axles, steering)", coreR, rule.core_rvc, "min");
        if (!okC) res.gaps.push("Core parts: " + short(rule.core_rvc - coreR) + "% more of their value from North America (battery cells are the largest item).");
        var hw = sum(lines, function (l) { return countries[l.origin] && countries[l.origin].high_wage ? l.value : 0; });
        var asmHW = countries[ctx.assembly] && countries[ctx.assembly].high_wage;
        if (asmHW) hw += ctx.conversion;
        var techMax = rule.tech_credit_max || 10, tech = Math.min(ctx.options.lvc_tech_credit || 0, techMax);
        var asmCredit = asmHW ? (rule.assembly_credit || 5) : 0;
        var lvc = Math.min(hw / nc * 100, 100) + tech + asmCredit;
        var lvcT = (rule.lvc || {})[ctx.vclass] || 40;
        var okL = metric("Labour value content (high-wage ≥ US$16/h, incl. credits)", lvc, lvcT, "min");
        if (!okL) res.gaps.push("Labour value: " + short(lvcT - lvc) + "% more of the net cost from high-wage plants (US or Canada)" + (tech < techMax ? ", or a technology credit " + short(lvcT - lvc) + " points higher (now " + tech + ", up to " + techMax + ": Vehicle & assumptions)" : "") + ".");
        var sa = lines.filter(function (l) { return l.tags.indexOf("steel_al") >= 0; });
        var saT = sum(sa, function (l) { return l.value; });
        var saNA = sum(sa, function (l) { return lineOriginating(l, ag) ? l.value : 0; });
        var saR = saT > 0 ? saNA / saT * 100 : 100;
        var okS = metric("Steel & aluminium purchased in North America", saR, rule.steel_al, "min");
        if (!okS) res.gaps.push("Steel and aluminium: " + short(rule.steel_al - saR) + "% more of it bought in North America.");
        res.met = okR && okC && okL && okS;
        res.notes = "Simplified USMCA test: a part counts as originating when its country of origin is in North America; core parts tested as a pooled group (super-core averaging not modelled). " + (ag.note || "");
        return res;
      }
      res.gaps.push("No vehicle rule modelled for " + ag.id + ".");
      return res;
    }

    // The gap to a threshold, rounded up so that closing it is enough.
    function short(x) { return Math.ceil(x * 10 - 1e-6) / 10; }

    /* Why a finished car gets no preference where an agreement exists: the agreement and test closest to passing. */
    function originMiss(vi) {
      if (vi.domestic || vi.pref) return null;
      var best = null;
      (vi.roo || []).forEach(function (r) {
        var failed = r.met ? [] : r.metrics.filter(function (m) { return !m.ok && m.unit === "%"; });
        failed.forEach(function (m) {
          var gap = Math.abs(m.value - m.threshold);
          if (!best || failed.length < best.failed || failed.length === best.failed && gap < best.gap) best = { agreement: r.agreement, label: m.label.split(" (")[0], value: m.value, threshold: m.threshold, dir: m.dir, failed: failed.length, gap: gap };
        });
      });
      return best;
    }

    /* ---------------------------------------------------------------- vehicle import */
    function vehicleImport(v) {
      var opts = v.options || defaultOptions();
      var evalDate = v.evalDate || meta.pulled_at;
      var assembly = v.assembly, aTerr = territoryOf(assembly), mTerr = v.market;
      var prog = v.vehicle;
      var value = v.value;
      var sez = aTerr === "SA" && !!opts.sa_sez;   // made in a Saudi special economic zone: foreign goods for Saudi and GCC customs
      var out = { market: mTerr, marketName: (territories[mTerr] || {}).name || mTerr, assembly: assembly, domestic: aTerr === mTerr && !sez,
        layers: [], dropped: [], fees: [], roo: [], pref: null, pending: [], blocked: false, zone: sez };
      if (out.domestic) {
        out.base = { id: "DOMESTIC", label: "Domestic sale (no import)", rate: 0, amount: 0, sources: [] };
        out.customsValue = 0; out.duty = 0; out.fees = []; out.feeTotal = 0; out.freight = 0; out.insurance = 0; out.destCharges = 0;
        out.totalRate = 0; out.tariff = 0; out.logistics = 0; out.status = "local";
        return out;
      }
      var intercont = regionOf(assembly) !== regionOf(mTerr === "EU" ? "DE" : mTerr);
      var fpct = (intercont ? vrates.vehicle_logistics.intercontinental_pct : vrates.vehicle_logistics.regional_pct) / 100;
      var ipct = vrates.vehicle_logistics.insurance_pct / 100;
      var freight = value * fpct, insurance = (value + freight) * ipct, cif = value + freight + insurance;
      var valuation = (territories[mTerr] || {}).valuation || "CIF";
      var cv = valuation === "FOB" ? value : cif;
      var mfn = vehicleMfn(mTerr, prog.vclass, cif);
      var base = { id: "MFN", label: "MFN / general rate – vehicle" + (mfn.hts ? " (" + mfn.hts + ")" : ""), rate: mfn.rate, conf: mfn.conf, sources: mfn.sources, note: mfn.note };
      if (sez && mTerr === "SA") {
        base.label = "Leaves the special economic zone for the Saudi market: duty as an import"; base.conf = "secondary";
        base.sources = ["SRC-SA-SEZ-CUSTOMS", "SRC-SA-GCC-ORIGIN"];
      }
      var ags = agreementsBetween(aTerr, mTerr, evalDate).filter(function (a) {
        if (sez && a.id === "GCC-CU") return false;   // goods made in a free zone are not GCC national products
        return !(a.excluded_classes && a.excluded_classes.indexOf(prog.vclass) >= 0);
      });
      ags.forEach(function (a) {
        var res = evaluateROO(a, v.rooCtx);
        out.roo.push(res);
        if (res.met && !out.pref) out.pref = a.id;
      });
      if (out.pref) {
        var ag = agreements.filter(function (a) { return a.id === out.pref; })[0];
        base = { id: "PREF", label: "Preferential – " + ag.name, rate: 0, conf: ag.conf, sources: ag.sources, agreement: ag.id, note: "Vehicle meets the " + ag.id + " rule of origin (simplified test)." };
      }
      out.pendingAgreements = pendingAgreements(aTerr, mTerr).map(function (a) { return { id: a.id, name: a.name, note: a.note }; });
      var ctx = { kind: "vehicle", destTerr: mTerr, origin: assembly, vtype: prog.vtype, vclass: prog.vclass, oemCvd: v.oemCvd,
        options: opts, evalDate: evalDate, year: v.year || 2027, disabled: v.disabled };
      var st = stackLayers(ctx, base.rate, out.pref, v.shocks);
      out.base = base; out.layers = st.applied; out.dropped = st.dropped;
      var duty = cv * base.rate / 100;
      base.amount = duty;
      st.applied.forEach(function (L) {
        var b = L.base;
        if (L.base_if_qualifying && out.pref && L.base_if_qualifying[out.pref]) b = L.base_if_qualifying[out.pref];
        var share = 1;
        if (b === "non_us_content") share = 1 - v.content.us;
        else if (b === "non_camx_content") share = 1 - v.content.camx;
        share = clamp(share, 0, 1);
        var amt = cv * share * L.additional / 100;
        if (L.min_amount_usd && L.additional > 0) {
          if (amt < L.min_amount_usd) { amt = L.min_amount_usd; L.note = "Per-vehicle floor US$" + L.min_amount_usd.toLocaleString("en-US") + " applies. " + L.note; }
        }
        L.baseShare = share;
        L.baseLabel = b === "non_us_content" ? "non-US content (" + Math.round(share * 100) + "% of value)" : b === "non_camx_content" ? "non-Canadian/Mexican content (" + Math.round(share * 100) + "%)" : "full value";
        L.amount = amt;
        duty += amt;
      });
      var feeTotal = 0;
      (PF.fees[mTerr] || []).forEach(function (fee) {
        if (fee.waived_if_pref && out.pref && (mTerr !== "US" || US_FTA_IDS.indexOf(out.pref) >= 0)) return;
        if (fee.mode && fee.mode !== (intercont ? "ocean" : "land")) return;
        var rate = fee.rate;
        if (fee.per === "entry" && opts.avg_entry_value_usd) rate = clamp(rate, fee.min_usd / opts.avg_entry_value_usd * 100, fee.max_usd / opts.avg_entry_value_usd * 100);
        var amt = cv * rate / 100;
        feeTotal += amt;
        out.fees.push({ id: fee.id, label: fee.label, rate: r2(rate * 1000) / 1000, amount: amt, sources: fee.sources, note: fee.note });
      });
      out.customsValue = cv; out.valuation = valuation; out.freight = freight; out.insurance = insurance;
      out.destCharges = value * LOG.destination_charges_pct / 100;
      out.logistics = freight + insurance + out.destCharges;
      out.duty = duty; out.feeTotal = feeTotal; out.tariff = duty + feeTotal;
      out.totalRate = cv > 0 ? duty / cv * 100 : 0;
      out.pending = pendingNotes(mTerr, evalDate);
      out.status = out.totalRate < 3 ? "good" : out.totalRate < 15 ? "warning" : "critical";
      return out;
    }

    /* ---------------------------------------------------------------- duty refund on exported vehicles */
    // Which parts duty a plant gets back when the finished vehicle leaves its customs territory.
    //  US: manufacturing drawback (19 U.S.C. 1313(a),(b)), 99% of MFN, China/Brazil Section 301 and, from 1 Nov 2025,
    //      Section 232 auto-parts duty, also on parts certified for vehicle production. Not 232 metals (narrow exception),
    //      AD/CVD, forced-labor 301 and Canada Section 338 (unconfirmed), hypothetical layers. Exports to Canada or Mexico that use USMCA: lesser-of rule, modelled as no refund.
    //  SA: none. GCC refunds only goods re-exported in the condition imported; the SEZ option suspends duty at import.
    //  Other plants: the generic option (inward processing, IMMEX, drawback) refunds 99% of the base duty.
    var USMCA_TERRS = ["US", "CA", "MX"];
    function refundRule(aTerr, vi, opts) {
      var mTerr = vi.market;
      if (vi.domestic) return { kind: "none", label: "Sold where it is built: no export, no refund", base: 0, cats: {} };
      if (USMCA_TERRS.indexOf(aTerr) >= 0 && USMCA_TERRS.indexOf(mTerr) >= 0 && vi.pref === "USMCA")
        return { kind: "none", label: "USMCA export: drawback limited to the lower of the two duties (not counted)", base: 0, cats: {}, sources: ["SRC-US-DRAWBACK"] };
      if (aTerr === "US") {
        if (!opts.us_drawback) return { kind: "none", label: "US drawback not claimed (option off)", base: 0, cats: {} };
        return { kind: "us_drawback", label: "US manufacturing drawback: 99% of MFN, Section 301 and Section 232 parts duty", base: 0.99,
          cats: { s301_cn: 0.99, s301_br: 0.99, s232_auto: 0.99, s232_auto_cert: 0.99 }, sources: ["SRC-US-DRAWBACK", "SRC-PROC-10984-DRAWBACK"] };
      }
      if (aTerr === "SA") {
        return { kind: "none", label: opts.sa_sez ? "Special economic zone: parts duty was suspended, nothing to refund"
          : "Saudi Arabia: no refund for parts built into an exported car (GCC refunds only goods re-exported unchanged)", base: 0, cats: {},
          sources: opts.sa_sez ? ["SRC-SA-SEZ-CUSTOMS"] : ["SRC-GCC-CCL-DRAWBACK"] };
      }
      if (opts.drawback) return { kind: "generic", label: "Export duty relief assumed (option): 99% of the base duty", base: 0.99, cats: {} };
      return { kind: "none", label: "No export duty relief assumed for this plant (option off)", base: 0, cats: {} };
    }
    function lineRefund(imp, rule) {
      if (!rule || imp.domestic) return 0;
      var amt = (imp.base && imp.base.amount ? imp.base.amount : 0) * (rule.base || 0);
      (imp.layers || []).forEach(function (L) { amt += (L.amount || 0) * ((rule.cats || {})[L.category] || 0); });
      return amt;
    }

    /* ---------------------------------------------------------------- program defaults */
    function regionKey(assembly) {
      var r = regionOf(assembly);
      return ["NA", "EU", "EA", "SEA", "SA", "AF", "ME"].indexOf(r) >= 0 ? r : "EA";
    }
    function libLineCost(lib, veh) {
      var c = lib.unit_cost_usd;
      if (lib.id === "BAT-CELL") return Math.round(veh.kwh * (veh.chemistry === "LFP" ? 65 : 92));
      if (lib.scale === "kwh") {
        c = c * veh.kwh / 75;
        if (veh.chemistry === "LFP" && lib.id === "UP-CAM") c = c * 0.55;
      }
      return Math.round(c);
    }
    function lineFromLibrary(lib, assembly, veh, idx) {
      return { id: lib.id + (idx ? "-" + idx : ""), lib: lib.id, name: lib.name, system: lib.system, subsystem: lib.subsystem,
        hs: lib.hs_code, qty: lib.qty, unit_cost: libLineCost(lib, veh), origin: lib.origin[regionKey(assembly)] || "LOCAL",
        incoterm: lib.incoterm, mode: lib.mode, claimPref: true, flags: {}, tags: lib.tags.slice(), notes: lib.notes };
    }
    function presetBOM(preset, assembly, veh) {
      var ids;
      if (preset === "phase1") ids = library.filter(function (p) { return p.preset && (p.system === "battery" || p.system === "powertrain"); });
      else if (preset === "battery") ids = library.filter(function (p) { return p.preset && p.system === "battery"; });
      else if (preset === "cellplant") ids = library.filter(function (p) { return p.system === "upstream" && p.id !== "UP-LFP"; });
      else ids = library.filter(function (p) { return p.preset; });
      return ids.map(function (lib) { return lineFromLibrary(lib, assembly, veh); });
    }
    function defaultState() {
      var veh = { vtype: "BEV", vclass: "passenger", kwh: 75, chemistry: "NMC", msrp: 52000, export_factor: 0.85, oem: "OTHER", model_year: 2027 };
      var program = { name: "BEV crossover – 75 kWh", assembly: "US", markets: [{ code: "US", units: 110000 }, { code: "CA", units: 14000 }, { code: "MX", units: 6000 }],
        vehicle: veh, conversion_cost: null, unmodeled_usd: 3500, unmodeled_origin: "LOCAL", sop_year: 2027, eval_date: meta.pulled_at, options: defaultOptions() };
      return { version: 1, snapshot_id: meta.snapshot_id, program: program, bom: presetBOM("full", "US", veh), scenarios: [], shocks: [] };
    }
    function remapOrigins(bom, assembly) {
      return bom.map(function (l) {
        var lib = libById[l.lib];
        if (!lib) return l;
        var o = lib.origin[regionKey(assembly)] || "LOCAL";
        return Object.assign({}, l, { origin: o, mode: defaultMode(o, assembly, lib.mode) });
      });
    }

    /* ---------------------------------------------------------------- scenario application */
    function applyScenario(state, sc) {
      var st = clone(state);
      if (!sc) return st;
      if (sc.assembly) {
        st.program.assembly = sc.assembly;
        if (sc.remap) st.bom = remapOrigins(st.bom, sc.assembly);
      }
      if (sc.markets) st.program.markets = sc.markets;
      if (sc.vehicle) Object.assign(st.program.vehicle, sc.vehicle);
      if (sc.options) Object.assign(st.program.options, sc.options);
      if (sc.conversion_cost !== undefined && sc.conversion_cost !== null && sc.conversion_cost !== "") st.program.conversion_cost = sc.conversion_cost;
      // Line replacement (e.g. buy a complete unit instead of its components): remove ids, then add lines.
      [].concat(sc.replace || []).forEach(function (rp) {
        var drop = rp.remove || [];
        st.bom = st.bom.filter(function (l) { return drop.indexOf(l.id) < 0; }).concat(clone(rp.add || []));
      });
      st.bom = st.bom.map(function (l) {
        var n = Object.assign({}, l);
        if (sc.systemOrigin && sc.systemOrigin[l.system]) n.origin = sc.systemOrigin[l.system];
        if (sc.lineOrigin && sc.lineOrigin[l.id]) n.origin = sc.lineOrigin[l.id];
        if (n.origin !== l.origin) n.mode = defaultMode(n.origin, st.program.assembly, l.mode);
        if (sc.priceDelta && sc.priceDelta[l.id]) n.unit_cost = l.unit_cost * (1 + sc.priceDelta[l.id] / 100);
        if (sc.systemPriceDelta && sc.systemPriceDelta[l.system]) n.unit_cost = n.unit_cost * (1 + sc.systemPriceDelta[l.system] / 100);
        if (sc.incoterm) n.incoterm = sc.incoterm;
        if (sc.lineIncoterm && sc.lineIncoterm[l.id]) n.incoterm = sc.lineIncoterm[l.id];
        return n;
      });
      st.shocks = (state.shocks || []).concat(sc.shocks || []);
      st.disabled = (state.disabled || []).concat(sc.disabled || []);
      return st;
    }

    function shockMeasures(shocks) {
      return (shocks || []).filter(function (s) { return s && s.enabled !== false && s.rate !== undefined && s.rate !== ""; }).map(function (s, i) {
        var match = {};
        if (s.hs_prefix && s.hs_prefix.length) match.hs_prefix = s.hs_prefix;
        if (s.systems && s.systems.length) match.systems = s.systems;
        return { id: "SHOCK-" + (s.id || i + 1), dest: s.dest || "*", scope: s.scope || "part", category: "hypothetical", label: "What-if: " + (s.label || "tariff shock"),
          match: match, origins: s.origins && s.origins.length ? s.origins : ["*"], rate: Number(s.rate), status: "in_force", conf: "estimate",
          sources: [], stacking: "User-defined hypothetical layer (adds to everything).", note: "Hypothetical – not in force." };
      });
    }

    /* ---------------------------------------------------------------- program run */
    function runProgram(state, scenario) {
      var st = applyScenario(state, scenario);
      var P = st.program, veh = P.vehicle, opts = Object.assign(defaultOptions(), P.options || {});
      var A = P.assembly, aTerr = territoryOf(A);
      var year = Number(P.sop_year) || 2027;
      var evalDate = P.eval_date || meta.pulled_at;
      var shocks = shockMeasures(st.shocks);
      var oem = OEMS.filter(function (o) { return o.code === veh.oem; })[0] || OEMS[0];
      var lines = st.bom.filter(function (l) { return l && Number(l.qty) > 0; }).map(function (l) {
        var origin = resolveOrigin(l.origin, A);
        var imp = partImport({ hs: l.hs, origin: origin, assembly: A, price: Number(l.unit_cost) || 0, qty: Number(l.qty) || 1, incoterm: l.incoterm,
          mode: l.mode, claimPref: l.claimPref !== false, flags: l.flags || {}, system: l.system, options: opts, evalDate: evalDate, year: year, shocks: shocks, disabled: st.disabled });
        return { line: l, origin: origin, originTerr: territoryOf(origin), imp: imp };
      });
      var unmodeledOrigin = resolveOrigin(P.unmodeled_origin, A);
      var conversion = P.conversion_cost !== null && P.conversion_cost !== undefined && P.conversion_cost !== "" ? Number(P.conversion_cost) : (countries[A] || {}).conversion_cost_usd || 3000;
      var material = sum(lines, function (x) { return x.imp.perVehicle.material; }) + (Number(P.unmodeled_usd) || 0);
      var partsTariff = sum(lines, function (x) { return x.imp.perVehicle.tariff; });
      var partsDuty = sum(lines, function (x) { return x.imp.perVehicle.duty; });
      var partsFees = sum(lines, function (x) { return x.imp.perVehicle.fees; });
      var s232parts = sum(lines, function (x) { return sum(x.imp.layers, function (L) { return L.category === "s232_auto" ? L.amount : 0; }); });
      var offset = 0;
      if (aTerr === "US" && opts.us_offset && evalDate <= "2030-04-30") offset = Math.min(s232parts, 0.0375 * veh.msrp);
      // 45X embedded value
      var x45 = PF.incentives.filter(function (i) { return i.id === "US-45X"; })[0];
      var credit45x = 0, credit45xNote = "";
      if (x45) {
        var phase = yearRate(x45.phase, year);
        var cellUS = lines.some(function (x) { return x.line.tags && x.line.tags.indexOf("cell") >= 0 && x.origin === "US"; });
        var modUS = lines.some(function (x) { return x.line.lib === "BAT-MOD" && x.origin === "US"; });
        if (cellUS) credit45x += x45.cells_usd_per_kwh * veh.kwh * phase;
        if (modUS && cellUS) credit45x += x45.modules_usd_per_kwh * veh.kwh * phase;
        if (credit45x) credit45xNote = "45X at " + Math.round(phase * 100) + "% for " + year + "; PFE/MACR threshold " + yearRate(x45.macr_threshold, year) + "%.";
      }
      var net45x = opts.net_45x ? credit45x : 0;
      // ROO context
      var rooLines = lines.map(function (x) {
        // A line flagged non_originating (e.g. a unit assembled in an FTA country that fails the content test) never counts as originating content.
        var nonOrig = x.line.flags && x.line.flags.non_originating;
        return { value: x.imp.perVehicle.material, origin: x.origin, originTerr: nonOrig ? "NON-ORIGINATING" : x.originTerr, system: x.line.system, tags: x.line.tags || [], name: x.line.name };
      });
      if (Number(P.unmodeled_usd) > 0) rooLines.push({ value: Number(P.unmodeled_usd), origin: unmodeledOrigin, originTerr: territoryOf(unmodeledOrigin), system: "other", tags: [], name: "Unmodeled content" });
      var exw = veh.msrp * veh.export_factor;
      var rooCtx = { lines: rooLines, conversion: conversion, exw: exw, year: year, vtype: veh.vtype, vclass: veh.vclass, options: opts, assembly: A, assemblyTerr: aTerr };
      var totalMat = sum(rooLines, function (l) { return l.value; });
      var usContent = sum(rooLines, function (l) { return l.origin === "US" ? l.value : 0; }) + (A === "US" ? conversion : 0);
      var camxContent = sum(rooLines, function (l) { return l.origin === "CA" || l.origin === "MX" ? l.value : 0; }) + (A === "CA" || A === "MX" ? conversion : 0);
      var content = { us: clamp(usContent / exw, 0, 1), camx: clamp(camxContent / exw, 0, 1) };
      var markets = (P.markets && P.markets.length ? P.markets : [{ code: aTerr, units: 1 }]).filter(function (m) { return m && m.code; });
      var mres = markets.map(function (m) {
        var vi = vehicleImport({ market: m.code, assembly: A, vehicle: veh, value: exw, rooCtx: rooCtx, content: content, oemCvd: oem.cvd,
          options: opts, evalDate: evalDate, year: year, shocks: shocks, disabled: st.disabled });
        var rule = refundRule(aTerr, vi, opts), byLine = {}, drawback = 0, refund232 = 0;
        lines.forEach(function (x) {
          var a = lineRefund(x.imp, rule);
          if (a > 0) { byLine[x.line.id] = a; drawback += a; }
          refund232 += sum(x.imp.layers || [], function (L) { return L.category === "s232_auto" ? (L.amount || 0) * ((rule.cats || {}).s232_auto || 0) : 0; });
        });
        // The Section 232 parts offset is not counted on top of a drawback that already returns that duty.
        var offsetM = refund232 > 0 ? 0 : offset;
        var tariff = partsTariff - offsetM - drawback + vi.tariff;
        var landed = material + partsTariff - offsetM - drawback + conversion + vi.logistics + vi.tariff - net45x;
        return { code: m.code, name: vi.marketName, units: Number(m.units) || 0, vehicle: vi, drawback: drawback, offset: offsetM, tariff: tariff, landed: landed,
          refund: { rule: rule, amount: drawback, share: partsDuty > 0 ? drawback / partsDuty : 0, byLine: byLine },
          tariffPct: tariff / veh.msrp * 100, status: vi.blocked ? "critical" : vi.status };
      });
      var totalUnits = sum(mres, function (m) { return m.units; }) || 1;
      function wavg(f) { return sum(mres, function (m) { return f(m) * (m.units || 0); }) / totalUnits; }
      var res = {
        snapshot: meta.snapshot_id, program: P, assembly: A, assemblyTerr: aTerr, options: opts, year: year, evalDate: evalDate,
        lines: lines, conversion: conversion, material: material, partsTariff: partsTariff, partsDuty: partsDuty, partsFees: partsFees,
        s232parts: s232parts, offset: offset, credit45x: credit45x, credit45xNote: credit45xNote, net45x: net45x, exw: exw, content: content,
        markets: mres, totalUnits: totalUnits, rooCtx: rooCtx,
        summary: {
          tariffPerVehicle: wavg(function (m) { return m.tariff; }),
          landedPerVehicle: wavg(function (m) { return m.landed; }),
          vehicleTariffPerVehicle: wavg(function (m) { return m.vehicle.tariff; }),
          partsTariffPerVehicle: partsTariff - offset,
          annualTariff: sum(mres, function (m) { return m.tariff * m.units; }),
          annualLanded: sum(mres, function (m) { return m.landed * m.units; })
        }
      };
      res.summary.tariffPctOfMsrp = res.summary.tariffPerVehicle / veh.msrp * 100;
      res.summary.marginPerVehicle = wavg(function (m) { return (m.vehicle.domestic ? veh.msrp * veh.export_factor : exw) - m.landed; });
      res.flags = evaluateFlags(res, st);
      var blocked = res.flags.filter(function (f) { return f.severity === "critical"; });
      if (blocked.length) {
        res.markets.forEach(function (m) {
          blocked.forEach(function (f) { if (f.markets && f.markets.indexOf(m.code) >= 0) { m.blocked = true; m.status = "critical"; m.blockReason = f.title; } });
        });
      }
      res.byOrigin = groupBy(lines, function (x) { return x.origin; });
      res.bySystem = groupBy(lines, function (x) { return x.line.system; });
      res.byCategory = categoryTotals(res);
      return res;
    }

    function groupBy(lines, keyf) {
      var g = {};
      lines.forEach(function (x) {
        var k = keyf(x);
        if (!g[k]) g[k] = { key: k, material: 0, tariff: 0, fob: 0, lines: 0 };
        g[k].material += x.imp.perVehicle.material; g[k].tariff += x.imp.perVehicle.tariff; g[k].fob += x.imp.perVehicle.fob; g[k].lines += 1;
      });
      return Object.keys(g).map(function (k) { var o = g[k]; o.rate = o.fob > 0 ? o.tariff / o.fob * 100 : 0; return o; })
        .sort(function (a, b) { return b.material - a.material; });
    }

    var CATEGORY_LABELS = { MFN: "MFN / general duty", s232_auto: "Section 232 autos & parts", s232_auto_cert: "Section 232 certified parts", s232_metal: "Section 232 metals", s301_cn: "Section 301 China",
      fl301: "Forced-labor Section 301", s301_br: "Section 301 Brazil", s338_ca: "Section 338 Canada", adcvd: "AD/CVD", cvd: "Countervailing duty", surtax: "Surtax / additional duty", counter: "Counter-tariff",
      cbam: "CBAM (indicative)", import_tax: "Import tax", retaliation: "Retaliatory tariff", hypothetical: "What-if shock", fees: "Fees (MPF/HMF/DTA)", offset: "232 offset / drawback" };
    function categoryTotals(res) {
      var parts = {}, veh = {};
      function add(map, k, v) { map[k] = (map[k] || 0) + v; }
      res.lines.forEach(function (x) {
        add(parts, "MFN", x.imp.base ? x.imp.base.amount || 0 : 0);
        x.imp.layers.forEach(function (L) { add(parts, L.category, L.amount || 0); });
        add(parts, "fees", x.imp.perVehicle.fees);
      });
      if (res.offset) add(parts, "offset", -res.offset);
      res.markets.forEach(function (m) {
        var w = m.units / res.totalUnits;
        if (m.vehicle.domestic) return;
        add(veh, "MFN", (m.vehicle.base.amount || 0) * w);
        m.vehicle.layers.forEach(function (L) { add(veh, L.category, (L.amount || 0) * w); });
        add(veh, "fees", m.vehicle.feeTotal * w);
        if (m.drawback) add(parts, "offset", -m.drawback * w);
      });
      return { parts: parts, vehicle: veh, labels: CATEGORY_LABELS };
    }

    /* ---------------------------------------------------------------- flags */
    function evaluateFlags(res, st) {
      var P = st.program, A = P.assembly, aTerr = territoryOf(A);
      var mk = res.markets.map(function (m) { return m.code; });
      var out = [];
      PF.flags.forEach(function (f) {
        var w = f.when || {}, ok = true, matched = [], fm = mk;
        if (w.markets_any) { fm = mk.filter(function (m) { return w.markets_any.indexOf(m) >= 0; }); ok = ok && fm.length > 0; }
        if (w.assembly_in) ok = ok && (w.assembly_in.indexOf(A) >= 0 || w.assembly_in.indexOf(aTerr) >= 0);
        if (w.assembly_not_in) ok = ok && w.assembly_not_in.indexOf(A) < 0 && w.assembly_not_in.indexOf(aTerr) < 0;
        if (w.options_on) ok = ok && w.options_on.every(function (k) { return !!(res.options || {})[k]; });
        if (w.oem_in) ok = ok && w.oem_in.indexOf(P.vehicle.oem) >= 0;
        if (w.vehicle_types) ok = ok && w.vehicle_types.indexOf(P.vehicle.vtype) >= 0;
        if (ok && w.parts) {
          var q = w.parts;
          matched = res.lines.filter(function (x) {
            var tags = x.line.tags || [];
            if (q.origin_in && !inList(q.origin_in, x.origin)) return false;
            if (q.origin_not_in && inList(q.origin_not_in, x.origin)) return false;
            if (q.tags_any && !q.tags_any.some(function (t) { return tags.indexOf(t) >= 0; })) return false;
            if (q.hs_prefix_any && !q.hs_prefix_any.some(function (p) { return x.line.hs.indexOf(p) === 0; })) return false;
            if (q.us_232_auto_in) { var row = catalog[x.line.hs]; if (!row || q.us_232_auto_in.indexOf(row.us_232_auto) < 0) return false; }
            if (q.row_flag) { var rf = catalog[x.line.hs]; if (!rf || q.row_flag.values.indexOf(rf[q.row_flag.col]) < 0) return false; }
            if (q.systems_any && q.systems_any.indexOf(x.line.system) < 0) return false;
            return true;
          }).map(function (x) { return x.line.name + " (" + countryName(x.origin) + ")"; });
          ok = matched.length > 0;
        }
        if (ok) out.push({ id: f.id, severity: f.severity, title: f.title, detail: f.detail, action: f.action, date: f.date, sources: f.sources, parts: matched, markets: fm });
      });
      // Computed flags: rules of origin not met
      res.markets.forEach(function (m) {
        m.vehicle.roo.forEach(function (r) {
          if (!r.met && r.type !== "NONPREF") {
            out.push({ id: "C-ROO-" + m.code + "-" + r.agreement, severity: "serious", title: r.agreement + " rule of origin not met for " + m.name,
              detail: r.metrics.filter(function (x) { return !x.ok; }).map(function (x) { return x.label + ": " + x.value + "% vs " + (x.dir === "max" ? "max " : "min ") + x.threshold + "%"; }).join("; "),
              action: r.gaps.join(" "), date: "", sources: r.sources, parts: [], markets: [m.code] });
          }
        });
        (m.vehicle.pendingAgreements || []).forEach(function (a) {
          out.push({ id: "C-PEND-" + m.code + "-" + a.id, severity: "info", title: a.name + " – not yet applied", detail: a.note, action: "Track ratification.", date: "", sources: [], parts: [], markets: [m.code] });
        });
      });
      var verify = [];
      res.lines.forEach(function (x) { (x.imp.flagsInLayers || []).forEach(function (id) { if (verify.indexOf(id) < 0) verify.push(id); }); });
      res.markets.forEach(function (m) { m.vehicle.layers.forEach(function (L) { if ((L.status === "litigation" || L.status === "verify") && verify.indexOf(L.id) < 0) verify.push(L.id); }); });
      if (verify.length) out.push({ id: "C-VERIFY", severity: "info", title: "Rates in litigation or marked verify are in use", detail: verify.join(", "), action: "Check these layers against the cited sources before committing.", date: "", sources: [], parts: [], markets: mk });
      var order = { critical: 0, serious: 1, warning: 2, info: 3 };
      return out.sort(function (a, b) { return order[a.severity] - order[b.severity]; });
    }

    /* ---------------------------------------------------------------- comparisons */
    function compareOrigins(state, lineId, opts2) {
      opts2 = opts2 || {};
      var base = runProgram(state);
      var line = state.bom.filter(function (l) { return l.id === lineId; })[0];
      if (!line) return [];
      var cur = resolveOrigin(line.origin, state.program.assembly);
      var list = originCountries().map(function (c) { return c.code; });
      if (list.indexOf(state.program.assembly) < 0) list.push(state.program.assembly);
      var rows = list.map(function (o) {
        var sc = { lineOrigin: {} };
        sc.lineOrigin[lineId] = o;
        var r = opts2.partOnly ? null : runProgram(state, sc);
        var imp = partImport({ hs: line.hs, origin: o, assembly: state.program.assembly, price: Number(line.unit_cost), qty: Number(line.qty), incoterm: line.incoterm,
          mode: defaultMode(o, state.program.assembly, line.mode), claimPref: line.claimPref !== false, flags: line.flags || {}, system: line.system,
          options: Object.assign(defaultOptions(), state.program.options), evalDate: state.program.eval_date, year: state.program.sop_year });
        return { origin: o, name: countryName(o), current: o === cur, partRate: imp.effRate, partTariff: imp.perVehicle.tariff, partLanded: imp.perVehicle.landed,
          layers: imp.layers.map(function (L) { return L.label; }), pref: imp.pref, transitDays: imp.transitDays,
          programTariff: r ? r.summary.tariffPerVehicle : null, programLanded: r ? r.summary.landedPerVehicle : null,
          deltaTariff: r ? r.summary.tariffPerVehicle - base.summary.tariffPerVehicle : null,
          deltaLanded: r ? r.summary.landedPerVehicle - base.summary.landedPerVehicle : null,
          rooMet: r ? r.markets.map(function (m) { return { code: m.code, pref: m.vehicle.pref, domestic: m.vehicle.domestic }; }) : null };
      });
      rows.sort(function (a, b) { return (a.programLanded !== null ? a.programLanded - b.programLanded : a.partLanded - b.partLanded); });
      return rows;
    }

    function compareAssembly(state, o) {
      o = o || {};
      var list = assemblyCountries().map(function (c) { return c.code; });
      var rows = list.map(function (a) {
        var r = runProgram(state, { assembly: a, remap: !!o.remap, conversion_cost: a === state.program.assembly ? state.program.conversion_cost : null });
        return { assembly: a, name: countryName(a), current: a === state.program.assembly, tariff: r.summary.tariffPerVehicle, landed: r.summary.landedPerVehicle,
          partsTariff: r.summary.partsTariffPerVehicle, vehicleTariff: r.summary.vehicleTariffPerVehicle, conversion: r.conversion,
          annualTariff: r.summary.annualTariff, blocked: r.markets.some(function (m) { return m.blocked; }),
          markets: r.markets.map(function (m) { return { code: m.code, tariff: m.tariff, pref: m.vehicle.pref, domestic: m.vehicle.domestic, blocked: !!m.blocked, rate: m.vehicle.totalRate }; }),
          critical: r.flags.filter(function (f) { return f.severity === "critical"; }).length, serious: r.flags.filter(function (f) { return f.severity === "serious"; }).length };
      });
      rows.sort(function (a, b) { return (a.blocked - b.blocked) || (a.landed - b.landed); });
      return rows;
    }

    /*
     * Re-sourcing opportunities. For every imported line with tariff, find
     *  - the cheapest import alternative at the same price (origins outside the assembly territory), and
     *  - the local option with the price premium a local supplier could charge and still break even.
     * Both are re-run at program level so rules-of-origin and offset effects on vehicle duties are included.
     */
    function opportunities(state, limit) {
      var base = runProgram(state);
      var A = state.program.assembly, aTerr = territoryOf(A);
      var res = [];
      base.lines.forEach(function (x) {
        if (x.imp.perVehicle.tariff < 5 || x.imp.domestic) return;
        var l = x.line, alts = [];
        supplyBase(l, A).forEach(function (o) {
          if (o === x.origin || territoryOf(o) === aTerr) return;
          var imp = partImport({ hs: l.hs, origin: o, assembly: A, price: Number(l.unit_cost), qty: Number(l.qty), incoterm: l.incoterm, mode: defaultMode(o, A, l.mode),
            claimPref: true, flags: l.flags || {}, system: l.system, options: base.options, evalDate: base.evalDate, year: base.year });
          alts.push({ origin: o, name: countryName(o), terr: territoryOf(o), landed: imp.perVehicle.landed, tariff: imp.perVehicle.tariff, rate: imp.effRate });
        });
        alts.sort(function (a, b) { return a.landed - b.landed; });
        var seenT = {}, top = [];
        alts.forEach(function (a) { if (!seenT[a.terr] && top.length < 3) { seenT[a.terr] = 1; top.push(a); } });
        var bestImp = top[0] || null;
        function program(o) {
          var sc = { lineOrigin: {} };
          sc.lineOrigin[l.id] = o;
          return runProgram(state, sc);
        }
        var item = { lineId: l.id, name: l.name, system: l.system, from: x.origin, fromName: countryName(x.origin), tariffNow: x.imp.perVehicle.tariff,
          rateNow: x.imp.effRate, landedNow: x.imp.perVehicle.landed };
        if (bestImp && bestImp.landed < x.imp.perVehicle.landed - 1) {
          var r1 = program(bestImp.origin);
          item.importAlt = { origin: bestImp.origin, name: countryName(bestImp.origin), tariff: bestImp.tariff, rate: bestImp.rate,
            partSaving: x.imp.perVehicle.landed - bestImp.landed, programSaving: base.summary.landedPerVehicle - r1.summary.landedPerVehicle,
            annualSaving: base.summary.annualLanded - r1.summary.annualLanded };
        }
        var r2l = program(A);
        var localLanded = partImport({ hs: l.hs, origin: A, assembly: A, price: Number(l.unit_cost), qty: Number(l.qty), incoterm: l.incoterm, mode: "land",
          claimPref: true, flags: l.flags || {}, system: l.system, options: base.options, evalDate: base.evalDate, year: base.year }).perVehicle.landed;
        item.local = { origin: A, name: countryName(A), programSaving: base.summary.landedPerVehicle - r2l.summary.landedPerVehicle,
          annualSaving: base.summary.annualLanded - r2l.summary.annualLanded,
          maxPremiumPct: localLanded > 0 ? (base.summary.landedPerVehicle - r2l.summary.landedPerVehicle) / localLanded * 100 : 0 };
        item.alternatives = top;
        item.bestAnnual = Math.max(item.importAlt ? item.importAlt.annualSaving : 0, item.local.annualSaving);
        if (item.bestAnnual > 0) res.push(item);
      });
      res.sort(function (a, b) { return b.bestAnnual - a.bestAnnual; });
      return res.slice(0, limit || 15);
    }

    /* Unit price of `line` from `origin` at which the program's weighted landed cost equals today's. */
    function breakEven(state, lineId, origin) {
      var base = runProgram(state);
      var line = state.bom.filter(function (l) { return l.id === lineId; })[0];
      if (!line) return null;
      var target = base.summary.landedPerVehicle;
      function landedAt(price) {
        var sc = { lineOrigin: {}, priceDelta: {} };
        sc.lineOrigin[lineId] = origin;
        sc.priceDelta[lineId] = (price / Number(line.unit_cost) - 1) * 100;
        return runProgram(state, sc).summary.landedPerVehicle;
      }
      var lo = 0, hi = Number(line.unit_cost) * 4;
      if (landedAt(lo) > target) return { origin: origin, price: null, note: "No positive price breaks even (tariff/ROO penalty exceeds the part's value)." };
      if (landedAt(hi) < target) return { origin: origin, price: hi, note: "Breaks even above 4x the current price." };
      for (var i = 0; i < 40; i++) {
        var mid = (lo + hi) / 2;
        if (landedAt(mid) > target) hi = mid; else lo = mid;
      }
      var p = (lo + hi) / 2;
      return { origin: origin, price: p, currentPrice: Number(line.unit_cost), deltaPct: (p / Number(line.unit_cost) - 1) * 100,
        note: "Program-level break-even including duties, fees, freight and rules-of-origin effects on vehicle duties." };
    }

    /* Program sensitivity of the weighted tariff/landed cost to one line's price. */
    function sensitivity(state, lineId, steps) {
      steps = steps || [-30, -20, -10, 0, 10, 20, 30];
      return steps.map(function (d) {
        var sc = { priceDelta: {} };
        sc.priceDelta[lineId] = d;
        var r = runProgram(state, sc);
        return { delta: d, tariff: r.summary.tariffPerVehicle, landed: r.summary.landedPerVehicle };
      });
    }

    function searchHS(q, limit) {
      q = (q || "").toLowerCase().trim();
      var rows = S.hs_catalog;
      if (!q) return rows.slice(0, limit || 100);
      var digits = q.replace(/[^0-9]/g, "");
      var out = rows.filter(function (r) {
        if (digits.length >= 2 && r.code.replace(/\./g, "").indexOf(digits) === 0) return true;
        return r.desc.toLowerCase().indexOf(q) >= 0 || (r.note || "").toLowerCase().indexOf(q) >= 0;
      });
      // A retired code (hs_code_changes) finds the line that replaced it, so codes copied from older BOMs or ERPs still work.
      if (digits.length >= 4) Object.keys(aliases).forEach(function (old) {
        if (old.replace(/\./g, "").indexOf(digits) === 0 && out.indexOf(catalog[old]) < 0) out.push(catalog[old]);
      });
      return out.slice(0, limit || 100);
    }

    /* Origin matrix for an HS line into a destination territory (HTS explorer). */
    function rateMatrix(hs, destCountry, o) {
      o = o || {};
      return originCountries().filter(function (c) { return territoryOf(c.code) !== territoryOf(destCountry); }).map(function (c) {
        var imp = partImport({ hs: hs, origin: c.code, assembly: destCountry, price: 100, qty: 1, incoterm: "FCA", mode: o.mode || "ocean",
          claimPref: o.claimPref !== false, flags: o.flags || {}, options: Object.assign(defaultOptions(), o.options || {}), evalDate: o.evalDate, year: o.year });
        return { origin: c.code, name: c.name, region: c.region, base: imp.base, layers: imp.layers, dropped: imp.dropped, totalRate: imp.totalRate,
          effRate: imp.effRate, fees: imp.fees, pref: imp.pref, prefNote: imp.prefNote, imp: imp };
      }).sort(function (a, b) { return a.totalRate - b.totalRate; });
    }

    return {
      meta: meta, snapshot: S, countries: countries, territories: territories, regionNames: regionNames, catalog: catalog, sources: sources,
      agreements: agreements, measures: measures, library: library, libById: libById, flagsCatalog: PF.flags, timeline: PF.timeline,
      components: components, compById: compById, teardownsByParent: teardownsByParent,
      incentives: PF.incentives, optionsCatalog: PF.options, OEMS: OEMS, INCOTERMS: INCOTERMS, SYSTEM_LABELS: SYSTEM_LABELS,
      CATEGORY_LABELS: CATEGORY_LABELS, PRC_LINKED_OEMS: PRC_LINKED_OEMS,
      territoryOf: territoryOf, regionOf: regionOf, countryName: countryName, resolveOrigin: resolveOrigin, marketList: marketList,
      assemblyCountries: assemblyCountries, originCountries: originCountries, defaultOptions: defaultOptions, agreementsBetween: agreementsBetween,
      partImport: partImport, vehicleImport: vehicleImport, evaluateROO: evaluateROO, originMiss: originMiss, runProgram: runProgram, applyScenario: applyScenario,
      defaultState: defaultState, presetBOM: presetBOM, lineFromLibrary: lineFromLibrary, remapOrigins: remapOrigins, libLineCost: libLineCost,
      compareOrigins: compareOrigins, compareAssembly: compareAssembly, opportunities: opportunities, breakEven: breakEven, sensitivity: sensitivity,
      supplyBase: supplyBase, knownSources: knownSources, defaultMode: defaultMode, effectiveMode: effectiveMode,
      searchHS: searchHS, rateMatrix: rateMatrix, freightPct: freightPct,
      currentCode: function (code) { return aliases[code] || code; },
      retiredCodes: function (code) { return (S.hs_code_changes || []).filter(function (c) { return aliases[c.old] === code; }); }
    };
  }

  return { create: create, version: "1.0.0" };
});
