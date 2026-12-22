/* Report – decision brief in tariff percentages and tariff codes: system and subsystem rates, the parts with the
   largest tariff reduction available, vehicle duty by market, where to assemble, risks; exportable as PDF, Excel,
   Markdown and JSON. No money amounts. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;

  function data(App) {
    var st = App.state, A = App.analysis;
    var asm = App.cached("asm-pct-0", function () { return App.src.compareAssembly(st, { remap: false }); });
    var asmRemap = App.cached("asm-pct-1", function () { return App.src.compareAssembly(st, { remap: true }); });
    var moves = A.lines.filter(function (lv) { return lv.gain > 0; }).sort(function (a, b) { return (b.gain * (b.weight || 1)) - (a.gain * (a.weight || 1)) || b.gain - a.gain; });
    return { R: App.result, A: A, asm: asm, asmRemap: asmRemap, moves: moves };
  }
  function pts(x) { return (Math.round(Math.abs(x) * 10) / 10).toLocaleString("en-US") + " pts"; }
  function mkText(m) { return m.blocked ? "blocked" : m.domestic ? "domestic" : U.pct(m.rate) + (m.pref ? " " + m.pref : ""); }

  function headline(App, D) {
    var A = D.A, o = A.overall, out = [];
    out.push("Assembling in " + A.assemblyName + ", parts carry an average tariff of " + U.pct(o.rate) + " (weighted by part value). Sourcing each part from the lowest-tariff country that already makes it would bring that to " + U.pct(o.bestRate) +
      (o.withGain ? ": " + o.withGain + " of " + o.count + " parts have a lower-tariff supplier country." : "."));
    var topSys = A.systems.filter(function (s) { return (s.rate || 0) > 0; }).sort(function (a, b) { return b.rate - a.rate; }).slice(0, 3);
    if (topSys.length) out.push("Highest-tariff systems: " + topSys.map(function (s) { return s.name + " " + U.pct(s.rate); }).join(", ") + ".");
    var okAsm = D.asm.filter(function (a) { return !a.blocked; });
    var best = okAsm[0], cur = D.asm.filter(function (a) { return a.current; })[0];
    if (best && cur && best.assembly !== cur.assembly && cur.partsRate - best.partsRate >= 0.1) out.push("With the same suppliers, the lowest parts tariff would be in " + best.name + " (" + U.pct(best.partsRate) + " against " + U.pct(cur.partsRate) + " today); check vehicle duty into your markets before moving.");
    else if (cur) out.push(A.assemblyName + " already has the lowest parts tariff for these suppliers among unblocked plant locations.");
    if (A.markets.length) out.push("Vehicle duty from " + A.assemblyName + ": " + A.markets.map(function (m) { return m.name + " " + mkText(m); }).join(", ") + ".");
    var crit = D.R.flags.filter(function (f) { return f.severity === "critical"; });
    if (crit.length) out.push("Blocker: " + crit.map(function (f) { return f.title; }).join("; ") + ".");
    return out;
  }

  function negotiationNotes(App, D) {
    var R = D.R, A = D.A, out = [];
    var ddp = R.lines.filter(function (x) { return x.line.incoterm === "DDP" && x.imp.totalRate > 0; });
    if (ddp.length) out.push(ddp.length + " DDP line" + (ddp.length > 1 ? "s carry" : " carries") + " duty inside the supplier price: ask for an FCA price plus a duty-adjustment clause so tariff changes are visible.");
    var heavy = A.lines.filter(function (lv) { return lv.rate >= 25; });
    if (heavy.length) out.push("Parts at 25%+ tariff: " + heavy.map(function (lv) { return lv.name + " (" + U.pct(lv.rate) + " from " + lv.originName + ")"; }).join(", ") + ". Quote the lowest-tariff alternatives listed above.");
    var watch = R.lines.filter(function (x) { return x.imp.flagsInLayers && x.imp.flagsInLayers.length; });
    if (watch.length) out.push(watch.length + " line" + (watch.length > 1 ? "s carry" : " carries") + " a duty layer that is in litigation or marked verify: add a tariff-change reopener to those contracts.");
    var approx = A.lines.filter(function (lv) { return !lv.code.exact; }).length;
    if (approx) out.push(approx + " part" + (approx > 1 ? "s show" : " shows") + " the international 6-digit code for " + A.assemblyName + ": confirm the national tariff line with your broker before quoting.");
    out.push("Ask every FTA-claimed supplier for a signed origin certification and the cost data behind it.");
    return out;
  }
  function citedSources(App, D) {
    var R = D.R, ids = [], seen = {};
    function add(list) { (list || []).forEach(function (id) { if (id && !seen[id]) { seen[id] = 1; ids.push(id); } }); }
    R.lines.forEach(function (x) {
      add(x.imp.base && x.imp.base.sources);
      (x.imp.layers || []).forEach(function (L) { add(L.sources); });
      (x.imp.fees || []).forEach(function (f) { add(f.sources); });
    });
    R.markets.forEach(function (m) {
      var v = m.vehicle;
      add(v.base && v.base.sources);
      (v.layers || []).forEach(function (L) { add(L.sources); });
      (Array.isArray(v.fees) ? v.fees : []).forEach(function (f) { add(f.sources); });
      (v.roo || []).forEach(function (r) { add(r.sources); });
    });
    R.flags.forEach(function (f) { add(f.sources); });
    return ids.map(function (id) { return App.eng.sources[id]; }).filter(Boolean);
  }
  function rooText(m) {
    if (m.vehicle.domestic) return "Domestic sale";
    if (!m.vehicle.roo || !m.vehicle.roo.length) return "No agreement – MFN";
    return m.vehicle.roo.map(function (r) { return r.agreement + (r.met ? " met" : " not met" + (r.gaps && r.gaps.length ? " (" + r.gaps.join(" ") + ")" : "")); }).join("; ");
  }
  function layerText(lv) {
    return lv.layers.filter(function (L) { return L.add > 0; }).map(function (L) { return L.label + " +" + U.pct(L.add, 2); }).join("; ");
  }
  function baseText(lv) {
    if (lv.domestic) return "Domestic (no border)";
    if (lv.pref) return lv.pref + " preference 0%";
    return (lv.base && lv.base.id !== "MFN" ? lv.base.label + " " : "MFN ") + U.pct(lv.base ? lv.base.rate : 0, 2);
  }
  function altText(lv, n) {
    return lv.options.filter(function (o) { return !o.current && !o.domestic && o.known && (!lv.best || o.origin !== lv.best.origin); }).slice(0, n || 3).map(function (o) { return o.name + " " + U.pct(o.rate) + (o.pref ? " (" + o.pref + ")" : ""); }).join(", ");
  }
  function fileStem(App) {
    return (App.state.program.assembly + "-" + App.eng.meta.snapshot_id).replace(/[^A-Za-z0-9.\-]+/g, "-");
  }

  /* ---------------------------------------------------------------- Markdown */
  /* Two plants: routes, systems, the parts whose route changes most, refund rules. Null with one plant. */
  function plantsData(App) {
    var N = App.network;
    if (!N || !N.two) return null;
    var p1 = N.plants[0], p2 = N.plants[1];
    function rtText(r) {
      if (!r) return "–";
      if (r.blocked) return "blocked";
      return U.pct(r.totalPctOfValue) + " (" + (r.domestic ? "no car duty" : "car " + U.pct(r.vehicleRate) + (r.pref ? " " + r.pref : "")) + ", parts kept " + U.pct(r.partsPctOfValue) +
        (r.refundPct > 0 ? " after " + U.pct(r.refundPct, 0) + " refund" : "") + (r.offsetPct > 0 ? " and the 232 offset" : "") + ")";
    }
    function partText(pr) { return pr ? U.pct(pr.total) + " = " + U.pct(pr.rate) + (pr.refundPts > 0 ? " − " + U.pct(pr.refundPts) : "") + (pr.domestic ? " (sold locally)" : " + " + U.pct(pr.carPts) + " car") : "–"; }
    var routes = N.routes.map(function (rt) {
      var a = rt.from[0], b = rt.from[1];
      return { market: rt.name, code: rt.market, built: N.plants[rt.built - 1].name, a: a, b: b, aText: rtText(a), bText: rtText(b),
        lower: a && b && !a.blocked && !b.blocked ? (a.totalPctOfValue <= b.totalPctOfValue ? p1.name : p2.name) : "" };
    });
    var homes = [p1.territory, p2.territory].filter(function (t, i, x) { return x.indexOf(t) === i && N.routes.some(function (rt) { return rt.market === t; }); });
    var partRoutes = homes.map(function (mk) {
      var rows = N.lines.map(function (pl) { var r = pl.routes[mk] || []; return { pl: pl, a: r[0], b: r[1], gap: r[0] && r[1] ? r[0].total - r[1].total : 0 }; })
        .filter(function (x) { return x.a && x.b; }).sort(function (x, y) { return Math.abs(y.gap) - Math.abs(x.gap); });
      return { market: mk, name: App.eng.countryName(mk), rows: rows, text: partText };
    });
    var refunds = [];
    N.routes.forEach(function (rt) { rt.from.forEach(function (r) { if (!r.domestic) refunds.push({ route: r.plantName + " → " + rt.name, pct: r.refundPct, rule: r.refundRule }); }); });
    var notes = N.flags.filter(function (f) { return /^F-(US-DRAWBACK|SA-REFUND|SA-SEZ|ORIGIN-ASSEMBLY)/.test(f.id); });
    return { N: N, p1: p1, p2: p2, routes: routes, systems: N.systems, partRoutes: partRoutes, refunds: refunds, notes: notes, share: N.routes.length ? N.routes[0].from[0].partsShare : 75 };
  }
  function plantsHtml(App) {
    var PD = plantsData(App);
    if (!PD) return "";
    function cell(x, lower) {
      if (!x) return "<td>–</td>";
      return '<td class="' + (lower ? "lo" : "") + '">' + (x.blocked ? U.chip("critical", "Blocked") : U.rateChip(x.totalPctOfValue)) + '<div class="muted tiny">' + U.esc(x.domestic ? "no car duty" : "car " + U.pct(x.vehicleRate) + (x.pref ? " " + x.pref : "")) +
        " · parts kept " + U.pct(x.partsPctOfValue) + (x.refundPct > 0 ? " after " + U.pct(x.refundPct, 0) + " refund" : "") + "</div></td>";
    }
    return '<h3>Two factories: ' + U.esc(PD.p1.name) + " and " + U.esc(PD.p2.name) + '</h3><p class="muted small">Total tariff on a car = parts duty kept + car duty, as % of the car\'s value (parts are about ' + U.pct(PD.share, 0) + " of it). Full detail in step 2.</p>" +
      '<div class="tbl-wrap"><table class="tbl compact routes"><thead><tr><th>Market</th><th>Built in</th><th>From ' + U.esc(PD.p1.name) + "</th><th>From " + U.esc(PD.p2.name) + "</th></tr></thead><tbody>" +
      PD.routes.map(function (r) { return "<tr><th>" + U.esc(r.market) + "</th><td>" + U.esc(r.built) + "</td>" + cell(r.a, r.lower === PD.p1.name) + cell(r.b, r.lower === PD.p2.name) + "</tr>"; }).join("") + "</tbody></table></div>";
  }
  function signedPts(d) { var v = Math.round(d * 10) / 10; return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v) + " pts"; }

  function markdown(App, D) {
    var eng = App.eng, R = D.R, A = D.A, P = App.state.program, m = eng.meta;
    var L = [];
    L.push("# Tariff sourcing brief – " + P.name);
    L.push("");
    L.push("*" + m.label + " (snapshot " + m.snapshot_id + ", pulled " + U.fmtDate(m.pulled_at) + ", hash " + m.snapshot_hash.slice(0, 12) + "). Tariffs in force on " + U.fmtDate(R.evalDate) + "; rules of origin for SOP " + R.year + ". Rates are % of customs value.*");
    L.push("");
    L.push("## Bottom line");
    headline(App, D).forEach(function (s) { L.push("- " + s); });
    L.push("");
    L.push("## Program");
    L.push("- Vehicle: " + P.vehicle.vtype + " " + (P.vehicle.vclass === "light_truck" ? "light truck" : "passenger car") + ", " + P.vehicle.kwh + " kWh " + P.vehicle.chemistry);
    L.push("- Assembly: " + A.assemblyName + " · markets: " + A.markets.map(function (x) { return x.name; }).join(", ") + " · " + A.lines.length + " parts");
    L.push("");
    var PD = plantsData(App);
    if (PD) {
      L.push("## Two plants: " + PD.p1.name + " and " + PD.p2.name);
      L.push("- Parts tariff: " + PD.p1.name + " " + U.pct(PD.p1.analysis.overall.rate) + " (" + U.pct(PD.p1.analysis.overall.bestRate) + " from the lowest-tariff supplier countries), " +
        PD.p2.name + " " + U.pct(PD.p2.analysis.overall.rate) + " (" + U.pct(PD.p2.analysis.overall.bestRate) + ").");
      L.push("- Total tariff on a car = parts duty kept + car duty, both as % of the car's value (parts are about " + U.pct(PD.share, 0) + " of it).");
      L.push("");
      L.push("| Market | Built in | From " + PD.p1.name + " | From " + PD.p2.name + " | Lower |");
      L.push("|---|---|---|---|---|");
      PD.routes.forEach(function (r) { L.push("| " + r.market + " | " + r.built + " | " + r.aText + " | " + r.bText + " | " + r.lower + " |"); });
      L.push("");
      L.push("| System / subsystem | " + PD.p1.name + " | " + PD.p2.name + " | Difference |");
      L.push("|---|---:|---:|---:|");
      PD.systems.forEach(function (S) {
        L.push("| **" + S.name + "** | **" + U.pct(S.rate1) + "** | **" + (S.rate2 === null ? "–" : U.pct(S.rate2)) + "** | " + (S.rate2 === null ? "" : signedPts(S.rate2 - S.rate1)) + " |");
        S.subsystems.forEach(function (g) { L.push("| " + g.name + " | " + U.pct(g.rate1) + " | " + (g.rate2 === null ? "–" : U.pct(g.rate2)) + " | " + (g.rate2 === null ? "" : signedPts(g.rate2 - g.rate1)) + " |"); });
      });
      PD.partRoutes.forEach(function (pr) {
        L.push("");
        L.push("**A part's tariff along each route, car sold in " + pr.name + "** (own rate into the plant − refund on export + car duty in the market):");
        L.push("");
        L.push("| Part | From | Built in " + PD.p1.name + " | Built in " + PD.p2.name + " |");
        L.push("|---|---|---|---|");
        pr.rows.slice(0, 15).forEach(function (x) { L.push("| " + x.pl.name + " | " + x.pl.p1.originName + " | " + pr.text(x.a) + " | " + pr.text(x.b) + " |"); });
      });
      L.push("");
      L.push("**Duty on parts when a car is exported**");
      PD.refunds.forEach(function (r) { L.push("- " + r.route + ": " + (r.pct > 0 ? U.pct(r.pct, 0) + " refunded – " : "") + r.rule); });
      PD.notes.forEach(function (f) { L.push("- **" + f.title + "**: " + f.detail); });
      L.push("");
    }
    L.push("## Tariff by system and subsystem (assembly in " + A.assemblyName + ")");
    L.push("| System / subsystem | Tariff codes | Today | At lowest-tariff supplier countries |");
    L.push("|---|---|---:|---:|");
    A.systems.forEach(function (S) {
      L.push("| **" + S.name + "** | | **" + U.pct(S.rate || 0) + "** | **" + U.pct(S.bestRate || 0) + "** |");
      S.subsystems.forEach(function (g) { L.push("| " + g.name + " | " + g.codes.join(", ") + " | " + U.pct(g.rate || 0) + " | " + U.pct(g.bestRate || 0) + " |"); });
    });
    L.push("");
    L.push("## Every part: tariff code, origin and lowest-tariff alternatives");
    L.push("| System | Subsystem | Part | Tariff code | Origin | Tariff today | Lowest-tariff country | Saving |");
    L.push("|---|---|---|---|---|---:|---|---:|");
    A.systems.forEach(function (S) {
      S.lines.forEach(function (lv) {
        L.push("| " + S.name + " | " + (lv.subsystem || "") + " | " + lv.name + " | " + lv.code.code + " (" + lv.code.scheme + ") | " + lv.originName + " | " + U.pct(lv.rate) + (lv.pref ? " " + lv.pref : "") +
          " | " + (lv.gain > 0 ? lv.best.name + " " + U.pct(lv.best.rate) + (lv.best.pref ? " " + lv.best.pref : "") : lv.domestic ? "local" : "already lowest") + " | " + (lv.gain > 0 ? "−" + pts(lv.gain) : "") + " |");
      });
    });
    L.push("");
    L.push("## Vehicle duty by market");
    L.push("| Market | Vehicle duty | Preference | Rules of origin |");
    L.push("|---|---:|---|---|");
    R.markets.forEach(function (x) {
      L.push("| " + x.name + " | " + (x.blocked ? "Blocked" : x.vehicle.domestic ? "Domestic" : U.pct(x.vehicle.totalRate)) + " | " + (x.vehicle.pref || (x.vehicle.domestic ? "–" : "MFN")) + " | " + rooText(x) + " |");
    });
    L.push("");
    L.push("## Where to assemble (same suppliers)");
    D.asm.slice(0, 8).forEach(function (a, i) { L.push((i + 1) + ". " + a.name + " – parts tariff " + U.pct(a.partsRate) + "; vehicle duty " + a.markets.map(function (x) { return x.code + " " + mkText(x); }).join(", ") + (a.blocked ? " (blocked)" : "") + (a.current ? " ← current" : "")); });
    L.push("");
    L.push("## Risks and actions");
    R.flags.filter(function (f) { return f.severity !== "info"; }).forEach(function (f) {
      L.push("- **" + U.SEVERITY[f.severity] + " – " + f.title + "**" + (f.date ? " (" + U.fmtDate(f.date) + ")" : "") + ": " + f.action + (f.parts && f.parts.length ? " Parts: " + f.parts.slice(0, 6).join(", ") + (f.parts.length > 6 ? "…" : "") + "." : ""));
    });
    L.push("");
    L.push("## Negotiation notes");
    negotiationNotes(App, D).forEach(function (s) { L.push("- " + s); });
    L.push("");
    L.push("## Sources cited");
    citedSources(App, D).forEach(function (s) { L.push("- " + s.id + " – " + s.agency + ": " + s.title + " (" + U.fmtDate(s.published) + ", " + s.verification + ") " + (s.url || "")); });
    L.push("");
    L.push("*Planning estimate. Confirm classification, origin and rates with a licensed customs broker before filing. Rates marked 'verify' or in litigation can change.*");
    return L.join("\n") + "\n";
  }

  /* ---------------------------------------------------------------- Excel workbook (.xlsx) */
  function frac(pct) { return Math.round((Number(pct) || 0) * 100) / 10000; }
  function workbook(App, D) {
    var F = EVTN.files, eng = App.eng, R = D.R, A = D.A, P = App.state.program, m = eng.meta, V = P.vehicle;
    function H(list) { return list.map(function (h) { return { v: h, s: "head" }; }); }
    function pc(v) { return { v: frac(v), s: "pct" }; }
    var cited = citedSources(App, D), citedIds = {};
    cited.forEach(function (s) { citedIds[s.id] = 1; });
    var summary = [
      [{ v: "Tariff sourcing brief – " + P.name, s: "title" }],
      [{ v: m.label + " · snapshot " + m.snapshot_id + " · pulled " + U.fmtDate(m.pulled_at) + " · hash " + m.snapshot_hash.slice(0, 12), s: "note" }],
      [{ v: "Tariffs in force on " + U.fmtDate(R.evalDate) + "; rules of origin for SOP " + R.year + ". Rates are % of customs value. Generated " + U.fmtDate(new Date().toISOString().slice(0, 10)) + ".", s: "note" }],
      [],
      [{ v: "Key figures", s: "bold" }],
      ["Average parts tariff today (weighted by part value)", pc(A.overall.rate)],
      ["Average parts tariff at lowest-tariff supplier countries", pc(A.overall.bestRate)],
      ["Parts with a lower-tariff country", A.overall.withGain + " of " + A.overall.count]
    ];
    A.markets.forEach(function (x) { summary.push(["Vehicle duty into " + x.name, x.blocked ? "Blocked" : x.domestic ? "Domestic" : pc(x.rate)]); });
    summary.push([]);
    summary.push([{ v: "Program", s: "bold" }]);
    summary.push(["Program", P.name]);
    summary.push(["Vehicle", V.vtype + " " + (V.vclass === "light_truck" ? "light truck" : "passenger car") + ", " + V.kwh + " kWh " + V.chemistry]);
    summary.push(["Final assembly", A.assemblyName]);
    summary.push(["Markets", A.markets.map(function (x) { return x.name; }).join(" · ")]);
    summary.push(["Parts modelled", A.lines.length]);
    summary.push([]);
    summary.push([{ v: "Bottom line", s: "bold" }]);
    headline(App, D).forEach(function (s) { summary.push([s]); });
    summary.push([]);
    summary.push([{ v: "Negotiation notes", s: "bold" }]);
    negotiationNotes(App, D).forEach(function (s) { summary.push([s]); });
    summary.push([]);
    summary.push([{ v: "Planning estimate. Confirm classification, origin and rates with a licensed customs broker before filing. Rates marked verify or in litigation can change; see the Sources tab.", s: "note" }]);

    var sys = [H(["System", "Subsystem", "Tariff codes (" + A.assemblyName + ")", "Parts", "Tariff today", "At lowest-tariff supplier countries"])];
    A.systems.forEach(function (S) {
      sys.push([{ v: S.name, s: "bold" }, "", "", S.count, pc(S.rate || 0), pc(S.bestRate || 0)]);
      S.subsystems.forEach(function (g) { sys.push(["", g.name, g.codes.join(", "), g.lines.length, pc(g.rate || 0), pc(g.bestRate || 0)]); });
    });

    var parts = [H(["System", "Subsystem", "Part", "Tariff code (" + A.assemblyName + ")", "Code scheme", "HS 6-digit", "US HTS", "EU CN", "UK commodity code", "Origin", "Base", "Added layers",
      "Tariff today", "Preference", "Lowest-tariff supplier country", "Its tariff", "Saving (pts)", "Other supplier countries", "Cheaper, not a usual source", "Verification", "Code note"])];
    A.systems.forEach(function (S) {
      S.lines.forEach(function (lv) {
        parts.push([S.name, lv.subsystem || "", lv.name, lv.code.code, lv.code.scheme, lv.codes.hs6, lv.codes.us, lv.codes.eu, lv.codes.uk, lv.originName, baseText(lv), layerText(lv) || "None",
          pc(lv.rate), lv.pref || "", lv.gain > 0 ? lv.best.name : lv.domestic ? "Local" : "Already lowest", pc(lv.bestRate), { v: Math.round(lv.gain * 100) / 100, s: "num" },
          altText(lv, 4), lv.otherOption ? lv.otherOption.name + " " + U.pct(lv.otherOption.rate) + (lv.otherOption.pref ? " (" + lv.otherOption.pref + ")" : "") + " – check capability" : "", lv.conf || "", lv.code.note || ""]);
      });
    });

    var layers = [H(["Part", "Tariff code", "Origin", "Layer ID", "Layer", "Category", "Rate added", "Applied", "Status", "Verification", "Sources"])];
    R.lines.forEach(function (x) {
      var imp = x.imp;
      if (imp.domestic) return;
      layers.push([x.line.name, x.line.hs, x.origin, imp.base.id, imp.base.label, "base", pc(imp.baseRate), "applied", "", imp.base.conf || "", (imp.base.sources || []).join(", ")]);
      imp.layers.forEach(function (L) {
        layers.push([x.line.name, x.line.hs, x.origin, L.id, L.label, eng.CATEGORY_LABELS[L.category] || L.category, L.unquantified ? "not quantified" : pc(L.additional), "applied", L.status || "", L.conf || "", (L.sources || []).join(", ")]);
      });
      imp.dropped.forEach(function (L) {
        layers.push([x.line.name, x.line.hs, x.origin, L.id, L.label, eng.CATEGORY_LABELS[L.category] || L.category, L.unquantified ? "not quantified" : pc(L.additional), L.reason || "dropped", L.status || "", L.conf || "", (L.sources || []).join(", ")]);
      });
    });

    var markets = [H(["Market", "Code", "Vehicle duty", "Preference", "Rules of origin", "Status"])];
    R.markets.forEach(function (x) {
      markets.push([x.name, x.code, x.vehicle.domestic ? "Domestic" : pc(x.vehicle.totalRate), x.vehicle.pref || (x.vehicle.domestic ? "" : "MFN"), { v: rooText(x), s: "wrap" }, x.blocked ? "Blocked: " + (x.blockReason || "") : x.status]);
    });

    var asmHead = ["Rank", "Assembly – same suppliers", "Parts tariff"].concat(A.markets.map(function (x) { return "Vehicle duty → " + x.code; })).concat(["Blocked", "Current", "", "Assembly – regional supply base", "Parts tariff"]);
    var asm = [H(asmHead)];
    D.asm.forEach(function (a, i) {
      var b = D.asmRemap[i] || {};
      var row = [i + 1, a.name, pc(a.partsRate)];
      A.markets.forEach(function (x) { var mm = a.markets.filter(function (y) { return y.code === x.code; })[0]; row.push(!mm ? "" : mm.blocked ? "Blocked" : mm.domestic ? "Domestic" : pc(mm.rate)); });
      asm.push(row.concat([a.blocked ? "Yes" : "", a.current ? "Current" : "", "", b.name || "", b.partsRate !== undefined ? pc(b.partsRate) : ""]));
    });

    var risks = [H(["Severity", "Title", "Date", "Detail", "Action", "Parts", "Markets", "Sources"])];
    R.flags.forEach(function (f) {
      risks.push([U.SEVERITY[f.severity] || f.severity, f.title, f.date || "", { v: f.detail || "", s: "wrap" }, { v: f.action || "", s: "wrap" }, (f.parts || []).join(", "), (f.markets || []).join(", "), (f.sources || []).join(", ")]);
    });
    var sources = [H(["Source ID", "Jurisdiction", "Agency", "Title", "Published", "Retrieved", "Verification", "URL", "Cited in this brief", "Notes"])];
    eng.snapshot.sources.forEach(function (s) {
      sources.push([s.id, s.jurisdiction, s.agency, { v: s.title, s: "wrap" }, s.published || "", s.retrieved || "", s.verification || "", s.url || "", citedIds[s.id] ? "Yes" : "", s.notes || ""]);
    });
    var cal = [H(["Date", "Jurisdiction", "Event", "Upcoming", "Sources"])];
    eng.timeline.slice().sort(function (a, b) { return a.date < b.date ? -1 : a.date > b.date ? 1 : 0; }).forEach(function (t) {
      cal.push([t.date, t.jur, { v: t.event, s: "wrap" }, t.date > m.pulled_at ? "Upcoming" : "", (t.sources || []).join(", ")]);
    });

    var PDx = plantsData(App), plantSheets = [];
    if (PDx) {
      var pr = [[{ v: "Two plants: " + PDx.p1.name + " and " + PDx.p2.name, s: "title" }],
        [{ v: "Total tariff on a car = parts duty kept + car duty, both as % of the car's value (parts are about " + U.pct(PDx.share, 0) + " of it). Rates are % of customs value.", s: "note" }], [],
        H(["Market", "Built in", "Plant", "Total (% of car value)", "Car duty", "Preference", "Parts duty kept (% of car value)", "Parts duty refunded", "Refund rule", "Lower"])];
      PDx.routes.forEach(function (r) {
        [r.a, r.b].forEach(function (x) {
          if (!x) return;
          pr.push([r.market, r.built, x.plantName, x.blocked ? "Blocked" : pc(x.totalPctOfValue), x.domestic ? "No car duty" : pc(x.vehicleRate), x.pref || (x.domestic ? "–" : "MFN"),
            pc(x.partsPctOfValue), x.refundPct > 0 ? pc(x.refundPct) : "–", { v: x.refundRule, s: "wrap" }, r.lower === x.plantName ? "lower" : ""]);
        });
      });
      pr.push([]);
      pr.push(H(["System / subsystem", PDx.p1.name, PDx.p2.name, "Difference (pts)"]));
      PDx.systems.forEach(function (S2) {
        pr.push([{ v: S2.name, s: "bold" }, pc(S2.rate1), S2.rate2 === null ? "–" : pc(S2.rate2), S2.rate2 === null ? "" : { v: Math.round((S2.rate2 - S2.rate1) * 100) / 100, s: "num" }]);
        S2.subsystems.forEach(function (g) { pr.push(["   " + g.name, pc(g.rate1), g.rate2 === null ? "–" : pc(g.rate2), g.rate2 === null ? "" : { v: Math.round((g.rate2 - g.rate1) * 100) / 100, s: "num" }]); });
      });
      pr.push([]);
      PDx.notes.forEach(function (f) { pr.push([{ v: f.title, s: "bold" }, { v: f.detail, s: "wrap" }]); });
      plantSheets.push({ name: "Plants & routes", cols: [34, 16, 16, 14, 12, 12, 16, 12, 70, 8], rows: pr });
      var mkts = PDx.N.routes.map(function (rt) { return rt; });
      var head = ["System", "Subsystem", "Part", PDx.p1.name + " origin", PDx.p1.name + " code", PDx.p1.name + " tariff", PDx.p2.name + " origin", PDx.p2.name + " code", PDx.p2.name + " tariff"];
      mkts.forEach(function (rt) { head.push("Sold in " + rt.market + ": built in " + PDx.p1.country); head.push("Sold in " + rt.market + ": built in " + PDx.p2.country); });
      var pp = [H(head)];
      PDx.N.lines.forEach(function (pl) {
        var row = [App.eng.SYSTEM_LABELS[pl.system] || pl.system, pl.subsystem, pl.name, pl.p1.originName, pl.p1.code.code, pc(pl.p1.rate),
          pl.p2 ? pl.p2.originName : "", pl.p2 ? pl.p2.code.code : "", pl.p2 ? pc(pl.p2.rate) : ""];
        mkts.forEach(function (rt) { var r = pl.routes[rt.market] || []; row.push(r[0] ? pc(r[0].total) : ""); row.push(r[1] ? pc(r[1].total) : ""); });
        pp.push(row);
      });
      plantSheets.push({ name: "Parts in both plants", cols: [18, 18, 34, 14, 16, 10, 14, 16, 10].concat(mkts.map(function () { return 14; })).concat(mkts.map(function () { return 14; })), rows: pp, freeze: 1, filter: { row: 0 } });
    }
    var sheets = [
      { name: "Summary", cols: [52, 110], rows: summary },
      { name: "Systems & subsystems", cols: [30, 26, 46, 7, 13, 20], rows: sys, freeze: 1 },
      { name: "Parts", cols: [26, 22, 34, 16, 18, 10, 14, 12, 16, 16, 22, 46, 12, 12, 18, 11, 11, 44, 12, 50], rows: parts, freeze: 1, filter: { row: 0 } },
      { name: "Rate layers", cols: [30, 14, 8, 22, 44, 22, 12, 30, 12, 12, 36], rows: layers, freeze: 1, filter: { row: 0 } },
      { name: "Markets", cols: [20, 7, 13, 13, 60, 14], rows: markets, freeze: 1, filter: { row: 0 } },
      { name: "Assembly options", cols: [6, 26, 12].concat(A.markets.map(function () { return 16; })).concat([8, 9, 3, 28, 12]), rows: asm, freeze: 1 },
      { name: "Risks & actions", cols: [10, 40, 11, 70, 60, 40, 14, 30], rows: risks, freeze: 1, filter: { row: 0 } },
      { name: "Sources", cols: [24, 10, 34, 60, 11, 11, 11, 50, 10, 60], rows: sources, freeze: 1, filter: { row: 0 } },
      { name: "Regulatory calendar", cols: [11, 12, 90, 10, 36], rows: cal, freeze: 1, filter: { row: 0 } }
    ];
    if (plantSheets.length) sheets.splice(1, 0, plantSheets[0], plantSheets[1]);
    return F.xlsx(sheets, { title: "Tariff sourcing brief – " + P.name, subject: m.label + " (" + m.snapshot_id + ")", created: new Date() });
  }

  /* ---------------------------------------------------------------- PDF brief */
  var SEV_COLOR = { critical: "#c62f30", serious: "#c4581f", warning: "#8a6100", info: "#5a6b7d" };
  function rateColor(r) { return r >= 25 ? SEV_COLOR.critical : r >= 10 ? SEV_COLOR.serious : null; }
  function pdfBrief(App, D) {
    var F = EVTN.files, eng = App.eng, R = D.R, A = D.A, P = App.state.program, m = eng.meta, V = P.vehicle;
    var doc = new F.PdfDoc({ title: "Tariff sourcing brief - " + P.name, created: new Date() });
    var badge = m.label + " | Pulled " + U.fmtDate(m.pulled_at) + " | snapshot " + m.snapshot_id;
    doc.decorate = function (d, i, n) {
      d.rect(0, d.H - 34, d.W, 34, "#10223a");
      d.rect(0, d.H - 37, d.W, 3, "#ff7a1a");
      d.text(d.m.l, d.H - 22, "EV Tariff Navigator", { size: 10.5, bold: true, color: "#ffffff" });
      d.text(d.m.l + 108, d.H - 22, "Sourcing brief", { size: 9, color: "#9fd3f2" });
      d.text(d.W - d.m.r, d.H - 22, badge, { size: 8.2, color: "#ffffff", align: "right" });
      d.line(d.m.l, 38, d.W - d.m.r, 38, "#d5dde5", 0.5);
      d.text(d.m.l, 26, "Planning estimate. Confirm classification, origin and rates with a licensed customs broker before filing.", { size: 7.2, color: "#5a6b7d" });
      d.text(d.W - d.m.r, 26, "Hash " + m.snapshot_hash.slice(0, 12) + "  |  Page " + (i + 1) + " of " + n, { size: 7.2, color: "#5a6b7d", align: "right" });
    };
    doc.y -= 6;
    doc.para("Tariff sourcing brief", { size: 21, bold: true, after: 0 });
    doc.para(P.name, { size: 12.5, color: "#3a4b5e", after: 2 });
    doc.para("Final assembly " + A.assemblyName + "  |  markets " + A.markets.map(function (x) { return x.name; }).join(", ") + "  |  " + V.vtype + " " + V.kwh + " kWh " + V.chemistry +
      "  |  tariffs in force " + U.fmtDate(R.evalDate) + "  |  rates are % of customs value", { size: 8.6, color: "#5a6b7d", after: 10 });
    var o = A.overall, top = o.top;
    var mk = A.markets.map(function (x) { return x.code + " " + (x.blocked ? "blocked" : x.domestic ? "local" : U.pct(x.rate)); }).join(" · ");
    doc.kpis([
      { label: "Parts tariff today", value: U.pct(o.rate), sub: "average over " + o.count + " parts", color: o.rate >= 10 ? "#dc3c3d" : o.rate >= 3 ? "#fbb315" : "#0aac23" },
      { label: "At lowest-tariff supplier countries", value: U.pct(o.bestRate), sub: o.withGain + " parts can go lower", color: "#0aac23" },
      { label: "Highest-tariff system", value: top ? U.pct(top.rate) : "–", sub: top ? top.name : "", color: "#ff7a1a" },
      { label: "Vehicle duty in markets", value: mk || "–", sub: "from " + A.assemblyName, color: "#4fb3e8" }
    ]);
    doc.heading("Bottom line", { before: 4 });
    doc.bullets(headline(App, D), { size: 9.8 });
    var PDp = plantsData(App);
    if (PDp) {
      doc.heading("Two plants: " + PDp.p1.name + " and " + PDp.p2.name);
      doc.para("Total tariff on a car = parts duty kept + car duty, both as % of the car's value (parts are about " + U.pct(PDp.share, 0) + " of it). A car sold where it is built pays no car duty. Parts tariff: " +
        PDp.p1.name + " " + U.pct(PDp.p1.analysis.overall.rate) + ", " + PDp.p2.name + " " + U.pct(PDp.p2.analysis.overall.rate) + ".", { size: 8.6 });
      doc.table([{ label: "Market", w: 0.16 }, { label: "Built in", w: 0.12 }, { label: "From " + PDp.p1.name, w: 0.33 }, { label: "From " + PDp.p2.name, w: 0.33 }, { label: "Lower", w: 0.06 }],
        PDp.routes.map(function (r) {
          function cell(x) { return x ? { t: x.blocked ? "Blocked" : U.pct(x.totalPctOfValue), bold: true, color: x.blocked ? SEV_COLOR.critical : rateColor(x.totalPctOfValue), sub: x.blocked ? x.blockReason : (x.domestic ? "no car duty" : "car " + U.pct(x.vehicleRate) + (x.pref ? " " + x.pref : "")) + "; parts kept " + U.pct(x.partsPctOfValue) + (x.refundPct > 0 ? " after " + U.pct(x.refundPct, 0) + " refund" : "") } : "–"; }
          return [r.market, r.built, cell(r.a), cell(r.b), r.lower === PDp.p1.name ? "1" : r.lower ? "2" : ""];
        }), { size: 7.8 });
      PDp.partRoutes.forEach(function (pr) {
        doc.para("A part's tariff along each route, car sold in " + pr.name + " (own rate into the plant, less any refund, plus the car duty):", { size: 8.6, bold: true });
        doc.table([{ label: "Part", w: 0.3 }, { label: "From", w: 0.14 }, { label: "Built in " + PDp.p1.name, w: 0.28 }, { label: "Built in " + PDp.p2.name, w: 0.28 }],
          pr.rows.slice(0, 10).map(function (x) { return [x.pl.name, x.pl.p1.originName, pr.text(x.a), pr.text(x.b)]; }), { size: 7.6 });
      });
      doc.para("Duty on parts when a car is exported", { size: 9, bold: true });
      doc.bullets(PDp.refunds.map(function (r) { return r.route + ": " + (r.pct > 0 ? U.pct(r.pct, 0) + " refunded. " : "") + r.rule; }), { size: 8.2 });
      PDp.notes.forEach(function (f) { doc.ensure(30); doc.para(f.title, { size: 8.8, bold: true, after: 0 }); doc.para(f.detail, { size: 8.2 }); });
    }

    doc.heading("Tariff by system and subsystem");
    doc.para("Average tariff on the parts of each system and subsystem at the " + A.assemblyName + " plant (weighted by part value), today and if every part came from the lowest-tariff country that already makes it.", { size: 8.4, color: "#5a6b7d", after: 4 });
    var sysRows = [];
    A.systems.forEach(function (S) {
      sysRows.push([{ t: S.name, bold: true }, "", { t: U.pct(S.rate || 0), bold: true, color: rateColor(S.rate || 0) }, { t: U.pct(S.bestRate || 0), bold: true }]);
      S.subsystems.forEach(function (g) { sysRows.push(["   " + g.name, g.codes.join(", "), { t: U.pct(g.rate || 0), color: rateColor(g.rate || 0) }, U.pct(g.bestRate || 0)]); });
    });
    doc.table([{ label: "System / subsystem", w: 0.3 }, { label: "Tariff codes", w: 0.42 }, { label: "Today", w: 0.13, align: "right" }, { label: "Lowest", w: 0.15, align: "right" }], sysRows, { size: 7.8 });

    doc.heading("Parts with the largest tariff reduction available");
    if (D.moves.length) {
      doc.para("Candidates are each part's realistic supply countries (the parts library's regional sources, nearby hubs and major exporters). The rate assumes the supplier certifies origin where an agreement applies; confirm capability before quoting.", { size: 8.4, color: "#5a6b7d", after: 4 });
      doc.table([
        { label: "Part", w: 0.25 }, { label: "Tariff code", w: 0.14 }, { label: "Today", w: 0.19 }, { label: "Lowest-tariff country", w: 0.27 }, { label: "Saving", w: 0.15, align: "right" }
      ], D.moves.slice(0, 16).map(function (lv) {
        return [{ t: lv.name, sub: (eng.SYSTEM_LABELS[lv.system] || lv.system) + (lv.subsystem ? " · " + lv.subsystem : "") }, { t: lv.code.code, sub: lv.code.scheme },
          { t: lv.originName + " " + U.pct(lv.rate), color: rateColor(lv.rate) }, { t: lv.best.name + " " + U.pct(lv.best.rate) + (lv.best.pref ? " (" + lv.best.pref + ")" : ""), sub: altText(lv, 3) ? "also " + altText(lv, 3) : "" },
          "−" + pts(lv.gain)];
      }));
    } else doc.para("Every part already comes from the lowest-tariff country that makes it.", { size: 9 });

    doc.heading("Vehicle duty by market");
    doc.table([{ label: "Market", w: 0.2 }, { label: "Vehicle duty", w: 0.13, align: "right" }, { label: "Preference and rules of origin", w: 0.67 }], R.markets.map(function (x) {
      var duty = x.blocked ? { t: "Blocked", bold: true, color: SEV_COLOR.critical } : x.vehicle.domestic ? "Domestic" : { t: U.pct(x.vehicle.totalRate), bold: x.vehicle.totalRate >= 10, color: rateColor(x.vehicle.totalRate) };
      return [x.name, duty, { t: x.vehicle.pref || (x.vehicle.domestic ? "Domestic sale" : "MFN"), sub: x.vehicle.domestic ? "" : rooText(x) }];
    }));

    doc.heading("Where to assemble");
    doc.table([{ label: "#", w: 0.05 }, { label: "Same suppliers", w: 0.25 }, { label: "Parts tariff", w: 0.12, align: "right" }, { label: "Vehicle duty by market", w: 0.38 }, { label: "Regional supply base", w: 0.2 }],
      D.asm.slice(0, 10).map(function (a, i) {
        var b = D.asmRemap[i] || {};
        return [String(i + 1), { t: a.name + (a.blocked ? " (blocked)" : "") + (a.current ? " – current" : ""), bold: !!a.current }, U.pct(a.partsRate),
          a.markets.map(function (x) { return x.code + " " + mkText(x); }).join(", "), (b.name || "") + (b.partsRate !== undefined ? " " + U.pct(b.partsRate) : "")];
      }));

    doc.heading("Risks and actions");
    R.flags.filter(function (f) { return f.severity !== "info"; }).forEach(function (f) {
      doc.ensure(40);
      doc.para((U.SEVERITY[f.severity] || f.severity).toUpperCase() + "  " + f.title + (f.date ? "  (" + U.fmtDate(f.date) + ")" : ""), { size: 9.4, bold: true, color: SEV_COLOR[f.severity] || "#10223a", after: 0 });
      if (f.detail) doc.para(f.detail, { size: 8.6, after: 0 });
      if (f.action) doc.para("Action: " + f.action, { size: 8.6, color: "#10223a", after: 0 });
      if (f.parts && f.parts.length) doc.para("Parts: " + f.parts.slice(0, 10).join(", ") + (f.parts.length > 10 ? "…" : ""), { size: 7.8, color: "#5a6b7d", after: 0 });
      doc.space(5);
    });

    doc.heading("Every part: tariff code and rate");
    doc.table([{ label: "Part", w: 0.27 }, { label: "Tariff code", w: 0.15 }, { label: "Origin", w: 0.14 }, { label: "Base + layers", w: 0.32 }, { label: "Tariff", w: 0.12, align: "right" }],
      A.lines.map(function (lv) {
        return [{ t: lv.name, sub: (eng.SYSTEM_LABELS[lv.system] || lv.system) + (lv.subsystem ? " · " + lv.subsystem : "") }, { t: lv.code.code, sub: lv.code.scheme }, lv.originName,
          { t: baseText(lv), sub: layerText(lv) }, { t: U.pct(lv.rate), bold: true, color: rateColor(lv.rate) }];
      }), { size: 7.6 });

    doc.heading("Negotiation notes");
    doc.bullets(negotiationNotes(App, D));

    var cited = citedSources(App, D);
    doc.heading("Sources cited (" + cited.length + ")");
    doc.para("Every rate above traces to these records. Verification: official = read on the issuing agency's site or journal; secondary = reported by firms or trade press; curated = assembled from schedules and agreement texts.", { size: 8.2, color: "#5a6b7d", after: 4 });
    doc.table([{ label: "ID", w: 0.2 }, { label: "Source", w: 0.56 }, { label: "Published", w: 0.12 }, { label: "Verification", w: 0.12 }], cited.map(function (s) {
      return [s.id, { t: s.agency + ": " + s.title, sub: s.url || "", subUri: s.url }, U.fmtDate(s.published), s.verification];
    }), { size: 7.6 });
    doc.para(m.label + ", snapshot " + m.snapshot_id + ", pulled " + U.fmtDate(m.pulled_at) + ", built " + m.built_at + ", SHA-256 " + m.snapshot_hash + ".", { size: 7.4, color: "#5a6b7d" });
    return doc.build();
  }

  EVTN.views.brief = {
    render: function (el, App) {
      var eng = App.eng, D = data(App), R = D.R, A = D.A;
      var hl = headline(App, D);
      var sysRows = A.systems.map(function (S) {
        return '<tr class="grp"><th>' + U.esc(S.name) + '</th><td></td><td class=num>' + U.rateChip(S.rate || 0) + "</td><td class=num>" + U.pct(S.bestRate || 0) + "</td></tr>" +
          S.subsystems.map(function (g) {
            return '<tr><td class="ind">' + U.esc(g.name) + '</td><td class="mono small">' + U.esc(g.codes.join(", ")) + "</td><td class=num>" + U.pct(g.rate || 0) + "</td><td class=num>" + U.pct(g.bestRate || 0) + "</td></tr>";
          }).join("");
      }).join("");
      var mvRows = D.moves.slice(0, 12).map(function (lv) {
        return '<tr><td><button class="linkish" data-open="' + U.esc(lv.id) + '">' + U.esc(lv.name) + '</button><div class="muted tiny">' + U.esc((eng.SYSTEM_LABELS[lv.system] || lv.system) + (lv.subsystem ? " · " + lv.subsystem : "")) + "</div></td>" +
          '<td class="mono small">' + U.esc(lv.code.code) + "</td><td>" + U.esc(lv.originName) + " " + U.rateChip(lv.rate, lv.domestic) + "</td><td>" + U.esc(lv.best.name) + " " + U.rateChip(lv.best.rate, lv.best.domestic) +
          (lv.best.pref ? ' <span class="muted tiny">' + U.esc(lv.best.pref) + "</span>" : "") + (altText(lv, 3) ? '<div class="muted tiny">also ' + U.esc(altText(lv, 3)) + "</div>" : "") + "</td>" +
          "<td class=num><b>−" + pts(lv.gain) + '</b></td><td><button class="btn sm" data-mv="' + U.esc(lv.id) + '" data-to="' + U.esc(lv.best.origin) + '">Move</button></td></tr>';
      }).join("");
      var mkRows = R.markets.map(function (x) {
        var fail = x.vehicle.roo.filter(function (r) { return !r.met; });
        return '<tr><td><button class="linkish" data-veh="' + x.code + '">' + U.esc(x.name) + "</button></td><td>" +
          (x.blocked ? U.chip("critical", "Blocked") : x.vehicle.domestic ? U.chip("local", "Domestic") : U.rateChip(x.vehicle.totalRate)) + "</td><td>" + U.esc(x.vehicle.pref || (x.vehicle.domestic ? "–" : "MFN")) +
          (fail.length ? '<div class="muted tiny">' + U.esc(fail.map(function (r) { return r.agreement + " not met"; }).join(", ")) + "</div>" : "") + "</td></tr>";
      }).join("");
      var flags = R.flags.map(function (f) {
        return '<li class="flag sev-' + f.severity + '"><div>' + U.sevChip(f.severity) + " <b>" + U.esc(f.title) + "</b>" + (f.date ? ' <span class="muted small">' + U.esc(U.fmtDate(f.date)) + "</span>" : "") + "</div>" +
          '<div class="small">' + U.esc(f.detail) + "</div>" + (f.action ? '<div class="small"><b>Action:</b> ' + U.esc(f.action) + "</div>" : "") +
          (f.parts && f.parts.length ? '<div class="muted tiny">Parts: ' + U.esc(f.parts.slice(0, 8).join(", ")) + (f.parts.length > 8 ? "…" : "") + "</div>" : "") + "</li>";
      }).join("");
      el.innerHTML =
        '<section class="card brief">' +
          '<div class="card-head"><div><h2>Sourcing report</h2><p class="muted">Generated from the current program, parts list and ' + U.esc(eng.meta.label) + ". Rates are % of customs value. Export it for sourcing reviews and supplier negotiations.</p></div>" +
          '<div class="row-actions"><button class="btn primary" id="br-copy">' + U.icon("copy", 16) + ' Copy brief</button><button class="btn ghost" data-save id="br-pdf">' + U.icon("download", 16) + ' PDF</button><button class="btn ghost" data-save id="br-xlsx">' + U.icon("download", 16) + ' Excel</button><button class="btn ghost" id="br-md">' + U.icon("download", 16) + ' Markdown</button><button class="btn ghost" id="br-json">' + U.icon("download", 16) + " JSON</button></div></div>" +
          '<div class="bottom-line"><h3>Bottom line</h3><ul>' + hl.map(function (s) { return "<li>" + U.esc(s) + "</li>"; }).join("") + "</ul></div>" +
          plantsHtml(App) +
          '<h3>Tariff by system and subsystem</h3><div class="tbl-wrap"><table class="tbl compact brief-sys"><thead><tr><th>System / subsystem</th><th>Tariff codes (' + U.esc(A.assemblyName) + ')</th><th class=num>Today</th><th class=num>At lowest-tariff supplier countries</th></tr></thead><tbody>' + sysRows + "</tbody></table></div>" +
          "<h3>Parts with the largest tariff reduction available</h3>" + (mvRows ? '<p class="muted small">Ranked by tariff points saved, weighted by part value. Candidates are each part\'s realistic supply countries; the rate assumes the supplier certifies origin where an agreement applies.</p><div class="tbl-wrap"><table class="tbl wide-tbl"><thead><tr><th>Part</th><th>Tariff code</th><th>Today</th><th>Lowest-tariff country</th><th class=num>Saving</th><th></th></tr></thead><tbody>' + mvRows + "</tbody></table></div>" : '<p class="muted">Every part already comes from the lowest-tariff country that makes it.</p>') +
          '<h3>Vehicle duty by market</h3><div class="tbl-wrap"><table class="tbl wide-tbl"><thead><tr><th>Market</th><th>Vehicle duty</th><th>Preference</th></tr></thead><tbody>' + mkRows + "</tbody></table></div>" +
          '<h3>Where to assemble</h3><div class="tbl-wrap"><table class="tbl compact wide-tbl"><thead><tr><th>#</th><th>Assembly (same suppliers)</th><th class=num>Parts tariff</th><th>Vehicle duty by market</th><th>Assembly (regional supply base)</th><th class=num>Parts tariff</th></tr></thead><tbody>' +
            D.asm.slice(0, 8).map(function (a, i) {
              var b = D.asmRemap[i] || {};
              return "<tr" + (a.current ? ' class="cur"' : "") + "><td>" + (i + 1) + "</td><td>" + U.esc(a.name) + (a.blocked ? " " + U.chip("critical", "Blocked") : "") + "</td><td class=num>" + U.pct(a.partsRate) + '</td><td class="mk-cell">' +
                a.markets.map(function (x) { return '<span class="mk-duty"><b>' + U.esc(x.code) + "</b> " + U.esc(mkText(x)) + "</span>"; }).join("") + "</td><td>" + U.esc(b.name || "") + (b.blocked ? " " + U.chip("critical", "Blocked") : "") + "</td><td class=num>" + (b.partsRate !== undefined ? U.pct(b.partsRate) : "") + "</td></tr>";
            }).join("") + "</tbody></table></div>" +
          '<h3>Risks and actions</h3><ul class="flags">' + flags + "</ul>" +
          '<p class="muted small">Planning estimate. Confirm classification, origin and rates with a licensed customs broker before filing. Rates marked verify or in litigation can change; see Data & sources.</p>' +
        "</section>";
      var md = null;
      function getMd() { return md || (md = markdown(App, D)); }
      U.$("#br-copy", el).onclick = function () { U.copyText(getMd()); };
      U.$("#br-md", el).onclick = function () { U.download("tariff-brief-" + fileStem(App) + ".md", getMd(), "text/markdown"); };
      U.$("#br-pdf", el).onclick = function () {
        var bytes;
        try { bytes = pdfBrief(App, D); } catch (e) { U.toast("Could not build the PDF: " + e.message, "warn"); return; }
        U.download("tariff-brief-" + fileStem(App) + ".pdf", bytes, "application/pdf");
      };
      U.$("#br-xlsx", el).onclick = function () {
        var bytes;
        try { bytes = workbook(App, D); } catch (e) { U.toast("Could not build the workbook: " + e.message, "warn"); return; }
        U.download("tariff-brief-" + fileStem(App) + ".xlsx", bytes, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      };
      U.$("#br-json", el).onclick = function () {
        var P = App.state.program;
        var PJ = plantsData(App);
        var out = { snapshot: eng.meta, plants: PJ ? { plant1: PJ.p1.country, plant2: PJ.p2.country, sourcing2: P.plant2_sourcing || "same",
            routes: PJ.routes.map(function (r) { return { market: r.code, built_in: r.built, from: [r.a, r.b].map(function (x) { return x ? { plant: x.plantCode, total_pct_of_value: x.totalPctOfValue, car_duty_pct: x.vehicleRate,
              parts_duty_kept_pct_of_value: x.partsPctOfValue, parts_duty_refunded_pct: x.refundPct, refund_rule: x.refundRule, preference: x.pref, blocked: x.blocked } : null; }) }; }),
            lines: PJ.N.lines.map(function (pl) { return { id: pl.id, plant1: { origin: pl.p1.origin, code: pl.p1.code.code, tariff_pct: pl.p1.rate }, plant2: pl.p2 ? { origin: pl.p2.origin, code: pl.p2.code.code, tariff_pct: pl.p2.rate } : null,
              routes: Object.keys(pl.routes).reduce(function (o, k) { o[k] = pl.routes[k].map(function (r) { return r ? { total_pct: r.total, part_pct: r.rate, refund_pts: r.refundPts, car_duty_pct: r.vehicleRate } : null; }); return o; }, {}) }; }) } : null,
          program: { name: P.name, assembly: P.assembly, plant2: P.plant2 || "", markets: P.markets.map(function (x) { return { code: x.code, plant: x.plant || 1 }; }), vehicle: { vtype: P.vehicle.vtype, vclass: P.vehicle.vclass, kwh: P.vehicle.kwh, chemistry: P.vehicle.chemistry, oem: P.vehicle.oem }, sop_year: P.sop_year, eval_date: P.eval_date },
          overall: { rate: A.overall.rate, bestRate: A.overall.bestRate, parts: A.overall.count, withLowerTariffCountry: A.overall.withGain },
          systems: A.systems.map(function (S) { return { id: S.id, name: S.name, rate: S.rate, bestRate: S.bestRate, subsystems: S.subsystems.map(function (g) { return { name: g.name, codes: g.codes, rate: g.rate, bestRate: g.bestRate }; }) }; }),
          markets: A.markets.map(function (x) { return { code: x.code, name: x.name, vehicleRate: x.rate, pref: x.pref, domestic: x.domestic, blocked: x.blocked }; }),
          lines: A.lines.map(function (lv) { return { id: lv.id, name: lv.name, system: lv.system, subsystem: lv.subsystem, hs: lv.hs, importCode: lv.code.code, codeScheme: lv.code.scheme, hs6: lv.codes.hs6, origin: lv.origin, rate: lv.rate, pref: lv.pref,
            layers: lv.layers.map(function (L) { return { id: L.id, add: L.add }; }), lowestTariffOrigin: lv.best.origin, lowestTariffRate: lv.bestRate }; }),
          flags: R.flags };
        U.download("tariff-results-" + eng.meta.snapshot_id + ".json", JSON.stringify(out, null, 1), "application/json");
      };
      U.$all("[data-veh]", el).forEach(function (b) { b.onclick = function () { App.openVehicle(b.getAttribute("data-veh")); }; });
      U.$all("[data-open]", el).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-open")); }; });
      U.$all("[data-mv]", el).forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute("data-mv"), to = b.getAttribute("data-to");
          App.update(function (s) { s.bom.forEach(function (l) { if (l.id === id) { l.origin = to; l.mode = App.eng.defaultMode(to, s.program.assembly, l.mode); } }); });
          U.toast("Moved to " + eng.countryName(to));
        };
      });
    }
  };
  EVTN.views.brief.markdown = function (App) { return markdown(App, data(App)); };
})();
