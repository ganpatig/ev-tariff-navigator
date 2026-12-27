/* App shell: the tariff data in use and the refresh button, state, recompute, menu, top bar, the company line, routing,
   first-visit setup, drawers (rate breakdown, vehicle duty, alerts, audit trail, about). */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  var U = EVTN.util;
  // v2 adds the company and factories. A program saved by an earlier version is not carried over: every visitor starts
  // from the company picker.
  var STORE_KEY = "evtn.state.v2", CHECK_KEY = "evtn.check.v1";
  var FIRST_DATA = "2026-12-22";   // the data date of the programs that were saved before they carried one
  // The menu. The pages of one section are tabs on it; every page keeps its own address (#bom).
  var SECTIONS = [
    { label: "Overview", icon: "home", pages: [["overview", "Overview"]] },
    { label: "Find a part", icon: "search", pages: [["finder", "Parts"], ["explorer", "Tariff codes"]] },
    { label: "My parts", icon: "list", pages: [["bom", "Parts list"], ["systems", "Vehicle systems (3D)"]] },
    { label: "Factories & markets", icon: "factory", pages: [["factories", "Company & factories"], ["plants", "Routes to market"], ["setup", "Vehicle & assumptions"]] },
    { label: "What-if", icon: "sliders", pages: [["scenarios", "What-if"]] },
    { label: "Report", icon: "file", pages: [["brief", "Report"]] },
    { label: "Rules & updates", icon: "flag", pages: [["updates", "What's new"], ["roadmap", "Dates & roadmap"], ["sources", "Data & sources"]] }
  ];
  var ROUTES = [];
  SECTIONS.forEach(function (s) { s.pages.forEach(function (p) { ROUTES.push({ id: p[0], label: p[1], section: s }); }); });
  // Pages that do not depend on the company line, or have the same choices themselves.
  var NO_CTX = { factories: 1, explorer: 1, updates: 1, sources: 1 };
  var SEGS = [
    { key: "mfn", label: "MFN / general duty", cls: "s1", cats: ["MFN"] },
    { key: "s232", label: "Section 232", cls: "s2", cats: ["s232_auto", "s232_auto_cert", "s232_metal"] },
    { key: "s301", label: "Section 301 (China/Brazil)", cls: "s3", cats: ["s301_cn", "s301_br"] },
    { key: "fl301", label: "Forced-labor 301", cls: "s4", cats: ["fl301"] },
    { key: "trade", label: "AD/CVD, surtaxes, counter-tariffs", cls: "s5", cats: ["adcvd", "cvd", "s338_ca", "surtax", "counter", "retaliation"] },
    { key: "other", label: "Fees, CBAM, import tax, what-if", cls: "s6", cats: ["fees", "cbam", "import_tax", "hypothetical"] }
  ];

  var App = (EVTN.app = { SEGS: SEGS });

  // A duty layer in two or three words, for table cells.
  var LAYER_SHORT = { "US-232-AUTO-VEH": "Section 232 cars", "US-232-AUTO-PARTS": "Section 232 car parts", "US-232-AUTO-CERT": "Section 232 certified part", "US-232-METALS": "Section 232 metals",
    "US-301-CN": "Section 301 China", "US-FL301": "Section 301 forced labor", "US-301-BR": "Section 301 Brazil" };
  App.layerShort = function (L) { return LAYER_SHORT[L.id] || L.label.split(" – ")[0].split(" (")[0]; };

  App.segValues = function (catMap) {
    var v = {};
    SEGS.forEach(function (g) { v[g.key] = g.cats.reduce(function (s, c) { return s + Math.max(0, catMap[c] || 0); }, 0); });
    return v;
  };
  /* The average tariff of some lines and the duties it is made of; best: as if each part came from the lowest-tariff
     country that makes it. Weighted by part value, like every average here. */
  App.split = function (lines, best) {
    var any = lines.some(function (lv) { return lv.weight > 0; }), w = 0, out = { values: {}, total: 0 };
    SEGS.forEach(function (g) { out.values[g.key] = 0; });
    lines.forEach(function (lv) {
      var x = best ? lv.best : lv, k = any ? lv.weight : 1, rest = x.rate;
      w += k; out.total += k * x.rate;
      x.layers.forEach(function (L) {
        var g = SEGS.filter(function (s) { return s.cats.indexOf(L.category) >= 0; })[0] || SEGS[SEGS.length - 1];
        out.values[g.key] += k * L.add; rest -= L.add;
      });
      out.values.mfn += k * Math.max(0, rest);
    });
    if (w > 0) { out.total /= w; SEGS.forEach(function (g) { out.values[g.key] /= w; }); }
    return out;
  };
  function routeOf(id) { return ROUTES.filter(function (r) { return r.id === id; })[0] || null; }

  /* ------------------------------------------------------------------ start */
  App.init = function (snapshot, hotData) {
    var hot = hotData || {}, saved = hot.state || U.store.get(STORE_KEY), later = null;
    var fresh = !(saved && saved.program && saved.bom);
    App.own = snapshot;       // the data this copy came with, reviewed by a person
    App.lastCheck = U.store.get(CHECK_KEY);
    if (App.lastCheck) App.lastCheck.earlier = true;      // from an earlier visit: no news, and an old failure is no warning
    App.ui = hot.ui || { route: "overview" };
    if (!routeOf(App.ui.route)) App.ui.route = "overview";
    if (location.hash) readAddress();
    function begin(rec) {
      App.later = rec;
      setData(rec ? rec.snapshot : snapshot);
      // A first visit starts from a neutral program (one plant in the US, no company) and opens the company picker.
      App.state = migrate(fresh ? App.eng.defaultState() : saved);
      App.recompute();
      App.render();
    }
    U.initTooltip();
    buildShell();
    // A reading the refresh button brought earlier. If anything is wrong with it, the app opens with its own data.
    try { later = EVTN.updates.kept(U.store, snapshot); if (later) begin(later); }
    catch (e) { later = null; EVTN.updates.drop(U.store); }
    if (!later) begin(null);
    if (fresh && !hot.ui) EVTN.onboard.open(App, 1, { auto: true });
    U.downloadsCap();   // resolve the host's save capability early; hides binary exports where saving is unavailable
    window.addEventListener("hashchange", function () { if ((location.hash || "#overview") !== address() && readAddress()) { App.closeDrawer(); App.render(); } });
    var lastW = window.innerWidth;
    window.addEventListener("resize", U.debounce(function () { if (Math.abs(window.innerWidth - lastW) < 8) return; lastW = window.innerWidth; App.render(); }, 200));
    if (window.claude && window.claude.hot && typeof window.claude.hot.snapshot === "function") {
      window.claude.hot.snapshot(function () { return { state: App.state, ui: App.ui }; });
    }
    // Markdown export of the page: the BOM table hands over every line, even when its filters hide some.
    window.addEventListener("claude:export", function (e) {
      try {
        if (!document.querySelector("table.bom")) return;
        e.detail.setRows("table.bom", App.analysis.lines.map(function (lv) {
          return { "Part": lv.name, "EV system": App.eng.SYSTEM_LABELS[lv.system] || lv.system, "Subsystem": lv.subsystem || "",
            "Tariff code": lv.code.code + " (" + lv.code.scheme + ")", "HS 6-digit": lv.codes.hs6, "Origin": lv.originName,
            "Tariff today": U.pct(lv.rate) + (lv.pref ? " (" + lv.pref + ")" : ""),
            "Lowest-tariff origin": lv.best.name + " " + U.pct(lv.best.rate) + (lv.best.pref ? " (" + lv.best.pref + ")" : "") };
        }));
      } catch (err) { /* ignore */ }
    });
  };

  function migrate(s) {
    var d = App.eng.defaultState(), P = s.program, day = App.eng.meta.pulled_at;
    P.options = Object.assign(d.program.options, P.options || {});
    P.vehicle = Object.assign(d.program.vehicle, P.vehicle || {});
    s.scenarios = s.scenarios || [];
    s.shocks = s.shocks || [];
    s.bom.forEach(function (l) { l.flags = l.flags || {}; l.tags = l.tags || []; l.hs = App.eng.currentCode(l.hs); });  // corrected HS codes
    P.company = App.companies.get(P.company) ? P.company : "";
    P.factory1 = P.factory1 || ""; P.factory2 = P.factory2 || "";
    // "Tariffs in force on" goes with the data, unless the user picked a date of their own.
    if (!P.eval_date || P.eval_date === (P.data_date || FIRST_DATA)) P.eval_date = day;
    P.data_date = day;
    // A plan saved with other data can name a factory country whose part tariffs are not in this one: never show those as 0%.
    var build = App.eng.assemblyCountries().map(function (c) { return c.code; });
    if (build.indexOf(P.assembly) < 0) { P.assembly = d.program.assembly; P.factory1 = ""; }
    if (build.indexOf(P.plant2) < 0 || P.plant2 === P.assembly) { P.plant2 = ""; P.factory2 = ""; }
    s.scenarios = s.scenarios.filter(function (sc) { return !sc.assembly || build.indexOf(sc.assembly) >= 0; });
    return s;
  }

  App.recompute = function () {
    App.result = App.eng.runProgram(App.state);
    App.analysis = App.src.analyse(App.state, App.result);
    App.network = App.plants.analyse(App.state, App.result, App.analysis, function (no) { return App.companies.label(App.state, no); });
    App._cache = {};
  };
  App.cached = function (key, fn) {
    App._cache = App._cache || {};
    if (!(key in App._cache)) App._cache[key] = fn();
    return App._cache[key];
  };
  App.save = function () { U.store.set(STORE_KEY, App.state); };

  /* ------------------------------------------------------------------ the tariff data in use, and the refresh button */
  function setData(snapshot) {
    App.eng = TariffEngine.create(snapshot);
    App.src = EVTN.sourcing.create(App.eng);
    App.plants = EVTN.plants.create(App.eng, App.src);
    App.companies = EVTN.companies.create(App.eng, App.src);
    App.finder = EVTN.finder.create(App.eng);
    App.strat = null; App._changes = null;
  }
  /* Use other data: rec = { saved_at, from: "feed" | "file", snapshot, sched }, or null for the data this copy came with.
     Returns false when the browser does not keep it: then it lasts until the page is closed. */
  App.useData = function (rec) {
    var prev = App.later, kept = true;
    function keep(r) { if (r) return EVTN.updates.keep(U.store, r); EVTN.updates.drop(U.store); return true; }
    function put(r) { App.later = r; setData(r ? r.snapshot : App.own); App.state = migrate(App.state); App.recompute(); }
    kept = keep(rec);
    try { put(rec); }
    catch (e) { keep(prev); put(prev); throw e; }       // data this version cannot use: back to what worked
    App.save();
    return kept;
  };
  function meta(name) { var m = document.querySelector('meta[name="' + name + '"]'); return m ? m.getAttribute("content") || "" : ""; }
  /* Where the project puts its daily reading of the tariffs (set when the site or a release is built). */
  App.feed = function () { var v = meta("evtn:feed"); try { return v ? new URL(v, document.baseURI).href : ""; } catch (e) { return ""; } };
  function sha256() {
    var s = window.crypto && window.crypto.subtle;
    return s ? function (buf) {
      return s.digest("SHA-256", buf).then(function (h) { return Array.prototype.map.call(new Uint8Array(h), function (b) { return ("0" + b.toString(16)).slice(-2); }).join(""); });
    } : null;
  }
  /* One press of the refresh button: the only moment the app goes online. */
  App.refresh = function () {
    if (App.checking) return App.checking;
    var L = App.later, now = new Date().toISOString();
    App.checking = Promise.resolve().then(function () {
      return EVTN.updates.check({ fetch: function (u, o) { return window.fetch(u, o); }, feed: App.feed(), data: App.eng.snapshot, now: now, digest: sha256(), sched: L && L.sched });
    }).catch(function (e) {
      return { checked_at: now, latest: null, snapshot: null, docs: null, problems: [{ what: "data", id: "bad", detail: (e && e.message) || "" }] };
    }).then(function (r) {
      var last = { checked_at: r.checked_at, latest: r.latest, docs: r.docs || (App.lastCheck && App.lastCheck.docs) || null, problems: r.problems, got: false, kept: true };
      if (r.snapshot) try {
        last.kept = App.useData({ saved_at: r.checked_at, from: "feed", snapshot: r.snapshot, sched: r.snapshot.meta.file && L ? L.sched : undefined });
        last.got = true;
      } catch (e) { last.problems.push({ what: "data", id: "bad", detail: e.message || "" }); }
      App.checking = null;
      App.lastCheck = last;
      U.store.set(CHECK_KEY, last);
      App.render();
      return last;
    });
    drawRefresh();
    return App.checking;
  };
  App.openUpdates = function () { EVTN.views.updates.open(App); };
  /* The day each official tariff was last read, and the oldest of them: that is how recent the figures are as a whole. */
  App.READ = [["SRC-USITC-HTS", "United States", "us"], ["SRC-UKGT", "United Kingdom", "uk"], ["SRC-EU-XI", "European Union", "eu"]];
  App.asOf = function () {
    return App.READ.map(function (x) { return EVTN.updates.readOn(App.eng.snapshot, x[0]); }).filter(Boolean).sort()[0] || App.eng.meta.pulled_at;
  };
  /* Calendar days on the user's own clock: something read today is 0 days old, wherever they are. */
  App.daysOld = function (day, now) {
    var d = new Date(now || Date.now());
    return Math.max(0, Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.parse(day)) / 864e5));
  };
  /* What differs from the data this copy came with, and the same for the user's own parts. */
  App.changes = function () {
    if (!App.later) return [];
    return App._changes || (App._changes = EVTN.updates.compare(App.own, App.eng.snapshot));
  };
  App.impact = function () {
    return App.cached("impact", function () {
      var eng = TariffEngine.create(App.own), src = EVTN.sourcing.create(eng), st = JSON.parse(JSON.stringify(App.state));
      if (st.program.eval_date === App.eng.meta.pulled_at) st.program.eval_date = App.own.meta.pulled_at;
      return EVTN.updates.impact(src.analyse(st, eng.runProgram(st)), App.analysis);
    });
  };

  /* What the data build read from official tariff services and schedules (meta.refresh, written by the pipeline). */
  var READ = [["us", "US", "US"], ["uk", "UK", "UK"], ["eu", "EU", "EU"], ["ca", "CA", "Canada"], ["mx", "MX", "Mexico"], ["jp", "JP", "Japan"], ["cn", "CN", "China"]];
  App.liveSummary = function (m) {
    var r = m.refresh;
    if (!r) return "";
    var c = r.connectors || {}, L = r.live_lines || {}, n = m.counts.hs_lines, parts = [];
    var got = READ.filter(function (x) { return c[x[0]]; });
    if (got.length) parts.push("official part tariffs for " + got.map(function (x) { return x[2] + (L[x[1]] < n ? " (" + L[x[1]] + " of " + n + " lines)" : ""); }).join(", "));
    if (c.fr) parts.push("Federal Register: " + c.fr.documents + " new notices since " + U.fmtDate(c.fr.since));
    return U.esc(String(r.refreshed_at || "").replace("T", " ").replace(/:\d\dZ$/, " UTC")) + " · " + parts.map(U.esc).join(" · ");
  };
  function liveSection(m) {
    var r = m.refresh;
    if (!r) return "";
    var c = r.connectors || {}, errs = r.error_list || [];
    var eds = READ.filter(function (x) { return c[x[0]] && c[x[0]].edition; }).map(function (x) { return x[2] + ": " + c[x[0]].edition; });
    return "<h3>Read from official tariffs</h3><p>" + App.liveSummary(m) + "</p>" +
      '<p class="muted small">US, UK and EU rates come from the official tariff services; Canada, Mexico, Japan and China from their published schedules' + (eds.length ? " (" + U.esc(eds.join("; ")) + ")" : "") + ". Türkiye applies the EU rate. " + U.esc(App.gapText()) + "</p>" +
      (errs.length ? "<details><summary>" + errs.length + (errs.length === 1 ? " note" : " notes") + " from the read</summary><ul class=\"small\">" + errs.map(function (e) { return "<li>" + U.esc(e) + "</li>"; }).join("") + "</ul></details>" : "");
  }
  /* The countries whose full part tariff is not in this data version, and what is used instead. */
  App.and = function (a) { return a.length > 1 ? a.slice(0, -1).join(", ") + " and " + a[a.length - 1] : a[0] || ""; };
  App.gapText = function () {
    var T = App.eng.territories, std = [], none = [];
    Object.keys(T).forEach(function (k) { if (T[k].parts_data === "standard") std.push(T[k].name); else if (T[k].parts_data === "none" && T[k].parts_note) none.push(T[k].name); });
    std.sort(); none.sort();
    var and = App.and;
    return (std.length ? and(std) + (std.length > 1 ? " use their" : " uses its") + " standard rate for every part (estimate). " : "") +
      (none.length ? and(none) + (none.length > 1 ? " have" : " has") + " no open tariff file, so " + (none.length > 1 ? "they" : "it") + " can be a supplier country or a market here, not a factory." : "");
  };
  /* "the United States", but "Mexico" and "Factory ZERO (US)". */
  App.the = function (name) { return /^(United|European Union|Netherlands|Philippines|Czech Republic)/.test(name) ? "the " + name : name; };
  /* What a column about parts into the second factory is headed with: its country, which is what decides the tariff. */
  App.second = function () { var p = App.network.plants; return p[0].country === p[1].country ? p[1].name : p[1].countryName; };
  /* Whose parts list the figures rest on. A list that came from the user's own file is marked own_bom. */
  App.listNote = function () {
    var own = App.state.program.own_bom;
    return '<p class="list-note">' + U.icon("info", 15) + "<span>" + (own ? "These figures use your own parts list." :
      "These figures use a <b>typical EV parts list</b> with typical supplier countries, not any company's own data. ") + (own ? "" : '<button class="link" data-own>Use your own parts list</button>') + "</span></p>";
  };
  App.wireListNote = function (el) {
    var b = U.$("[data-own]", el);
    if (b) b.onclick = function () { if (App.ui.route !== "bom") App.go("bom"); EVTN.views.bom.files(App); };
  };
  /* The project's home page and where errors are reported (both set when the site or a release is built). */
  App.home = function () { return meta("evtn:home"); };
  App.issues = function () { return meta("evtn:issues"); };
  App.ageNote = function (now) {
    var day = App.asOf(), days = App.daysOld(day, now);
    if (!(days > 60)) return "";
    return '<p class="note warn">These tariffs are from ' + U.esc(U.fmtDate(day)) + ", " + days + " days ago, and tariffs change often. " + '<button class="link" data-refresh>Refresh tariffs</button></p>';
  };
  App.update = function (mutator, opts) {
    mutator(App.state);
    App.save();
    App.recompute();
    if (!opts || opts.render !== false) App.render();
    else renderChrome();
  };
  /* Replace the whole program (company and factory changes build a new state). */
  App.setState = function (st, msg) {
    delete st._changed;
    App.state = st;
    App.save(); App.recompute(); App.render();
    if (msg) U.toast(msg);
  };
  App.reset = function () {
    App.state = migrate(App.eng.defaultState());
    App.save(); App.recompute(); App.go("overview");
    EVTN.onboard.open(App);
  };

  /* ------------------------------------------------------------------ pages and their addresses */
  /* #bom, and for the two look-ups what is on screen: #finder/choke, #explorer/8507.60.0010. A link to them can be sent on. */
  function address() {
    var r = App.ui.route, x = r === "finder" ? (App.ui.finder || {}).q : r === "explorer" ? (App.ui.ex || {}).hs : "";
    return "#" + r + (x ? "/" + encodeURIComponent(x) : "");
  }
  function readAddress() {
    var h = (location.hash || "#overview").slice(1), i = h.indexOf("/"), id = i < 0 ? h : h.slice(0, i), x = "";
    if (!routeOf(id)) return false;
    try { x = i < 0 ? "" : decodeURIComponent(h.slice(i + 1)); } catch (e) { x = ""; }
    App.ui.route = id;
    if (id === "finder") App.ui.finder = { q: x };
    if (id === "explorer" && x) App.ui.ex = Object.assign(App.ui.ex || {}, { hs: x });
    return true;
  }
  /* A new page is a step the browser's Back button can undo; a change on the page is not. */
  function writeAddress(step) {
    var a = address();
    if (location.hash === a || (!location.hash && a === "#overview")) return;
    try { history[step ? "pushState" : "replaceState"](null, "", a); } catch (e) { /* a page inside another page */ }
  }
  App.saveAddress = function () { writeAddress(false); };
  App.go = function (route) {
    App.ui.route = route;
    App.ui.navOpen = false;
    writeAddress(true);
    App.render();
    window.scrollTo(0, 0);
    // A page that is a search starts in its field, except on a touch screen, where that would open the keyboard.
    var q = window.matchMedia && window.matchMedia("(pointer: fine)").matches && U.$("#view [data-focus]");
    (q || U.$("#view")).focus({ preventScroll: true });
  };
  /* Look a part up on the Find a part page. */
  App.look = function (text) { App.ui.finder = { q: text }; App.go("finder"); };

  /* ------------------------------------------------------------------ company and factory context */
  function opt(v, label, sel, disabled) {
    return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + (disabled ? " disabled" : "") + ">" + U.esc(label) + "</option>";
  }
  App.opt = opt;
  App.companyOptions = function (sel) {
    return opt("", "No company chosen", sel) + App.companies.list().map(function (c) { return opt(c.id, c.name, sel); }).join("");
  };
  /* The value a factory select shows: a plant id, or "country:XX" for a country without a named factory. */
  App.factoryKey = function (which) {
    var P = App.state.program, f = App.companies.factoryOf(App.state, which);
    if (which === 2) return P.plant2 ? (f ? f.id : "country:" + P.plant2) : "";
    return f ? f.id : "country:" + P.assembly;
  };
  /* Options for the main (1) or comparison (2) factory: the company's vehicle plants by country, then any country.
     pick: { company, sel, main } for a choice that is not made yet (the first-visit dialog); main = the main factory's country. */
  App.factoryOptions = function (which, pick) {
    var P = App.state.program, p = pick || { company: P.company, sel: App.factoryKey(which), main: P.assembly };
    var eng = App.eng, co = App.companies, c = co.get(p.company), block = which === 2 ? p.main : null, html = which === 2 ? opt("", "None", p.sel) : "";
    if (c) {
      c.countries.forEach(function (cc) {
        var ps = c.vehiclePlants.filter(function (x) { return x.country === cc && co.canAssemble(x); });
        if (!ps.length) return;
        html += '<optgroup label="' + U.esc(c.name + " in " + eng.countryName(cc)) + '">' + ps.map(function (x) {
          return opt(x.id, x.name + (x.status !== "operating" ? " (" + co.STATUS_LABEL[x.status].toLowerCase() + ")" : ""), p.sel, cc === block);
        }).join("") + "</optgroup>";
      });
    }
    html += '<optgroup label="' + (c ? "Another location" : "Any location") + '">' + eng.assemblyCountries().slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (x) {
      return opt("country:" + x.code, (c ? "A new site in " : "") + x.name, p.sel, x.code === block);
    }).join("") + "</optgroup>";
    return html;
  };
  App.setFactory = function (which, key) {
    var before = App.state.program;
    var st = App.companies.setFactory(App.state, which, key);
    var msg = which === 2 ? (st.program.plant2 ? "Comparing with " + App.companies.label(st, 2) : "No comparison factory") :
      "Main factory: " + App.companies.label(st, 1) + (st.program.assembly !== before.assembly ? ". Every part keeps its supplier country; parts made next to the old factory now ship from " + App.eng.countryName(before.assembly) + "." : "");
    App.setState(st, msg);
  };
  App.setCompany = function (id) {
    var st = App.companies.apply(App.state, id);
    var c = App.companies.get(id);
    App.setState(st, c ? c.name + ": factories and markets set from its public plant list. Change them any time." : "No company chosen");
  };

  /* ------------------------------------------------------------------ looking parts up */
  App.MIX = ["CN", "MX", "DE", "JP", "KR", "IN"];     // for a bare tariff line, which has no usual supplier countries of its own
  /* A part's tariff into a plant country from each of its usual supplier countries, lowest first. */
  App.usual = function (it, plant) {
    return App.finder.rates(it.kind === "line" ? { hs: it.hs, origins: App.MIX } : it, plant, null, App.state.program.options);
  };
  App.lowest = function (list) { return list.filter(function (r) { return !r.domestic; })[0] || list[0] || null; };
  /* Why a part was found, where its own name does not show it: called "BECM" at Ford, also called "choke". */
  App.hitNote = function (m) {
    var w = m.why || "", own = App.state.program.company, n = (m.who || []).length;
    var who = (m.who || []).slice().sort(function (a, b) { return (b === own) - (a === own) || (App.finder.companyName(a) < App.finder.companyName(b) ? -1 : 1); }).map(App.finder.companyName);
    if (/^(name|tariff code|every word|some of the words|tariff description)$/.test(w)) w = "";
    w = w.replace(/^called (.+) at (.+)$/, "called \u201c$1\u201d at $2").replace(/^(also called|brand name) (.+)$/, "$1 \u201c$2\u201d").replace(/^same as (.+)$/, "matches \u201c$1\u201d");
    if (/^called/.test(w)) return w + (n > 1 ? " and others" : "");
    return w + (n ? (w ? ", used by " : "used by ") + (n > 3 ? who.slice(0, 3).join(", ") + " and " + (n - 3) + " more" : who.slice(0, -1).join(", ") + (n > 1 ? " and " : "") + who[n - 1]) : "");
  };
  /* One found part as a row: name and the name that matched, tariff code, lowest tariff into the main factory. */
  App.hitRow = function (m) {
    var it = m.item, note = App.hitNote(m), r = App.lowest(App.usual(it, App.state.program.assembly));
    return '<span class="hit-n"><b>' + U.esc(it.name) + "</b>" + '<span class="muted small">' + U.esc(note || (it.kind === "line" ? "Tariff line" : (App.eng.SYSTEM_LABELS[it.system] || it.system) + " · " + it.subsystem)) + "</span></span>" +
      '<span class="hit-c mono">' + U.esc(it.hs) + "</span>" + (r ? '<span class="hit-r">' + U.rateChip(r.rate, r.domestic) + "</span>" : "");
  };
  /* A search field that lists the closest parts while the user types. o.pick(item): one was chosen; o.all(text): Enter without
     a choice, or the last row. */
  App.suggest = function (input, o) {
    var box = document.createElement("div"), id = input.id + "-list", hits = [], at = -1;
    box.className = "sugg"; box.id = id; box.hidden = true;
    box.setAttribute("role", "listbox"); box.setAttribute("aria-label", "Closest parts");
    input.parentNode.appendChild(box);
    [["role", "combobox"], ["aria-autocomplete", "list"], ["aria-controls", id], ["aria-expanded", "false"], ["autocomplete", "off"]].forEach(function (a) { input.setAttribute(a[0], a[1]); });
    function close() { box.hidden = true; at = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); }
    function row(i, html, cls) { return '<div class="sugg-i' + cls + (i === at ? " on" : "") + '" role="option" id="' + id + "-" + i + '" data-i="' + i + '" aria-selected="' + (i === at) + '">' + html + "</div>"; }
    function draw() {
      box.innerHTML = hits.map(function (m, i) { return row(i, App.hitRow(m), ""); }).join("") + row(hits.length, "All results for \u201c" + U.esc(input.value.trim()) + "\u201d", " all");
      box.hidden = false;
      input.setAttribute("aria-expanded", "true");
      if (at >= 0) input.setAttribute("aria-activedescendant", id + "-" + at); else input.removeAttribute("aria-activedescendant");
    }
    function look() {
      var t = input.value.trim();
      if (t.length < 2 || document.activeElement !== input) { close(); return; }
      hits = App.finder.search(t, { limit: 7 }).slice(0, 7); at = -1;
      draw();
    }
    function choose(i) {
      var t = input.value.trim(), m = hits[i];
      close();
      if (m) o.pick(m.item); else if (t) o.all(t);
    }
    var soon = U.debounce(look, 120);
    input.oninput = soon;
    input.onfocus = function () { if (input.value.trim()) soon(); };
    input.onblur = function () { setTimeout(close, 150); };
    input.onkeydown = function (e) {
      var n = hits.length + 1;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        if (box.hidden) { look(); return; }
        at = e.key === "ArrowDown" ? (at + 1) % n : (at <= 0 ? n : at) - 1;
        draw();
      } else if (e.key === "Enter") { e.preventDefault(); choose(at); }
      else if (e.key === "Escape" && !box.hidden) { e.stopPropagation(); close(); }
    };
    box.onmousedown = function (e) { e.preventDefault(); };       // the field keeps the focus until the click is done
    box.onclick = function (e) { var t = e.target.closest("[data-i]"); if (t) choose(Number(t.getAttribute("data-i"))); };
  };
  /* The other names of a part: what each company calls it, every name with the page that shows it, then the names in general use and brand names. */
  App.namesBlock = function (it) {
    if (!it || it.kind === "line") return "";
    var names = it.aka.concat(it.names).filter(function (n, i, l) { return l.indexOf(n) === i; }), few = names.slice(0, 12), rest = names.slice(12);
    if (!it.by.length && !names.length && !it.brands.length) return "";
    var by = App.finder.byCompany(it, App.state.program.company), top = by.length > 10 ? 8 : by.length;
    function list(l, more) {
      return '<ul class="plain by' + (more ? ' more" hidden>' : '">') + l.map(function (c) {
        return "<li><b>" + U.esc(c.company) + "</b><ul>" + c.names.map(function (n) {
          return "<li>" + U.esc(n.name) + (n.url ? ' <a class="small" href="' + U.esc(n.url) + '" target="_blank" rel="noopener" aria-label="Source for ' + U.esc(n.name) + '">source</a>' : "") + "</li>";
        }).join("") + "</ul></li>";
      }).join("") + "</ul>";
    }
    return '<div class="names">' +
      (by.length ? "<h3>What companies call it</h3><div>" + list(by.slice(0, top)) + (by.length > top ? list(by.slice(top), true) + '<button class="link small" data-more>and ' + (by.length - top) + " more companies</button>" : "") + "</div>" : "") +
      (names.length ? "<h3>Also called</h3><p class=\"small\">" + U.esc(few.join(", ")) + (rest.length ? '<span class="more" hidden>, ' + U.esc(rest.join(", ")) + '</span> <button class="link" data-more>and ' + rest.length + " more</button>" : "") + "</p>" : "") +
      (it.brands.length ? '<p class="small"><span class="muted">Brand names:</span> ' + U.esc(it.brands.join(", ")) + "</p>" : "") + "</div>";
  };

  /* ------------------------------------------------------------------ shell */
  function buildShell() {
    var root = document.getElementById("app");
    root.innerHTML =
      '<a class="skip" href="#view">Skip to content</a>' +
      '<div class="shell" id="shell">' +
        '<aside class="side" id="side" aria-label="Main navigation"></aside>' +
        '<div class="side-scrim" id="side-scrim" hidden></div>' +
        '<div class="main">' +
          '<header class="topbar">' +
            '<button class="icon-btn menu-btn" id="menu-btn" aria-label="Open navigation" aria-expanded="false">' + U.icon("menu", 20) + "</button>" +
            '<h1 id="page-title"></h1>' +
            '<div class="top-search" id="top-search"><label class="sr-only" for="top-q">Find a part or tariff code</label>' + U.icon("search", 16) + '<input type="search" id="top-q" placeholder="Find a part: any name or tariff code"></div>' +
            '<div class="top-actions">' +
              '<button class="icon-btn top-find" id="top-find" aria-label="Find a part">' + U.icon("search", 20) + "</button>" +
              '<button class="refresh-btn" id="refresh-btn"></button>' +
            "</div>" +
          "</header>" +
          '<nav class="tabs" id="tabs" hidden></nav>' +
          '<div class="ctxbar" id="ctxbar"></div>' +
          '<main id="view" class="view" tabindex="-1"></main>' +
          '<footer class="foot" id="foot"></footer>' +
        "</div>" +
      "</div>" +
      '<div class="scrim" id="scrim" hidden></div>' +
      '<aside class="drawer" id="drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title" hidden><div class="drawer-in" id="drawer-in"></div></aside>' +
      '<div class="modal-wrap" id="modal" hidden></div>';
    U.$("#scrim").addEventListener("click", App.closeDrawer);
    U.$("#side-scrim").addEventListener("click", function () { App.ui.navOpen = false; renderSide(); });
    U.$("#menu-btn").onclick = function () { App.ui.navOpen = true; renderSide(); var f = U.$("#side .side-link.on") || U.$("#side .side-link"); if (f) f.focus(); };
    U.$("#top-find").onclick = function () { App.go("finder"); var q = U.$("#fd-q"); if (q) q.focus(); };
    U.$("#refresh-btn").onclick = App.openUpdates;
    var top = U.$("#top-q");
    App.suggest(top, { pick: function (it) { top.value = ""; EVTN.views.finder.open(App, it.key); }, all: function (t) { top.value = ""; App.look(t); } });
    document.addEventListener("keydown", function (e) {
      if (e.key === "/" && !/^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName) && !EVTN.onboard.isOpen() && U.$("#drawer").hidden) {
        var f = App.ui.route === "finder" ? U.$("#fd-q") : top;
        if (f && f.offsetWidth) { e.preventDefault(); f.focus(); }
        return;
      }
      if (e.key !== "Escape") return;
      if (EVTN.onboard && EVTN.onboard.isOpen()) { EVTN.onboard.close(); return; }
      if (App.ui.navOpen) { App.ui.navOpen = false; renderSide(); return; }
      App.closeDrawer();
    });
    // Three buttons that can stand anywhere: refresh the tariffs, look a name up, show the rest of a list.
    document.addEventListener("click", function (e) {
      var t = e.target.closest ? e.target.closest("[data-refresh],[data-look],[data-more]") : null;
      if (!t) return;
      if (t.hasAttribute("data-refresh")) App.openUpdates();
      else if (t.hasAttribute("data-look")) App.look(t.getAttribute("data-look"));
      else { var rest = U.$(".more", t.parentNode); rest.hidden = false; rest.tabIndex = -1; t.remove(); rest.focus({ preventScroll: true }); }
    });
    // Folded cards remember that they are open ("toggle" does not bubble, so it is caught on the way down).
    document.addEventListener("toggle", function (e) { var k = e.target.getAttribute && e.target.getAttribute("data-fold"); if (k) (App.ui.folds = App.ui.folds || {})[k] = e.target.open; }, true);
    var t = U.store.get("evtn.theme");
    if (t) document.documentElement.setAttribute("data-theme", t);
  }
  /* A card that stays closed until it is wanted. */
  App.fold = function (key, title, sub, body) {
    return '<details class="card fold" data-fold="' + key + '"' + ((App.ui.folds || {})[key] ? " open" : "") + "><summary><span><h2>" + title + "</h2>" + (sub ? '<span class="muted small">' + sub + "</span>" : "") + "</span>" + U.icon("chevron", 18) + "</summary>" +
      '<div class="fold-in">' + body + "</div></details>";
  };

  /* Draw something in a folded card once it is open: a chart needs its width. */
  App.whenOpen = function (el, key, draw) {
    var d = U.$('[data-fold="' + key + '"]', el), done = false;
    if (!d) return;
    function run() { if (d.open && !done) { done = true; draw(); } }
    d.addEventListener("toggle", run);
    run();
  };

  App.render = function () {
    writeAddress(false);
    renderChrome();
    var view = EVTN.views[App.ui.route] || EVTN.views.overview;
    var el = U.$("#view"), y = window.scrollY, had = document.activeElement;
    // The control that was used keeps the focus when the page is drawn again.
    var key = had && el.contains(had) ? had.getAttribute("data-keep") || (had.id && "#" + had.id) : "";
    el.innerHTML = "";
    el.className = "view view-" + App.ui.route;
    view.render(el, App);
    App.stackTables(el);
    if (key) {
      had = key.charAt(0) === "#" ? document.getElementById(key.slice(1)) : U.$all("[data-keep]", el).filter(function (n) { return n.getAttribute("data-keep") === key; })[0];
      if (had && el.contains(had)) had.focus({ preventScroll: true });
    }
    window.scrollTo(0, y);
    renderFooter();
  };
  // On a phone, wide tables turn into cards: each cell carries its column heading (.tbl.stack in app.css).
  App.stackTables = function (root) {
    U.$all(".tbl.bom, .tbl.finder, .tbl.plants-tbl, .tbl.cmp-tbl, .tbl.routes, .tbl.brief-sys, .tbl.breakdown, .tbl.origins, .tbl.src-tbl, .tbl.wide-tbl, .tbl.rates", root).forEach(function (t) {
      var heads = [], first = t.classList.contains("rates") ? 0 : 1; // the first column is the card's title, except in the rates strip
      U.$all("thead tr:last-child > *", t).forEach(function (h) { for (var i = 0; i < (h.colSpan || 1); i++) heads.push(h.textContent.trim()); });
      if (!heads.length) return;
      t.classList.add("stack");
      U.$all("tbody tr", t).forEach(function (tr) {
        var c = 0;
        Array.prototype.forEach.call(tr.children, function (cell) {
          if (cell.colSpan > 1) cell.classList.add("wide");
          else if (c >= first && heads[c]) cell.setAttribute("data-th", heads[c]);
          c += cell.colSpan || 1;
        });
      });
    });
  };
  function renderChrome() { renderSide(); renderTop(); renderCtx(); }
  App.renderChrome = renderChrome;

  function isDark() {
    var cur = document.documentElement.getAttribute("data-theme");
    return cur ? cur === "dark" : !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }
  function renderSide() {
    var side = U.$("#side"), sec = (routeOf(App.ui.route) || ROUTES[0]).section;
    side.innerHTML =
      '<div class="side-brand"><span class="mark" aria-hidden="true">' + U.icon("layers", 18) + '</span><span>EV Tariff Navigator</span>' +
        '<button class="icon-btn side-x" id="side-x" aria-label="Close navigation">' + U.icon("close", 18) + "</button></div>" +
      '<nav class="side-nav" aria-label="Sections">' + SECTIONS.map(function (s) {
        return '<a class="side-link' + (s === sec ? " on" : "") + '" href="#' + s.pages[0][0] + '" data-route="' + s.pages[0][0] + '"' + (s === sec ? ' aria-current="page"' : "") + ">" + U.icon(s.icon, 18) + "<span>" + U.esc(s.label) + "</span></a>";
      }).join("") + "</nav>" +
      '<div class="side-foot">' +
        '<button class="side-link" id="theme-btn">' + U.icon("theme", 18) + "<span>" + (isDark() ? "Light" : "Dark") + " colours</span></button>" +
        '<button class="side-link" id="about-btn">' + U.icon("info", 18) + "<span>About this tool</span></button>" +
      "</div>";
    U.$("#shell").classList.toggle("nav-open", !!App.ui.navOpen);
    U.$("#side-scrim").hidden = !App.ui.navOpen;
    U.$("#menu-btn").setAttribute("aria-expanded", String(!!App.ui.navOpen));
    U.$all("a.side-link", side).forEach(function (a) { a.onclick = function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); App.go(a.getAttribute("data-route")); }; });
    U.$("#side-x").onclick = function () { App.ui.navOpen = false; renderSide(); };
    U.$("#about-btn").onclick = App.openAbout;
    U.$("#theme-btn").onclick = function () {
      var next = isDark() ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      U.store.set("evtn.theme", next);
      if (App.ui.route === "systems") App.render(); else renderSide();
    };
  }

  function renderTop() {
    var r = routeOf(App.ui.route) || ROUTES[0], tabs = U.$("#tabs");
    U.$("#page-title").textContent = r.section.label;
    document.title = (r.id === "overview" ? "" : (r.section.pages.length > 1 ? r.label : r.section.label) + " – ") + "EV Tariff Navigator";
    U.$("#top-search").hidden = r.id === "finder";      // that page is the search
    tabs.hidden = r.section.pages.length < 2;
    tabs.setAttribute("aria-label", "Pages in " + r.section.label);
    tabs.innerHTML = tabs.hidden ? "" : r.section.pages.map(function (p) {
      return '<a class="tab' + (p[0] === r.id ? " on" : "") + '" href="#' + p[0] + '" data-route="' + p[0] + '"' + (p[0] === r.id ? ' aria-current="page"' : "") + ">" + U.esc(p[1]) + "</a>";
    }).join("");
    U.$all("a", tabs).forEach(function (a) { a.onclick = function (e) { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); App.go(a.getAttribute("data-route")); }; });
    drawRefresh();
  }
  function drawRefresh() {
    var b = U.$("#refresh-btn"), day = App.asOf(), old = App.daysOld(day) > 7;
    b.classList.toggle("busy", !!App.checking);
    b.classList.toggle("old", old && !App.checking);
    b.setAttribute("aria-label", App.checking ? "Reading the latest tariffs" : "Refresh tariffs. The tariffs in use were read on " + U.fmtDate(day));
    b.innerHTML = U.icon("refresh", 18) + '<span class="rf-t"><b>' + (App.checking ? "Reading…" : 'Refresh<span class="rf-w"> tariffs</span>') + "</b><span>as of " + U.esc(U.fmtDate(day)) + "</span></span>";
  }

  /* The company and factories every page works on, in one line; Change opens the three choices. */
  function renderCtx() {
    var P = App.state.program, N = App.network, two = N && N.two, el = U.$("#ctxbar");
    var o1 = App.analysis.overall, o2 = two ? N.plants[1].analysis.overall : null, c = App.companies.get(P.company), open = !!App.ui.ctxOpen;
    el.hidden = !!NO_CTX[App.ui.route];
    if (el.hidden) { el.innerHTML = ""; return; }
    el.innerHTML = '<div class="ctx' + (open ? " open" : "") + '"><div class="ctx-line">' +
        '<span class="co-avatar" aria-hidden="true">' + (c ? U.esc(c.name.charAt(0)) : U.icon("factory", 15)) + "</span>" +
        '<span class="ctx-sum"><b>' + U.esc(c ? c.name : "No company chosen") + "</b><span>" + U.esc(N.plants[0].name) + (two ? ' <span class="muted">compared with</span> ' + U.esc(N.plants[1].name) : "") + "</span></span>" +
        '<span class="ctx-stat" title="Average tariff on the parts list, weighted by part value"><span class="muted small">Parts tariff</span> <b>' + U.pct(o1.rate) + (two ? " · " + U.pct(o2.rate) : "") + "</b></span>" +
        '<button class="btn sm" id="ctx-toggle" aria-expanded="' + open + '">' + (open ? "Done" : "Change") + "</button></div>" +
      (open ? '<div class="ctx-form" role="group" aria-label="Company and factories">' +
        '<label class="fld"><span>Company</span><select id="ctx-co">' + App.companyOptions(P.company) + "</select></label>" +
        '<label class="fld"><span>Main factory</span><select id="ctx-f1">' + App.factoryOptions(1) + "</select></label>" +
        '<label class="fld"><span>Compare with</span><select id="ctx-f2">' + App.factoryOptions(2) + "</select></label></div>" : "") + "</div>";
    U.$("#ctx-toggle").onclick = function () { App.ui.ctxOpen = !App.ui.ctxOpen; renderCtx(); U.$(App.ui.ctxOpen ? "#ctx-co" : "#ctx-toggle").focus(); };
    if (!open) return;
    U.$("#ctx-co").onchange = function (e) { App.setCompany(e.target.value); };
    U.$("#ctx-f1").onchange = function (e) { App.setFactory(1, e.target.value); };
    U.$("#ctx-f2").onchange = function (e) { App.setFactory(2, e.target.value); };
  }

  /* "Data v2026.12.26 (snapshot …)": the hash only stands for data a person reviewed. */
  App.dataName = function () {
    var m = App.eng.meta;
    return App.later ? m.label + (m.file ? " with the US file of " + U.fmtDate(m.file) : ", daily reading") + ", not yet reviewed by a person" : m.label + " (snapshot " + m.snapshot_id + ", hash " + m.snapshot_hash.slice(0, 12) + ")";
  };
  function renderFooter() {
    U.$("#foot").innerHTML = "<p>" + U.esc(App.dataName()) + ". An independent planning tool, not legal advice: confirm classification, origin and rates with a licensed customs broker before filing. Plant locations come from public sources; not endorsed by any automaker. " +
      '<button class="link" id="foot-audit">Audit trail</button> · <button class="link" id="foot-about">About</button> · ' + (App.issues() ? '<a class="link" href="' + U.esc(App.issues()) + '" target="_blank" rel="noopener">Report an error</a> · ' : "") + '<button class="link" id="foot-reset">Start over</button></p>';
    U.$("#foot-audit").onclick = App.openAudit;
    U.$("#foot-about").onclick = App.openAbout;
    U.$("#foot-reset").onclick = function () { App.confirm("Start over?", "Your company, factories, parts list and saved scenarios go back to the defaults, and the company picker opens. This cannot be undone.", "Start over", App.reset); };
  }

  /* ------------------------------------------------------------------ drawers */
  var lastFocus = null;
  /* Everything behind the drawer is out of reach while it is open. The focus goes to the element marked data-focus, else
     to the close button. */
  App.openDrawer = function (html, onMount) {
    var d = U.$("#drawer"), s = U.$("#scrim");
    if (d.hidden) lastFocus = document.activeElement;
    U.$("#drawer-in").innerHTML = '<button class="icon-btn drawer-x" id="drawer-x" aria-label="Close">' + U.icon("close", 20) + "</button>" + html;
    d.hidden = false; s.hidden = false;
    U.$("#shell").inert = true;
    document.body.classList.add("noscroll");
    U.$("#drawer-x").onclick = App.closeDrawer;
    d.scrollTop = 0;
    if (onMount) onMount(U.$("#drawer-in"));
    App.stackTables(U.$("#drawer-in"));
    setTimeout(function () { var f = !d.hidden && (U.$("[data-focus]", d) || U.$("#drawer-x")); if (f) f.focus(); }, 30);
  };
  App.closeDrawer = function () {
    var d = U.$("#drawer");
    if (!d || d.hidden) return;
    d.hidden = true; U.$("#scrim").hidden = true;
    U.$("#drawer-in").innerHTML = "";
    U.$("#shell").inert = false;
    document.body.classList.remove("noscroll");
    if (lastFocus && lastFocus.isConnected && lastFocus.focus) lastFocus.focus({ preventScroll: true });
    else U.$("#view").focus({ preventScroll: true });      // the page was drawn again meanwhile
  };

  /* In-app confirmation (window.confirm is blocked in sandboxed pages). */
  App.confirm = function (title, body, okLabel, onOk, onCancel) {
    App.openDrawer('<h2 id="drawer-title">' + U.esc(title) + "</h2><p>" + U.esc(body) + "</p>" +
      '<div class="row-actions"><button class="btn primary" id="cf-ok">' + U.esc(okLabel || "Confirm") + '</button><button class="btn ghost" id="cf-no">Cancel</button></div>',
      function (root) {
        U.$("#cf-ok", root).onclick = function () { App.closeDrawer(); onOk(); };
        U.$("#cf-no", root).onclick = function () { App.closeDrawer(); if (onCancel) onCancel(); };
      });
  };

  App.sourceList = function (ids) {
    var eng = App.eng, seen = {};
    var items = [];
    (ids || []).forEach(function (id) { if (!seen[id] && eng.sources[id]) { seen[id] = 1; items.push(eng.sources[id]); } });
    if (!items.length) return '<p class="muted">No duty layer applies here, so there is nothing to cite.</p>';
    return '<ul class="srcs">' + items.map(function (s) {
      return "<li>" + U.confBadge(s.verification) + ' <b>' + U.esc(s.agency) + "</b> – " + (s.url ? '<a href="' + U.esc(s.url) + '" target="_blank" rel="noopener">' + U.esc(s.title) + "</a>" : U.esc(s.title)) +
        '<div class="muted small">' + U.esc(s.id) + (s.published ? " · published " + U.esc(U.fmtDate(s.published)) : "") + " · retrieved " + U.esc(U.fmtDate(s.retrieved)) + (s.notes ? " · " + U.esc(s.notes) : "") + "</div></li>";
    }).join("") + "</ul>";
  };
  function srcPills(ids) {
    return (ids || []).map(function (id) {
      var s = App.eng.sources[id];
      return s ? '<span class="src-pill" data-tip="' + U.esc("<b>" + U.esc(s.agency) + "</b><br>" + U.esc(s.title) + "<br>Retrieved " + U.esc(U.fmtDate(s.retrieved)) + " · " + U.esc(s.verification)) + '">' + U.esc(id.replace("SRC-", "")) + "</span>" : "";
    }).join(" ");
  }
  App.srcPills = srcPills;
  /* A part of a drawer that stays closed until it is wanted. */
  function more(title, body, open) { return '<details class="opts"' + (open ? " open" : "") + "><summary>" + title + "</summary>" + body + "</details>"; }
  App.more = more;

  /* Stacked rate breakdown table for a part import or a vehicle import. */
  App.breakdownTable = function (imp) {
    var rows = [];
    rows.push("<tr><td><b>" + U.esc(imp.base.label) + "</b>" + (imp.base.note ? '<div class="muted small">' + U.esc(imp.base.note) + "</div>" : "") + "</td><td class=num>" + U.pct(imp.base.rate, 2) +
      "</td><td>" + U.confBadge(imp.base.conf) + " " + srcPills(imp.base.sources) + "</td></tr>");
    imp.layers.forEach(function (L) {
      var rateTxt = L.rate === null ? "n/q" : L.mode === "cap_inclusive" ? "+" + U.pct(L.additional, 2) + " (cap " + U.pct(L.rate, 1) + ")" : "+" + U.pct(L.additional, 2);
      rows.push("<tr><td>" + U.esc(L.label) + (L.status !== "in_force" ? ' <span class="tag">' + U.esc(L.status) + "</span>" : "") +
        (L.heading ? '<div class="small">US tariff heading <span class="mono">' + U.esc(L.heading) + "</span></div>" : "") +
        (L.baseLabel && L.baseLabel !== "full value" ? '<div class="muted small">Applied to ' + U.esc(L.baseLabel) + "</div>" : "") +
        (L.note ? '<div class="muted small">' + U.esc(L.note) + "</div>" : "") + (L.stacking ? '<div class="muted small">Stacking: ' + U.esc(L.stacking) + "</div>" : "") +
        "</td><td class=num>" + rateTxt + "</td><td>" + U.confBadge(L.conf) + " " + srcPills(L.sources) + "</td></tr>");
    });
    rows.push('<tr class="total"><td>Total duty</td><td class=num>' + U.pct(imp.totalRate, 2) + "</td><td></td></tr>");
    if (imp.elected) rows.push('<tr class="fee"><td>Without certifying the part for US vehicle production' +
      '<div class="muted small">The importer certifies that the part will be used to build or repair vehicles in the US. You can switch this off under Vehicle &amp; assumptions.</div></td><td class=num>' +
      U.pct(imp.elected.withoutRate, 2) + "</td><td>" + srcPills(imp.elected.sources) + "</td></tr>");
    (imp.fees || []).forEach(function (f) {
      rows.push('<tr class="fee"><td>' + U.esc(f.label) + ' <span class="muted small">(processing fee, not counted in the duty rate)</span>' + (f.note ? '<div class="muted small">' + U.esc(f.note) + "</div>" : "") + "</td><td class=num>" + U.pct(f.rate, 3) + "</td><td>" + srcPills(f.sources) + "</td></tr>");
    });
    (imp.dropped || []).forEach(function (L) {
      rows.push('<tr class="dropped"><td>' + U.esc(L.label) + '<div class="muted small">' + U.esc(L.reason) + "</div></td><td class=num>–</td><td>" + srcPills(L.sources) + "</td></tr>");
    });
    var foot = "";
    if (imp.pending && imp.pending.length) {
      foot = '<p class="footnote">' + U.icon("info", 12) + " Pending or scheduled: " + imp.pending.map(function (t) { return U.esc(U.fmtDate(t.date)) + " – " + U.esc(t.event); }).join("; ") + ".</p>";
    }
    return '<div class="tbl-wrap"><table class="tbl breakdown"><thead><tr><th>What adds up</th><th class=num>Rate</th><th>Verification · sources</th></tr></thead><tbody>' + rows.join("") + "</tbody></table></div>" + foot;
  };

  /* Every tariff code the catalog holds for a part, the importing country's first. */
  App.codesBlock = function (lv) {
    var c = lv.code, k = lv.codes, rows = [];
    rows.push("<tr><th>" + U.esc(c.scheme) + ' <span class="muted small">(used in ' + U.esc(App.the(App.analysis.assemblyName)) + ")</span></th><td><b class=\"mono\">" + U.esc(c.code) + "</b>" +
      (c.alt && c.alt.length ? ' <span class="muted small">also ' + U.esc(c.alt.join(", ")) + "</span>" : "") + (c.note ? '<div class="muted small">' + U.esc(c.note) + "</div>" : "") + "</td></tr>");
    if (k.hs6) rows.push('<tr><th>HS 6-digit (international)</th><td class="mono">' + U.esc(k.hs6) + "</td></tr>");
    if (c.scheme !== "US HTS" && k.us) rows.push('<tr><th>US HTS</th><td class="mono">' + U.esc(k.us) + "</td></tr>");
    if (c.scheme !== "EU CN" && k.eu) rows.push('<tr><th>EU CN</th><td class="mono">' + U.esc(k.eu) + "</td></tr>");
    if (c.scheme !== "UK commodity code" && k.uk) rows.push('<tr><th>UK commodity code</th><td class="mono">' + U.esc(k.uk) + "</td></tr>");
    return '<div class="tbl-wrap"><table class="tbl kv codes"><tbody>' + rows.join("") + "</tbody></table></div>";
  };

  /* Origin ranking table: every candidate country's tariff for one part, lowest first. */
  App.originTable = function (opts, o) {
    o = o || {};
    return '<div class="tbl-wrap"><table class="tbl compact origins"><thead><tr><th>Buy from</th><th class=num>Tariff</th><th>How</th><th>Extra duties</th><th>Makes this part?</th>' + (o.use ? "<th></th>" : "") + "</tr></thead><tbody>" +
      opts.map(function (x, i) {
        var how = x.domestic ? "No import (same customs territory)" : x.pref ? "Preference: " + x.pref : x.base === "MFN" ? "Normal (MFN) rate" : x.base;
        var lay = x.layers.filter(function (L) { return L.add > 0; }).map(function (L) { return '<span class="tag">' + U.esc(App.layerShort(L)) + " +" + U.pct(L.add, 1) + "</span>"; }).join(" ");
        return '<tr class="' + (x.current ? "cur" : "") + (x.origin === o.best && !x.current ? " best" : "") + '"><td>' + U.esc(x.name) + (x.current ? ' <span class="tag">today</span>' : "") + (x.origin === o.best && !x.current ? ' <span class="tag">recommended</span>' : "") + "</td><td class=num>" + U.rateChip(x.rate, x.domestic) +
          "</td><td class=\"small\">" + U.esc(how) + "</td><td>" + (lay || '<span class="muted small">none</span>') + "</td>" +
          '<td class="small">' + (x.known ? "Usual source" : '<span class="muted">Not listed – check capability</span>') + "</td>" +
          (o.use ? '<td class="acts">' + (x.current ? "" : '<button class="btn sm" data-use="' + U.esc(x.origin) + '">Use</button>') + "</td>" : "") + "</tr>";
      }).join("") + "</tbody></table></div>";
  };

  /* One part along every route: its own rate into each plant, any refund when the car is exported, and the car's rate
     in the market, which falls on the part and on the duty kept on it, as both are in the car's value. */
  App.partRouteCell = function (pr) {
    if (!pr) return '<span class="muted">–</span>';
    var parts = [U.pct(pr.rate)];
    if (pr.refundPts > 0) parts.push("− " + U.pct(pr.refundPts) + " refund");
    parts.push(pr.domestic ? "car sold locally" : "+ " + U.pct(pr.carPts) + " car duty" + (pr.kept > 0 && pr.vehicleRate > 0 ? " (" + U.pct(pr.vehicleRate) + " on the part and its duty)" : ""));
    return U.rateChip(pr.total) + '<div class="muted small">' + U.esc(parts.join(" ")) + "</div>";
  };
  App.partRoutesTable = function (lineId) {
    var N = App.network;
    if (!N || !N.two) return "";
    var pl = N.lines.filter(function (x) { return x.id === lineId; })[0];
    if (!pl) return "";
    return '<div class="tbl-wrap"><table class="tbl compact routes"><thead><tr><th>Car sold in</th><th>Built in ' + U.esc(N.plants[0].name) + "</th><th>Built in " + U.esc(N.plants[1].name) + "</th></tr></thead><tbody>" +
      N.routes.map(function (rt) {
        var r = pl.routes[rt.market] || [];
        var lo = r[0] && r[1] ? (r[0].total <= r[1].total ? 0 : 1) : -1;
        return "<tr><th>" + U.esc(rt.name) + (rt.built ? ' <span class="muted small">(built in ' + U.esc(N.plants[rt.built - 1].name) + ")</span>" : "") + "</th>" +
          [0, 1].map(function (k) { return '<td class="' + (k === lo ? "lo" : "") + '">' + App.partRouteCell(r[k]) + (k === lo ? ' <span class="tag">lower</span>' : "") + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody></table></div>";
  };

  /* Change one line of the parts list. */
  App.setLine = function (id, fn) { App.update(function (s) { s.bom.forEach(function (l) { if (l.id === id) fn(l, s); }); }); };
  App.buyFrom = function (id, origin) { App.setLine(id, function (l, s) { l.origin = origin; l.mode = App.eng.defaultMode(origin, s.program.assembly, l.mode); }); };
  /* The search entry a line of the parts list stands for (its other names, what companies call it). */
  App.itemOf = function (l) { return (l.comp && App.finder.item("component", l.comp)) || (l.lib && App.finder.item("library", l.lib)) || null; };

  App.openPart = function (lineId) {
    var x = App.result.lines.filter(function (l) { return l.line.id === lineId; })[0];
    var lv = App.analysis.lines.filter(function (l) { return l.id === lineId; })[0];
    if (!x || !lv) return;
    var imp = x.imp, l = App.state.bom.filter(function (y) { return y.id === lineId; })[0] || x.line, eng = App.eng, row = eng.catalog[l.hs] || {}, names = App.namesBlock(App.itemOf(l));
    var allSrc = [].concat(imp.base.sources || []);
    imp.layers.forEach(function (L) { allSrc = allSrc.concat(L.sources); });
    var showAll = !!App.ui.partAll;
    // Aluminium and wire parts can fall under a separate anti-dumping order: only the user knows whether theirs does.
    var scope = l.lib === "BAT-ENCL" ? "adcvd_alext" : l.lib === "CH-HVC" ? "adcvd_alwire" : (l.tags || []).indexOf("adcvd_risk") >= 0 ? "adcvd_alext" : "";
    var html = '<h2 id="drawer-title">' + U.esc(l.name) + "</h2>" +
      '<p class="muted">' + U.esc(row.desc || "") + "</p>" + (row.note ? '<p class="note">' + U.esc(row.note) + "</p>" : "") +
      "<h3>Today: from " + U.esc(App.the(eng.countryName(x.origin))) + " into " + U.esc(App.the(App.analysis.assemblyName)) + " " + U.rateChip(imp.totalRate, imp.domestic) + "</h3>" +
      (imp.prefNote ? '<p class="note">' + U.esc(imp.prefNote) + "</p>" : "") +
      (imp.domestic ? "<p>No import: the part is made inside the factory's customs territory.</p>" : App.breakdownTable(imp)) +
      '<label class="check"><input type="checkbox" id="dw-pref"' + (l.claimPref !== false ? " checked" : "") + "><span>The supplier certifies origin, so a trade-agreement rate can be claimed</span></label>" +
      (scope ? '<label class="check"><input type="checkbox" id="dw-scope"' + (l.flags && l.flags[scope] ? " checked" : "") + "><span>This part falls under an anti-dumping order on aluminium (AD/CVD)</span></label>" : "") +
      "<h3>Where it could come from</h3><p class=\"muted small\">The same part into " + U.esc(App.the(App.analysis.assemblyName)) + ", lowest tariff first. " +
        (showAll ? "Every country in the data." : "Countries that usually supply it, nearby hubs and major exporters.") + "</p>" +
      '<label class="check"><input type="checkbox" id="dw-all"' + (showAll ? " checked" : "") + "><span>Show every country</span></label>" +
      '<div id="dw-origins">' + App.originTable(App.src.originRanking(App.state, l, showAll), { use: true, best: lv.gain > 0 ? lv.best.origin : null }) + "</div>" +
      '<p class="muted small">Rates assume the supplier certifies origin where a trade agreement applies. A move can also change the duty on the finished car through rules of origin: Overview and What-if show the effect on the whole program.</p>' +
      plant2Block(lineId) +
      (names ? more("Other names for this part", names) : "") + more("Tariff codes", App.codesBlock(lv)) + more("Sources", App.sourceList(allSrc));
    App.openDrawer(html, function (root) {
      function wire() {
        U.$all("button[data-use]", root).forEach(function (b) {
          b.onclick = function () {
            var o = b.getAttribute("data-use");
            App.buyFrom(l.id, o);
            App.closeDrawer();
            U.toast(l.name + " now comes from " + App.the(App.eng.countryName(o)));
          };
        });
      }
      wire();
      U.$("#dw-pref", root).onchange = function (e) { App.setLine(l.id, function (y) { y.claimPref = e.target.checked; }); App.openPart(l.id); };
      var sc = U.$("#dw-scope", root);
      if (sc) sc.onchange = function () { App.setLine(l.id, function (y) { y.flags = y.flags || {}; y.flags[scope] = sc.checked; }); App.openPart(l.id); };
      var o2sel = U.$("#dw-o2", root);
      if (o2sel) o2sel.onchange = function () {
        var v = o2sel.value;
        App.setLine(l.id, function (y) { if (v) y.origin2 = v; else delete y.origin2; });
        App.openPart(l.id);
        U.toast(v ? "The comparison factory now buys " + l.name + " from " + App.the(App.eng.countryName(v)) : "The comparison factory buys " + l.name + " from the main factory's supplier country");
      };
      U.$("#dw-all", root).onchange = function (e) {
        App.ui.partAll = e.target.checked;
        U.$("#dw-origins", root).innerHTML = App.originTable(App.src.originRanking(App.state, l, App.ui.partAll), { use: true, best: lv.gain > 0 ? lv.best.origin : null });
        App.stackTables(root);
        wire();
      };
    });
  };

  function plant2Block(lineId) {
    var N = App.network;
    if (!N || !N.two) return "";
    var P2 = N.plants[1], pl = N.lines.filter(function (x) { return x.id === lineId; })[0];
    if (!pl || !pl.p2) return "";
    var x2 = P2.result.lines.filter(function (l) { return l.line.id === lineId; })[0], lv2 = pl.p2;
    var line = App.state.bom.filter(function (l) { return l.id === lineId; })[0] || {}, eng = App.eng;
    var o2 = '<option value="">Same as the main factory (' + U.esc(eng.countryName(eng.resolveOrigin(line.origin, App.state.program.assembly))) + ")</option>" +
      eng.originCountries().map(function (c) { return '<option value="' + U.esc(c.code) + '"' + (line.origin2 === c.code ? " selected" : "") + ">" + U.esc(c.name) + "</option>"; }).join("");
    return "<h3>Into the comparison factory: from " + U.esc(App.the(lv2.originName)) + " into " + U.esc(P2.name) + " " + U.rateChip(lv2.rate, lv2.domestic) + "</h3>" +
      '<label class="fld inline"><span>It buys this part from</span><select id="dw-o2">' + o2 + "</select></label>" +
      '<p class="small">Tariff code there: <b class="mono">' + U.esc(lv2.code.code) + "</b> (" + U.esc(lv2.code.scheme) + ")" + (lv2.code.note ? ' <span class="muted">' + U.esc(lv2.code.note) + "</span>" : "") + "</p>" +
      (x2 && !x2.imp.domestic ? more("How the tariff adds up in " + U.esc(P2.name), App.breakdownTable(x2.imp)) : "") +
      more("This part along each route to market", "<p class=\"muted small\">Its own rate into the factory, less any duty refunded when the car is exported, plus the car's duty in the market, which the part's value pays as part of the car. Built where it is sold, a car pays no car duty. The lower total is marked.</p>" +
      App.partRoutesTable(lineId));
  }

  // "USMCA not met: labour value content 39.2%, needs 40%"
  App.missNote = function (x) {
    if (!x) return "";
    var l = x.label.charAt(0).toLowerCase() + x.label.slice(1);
    if (/^rVC/.test(l)) l = "regional value content";
    return '<div class="tiny warn-t">' + U.esc(x.agreement + " not met: " + l + " " + U.pct(x.value) + ", " + (x.dir === "max" ? "limit " : "needs ") + x.threshold + "%") + "</div>";
  };

  App.openVehicle = function (code, plantNo) {
    var res = plantNo === 2 && App.network && App.network.two ? App.network.plants[1].result : App.result;
    var m = res.markets.filter(function (x) { return x.code === code; })[0];
    if (!m) return;
    var v = m.vehicle, eng = App.eng;
    var allSrc = [].concat(v.base.sources || []);
    v.layers.forEach(function (L) { allSrc = allSrc.concat(L.sources); });
    var roo = v.roo.map(function (r) {
      return '<div class="roo ' + (r.met ? "ok" : "no") + '"><div class="roo-h">' + U.chip(r.met ? "good" : "serious", r.met ? "Rule met" : "Not met") + " <b>" + U.esc(r.name) + "</b> " + U.confBadge(r.conf) + "</div>" +
        '<table class="tbl compact"><tbody>' + r.metrics.map(function (x) {
          return "<tr><td>" + U.esc(x.label) + "</td><td class=num>" + (x.unit === "%" ? U.pct(x.value) : "") + "</td><td class=num>" + (x.unit === "%" ? (x.dir === "max" ? "≤ " : "≥ ") + x.threshold + "%" : "") + "</td><td>" + U.chip(x.ok ? "good" : "serious", x.ok ? "Pass" : "Fail") + "</td></tr>";
        }).join("") + "</tbody></table>" + (r.gaps.length ? '<p class="small"><b>What it takes:</b> ' + U.esc(r.gaps.join(" ")) + "</p>" : "") + (r.notes ? '<p class="muted small">' + U.esc(r.notes) + "</p>" : "") + "</div>";
    }).join("");
    var rf = m.refund && m.refund.rule;
    var html = '<h2 id="drawer-title">Duty on the car: from ' + U.esc(App.the(eng.countryName(res.assembly))) + " into " + U.esc(App.the(m.name)) + "</h2>" +
      '<p class="muted">' + (v.domestic ? "Domestic sale" : "Import duty on the finished vehicle, " + U.esc(v.valuation) + " valuation") + (v.hts ? ", tariff line " + U.esc(v.hts) : "") + "</p>" +
      (m.blocked ? '<p class="alert crit">' + U.icon("stop", 14) + " " + U.esc(m.blockReason) + "</p>" : "") +
      (v.domestic ? "<p>No import duty: the vehicle is sold inside the factory's customs territory. Duty on its parts still applies at the factory.</p>" : "<h3>How the tariff adds up</h3>" + App.breakdownTable(v)) +
      (v.zone ? '<p class="note">Built in a Saudi special economic zone: the car counts as a foreign good for Saudi and GCC customs.</p>' : "") +
      (rf && !v.domestic ? "<h3>Duty on parts when this car is exported</h3><p>" + U.esc(rf.label) + (m.refund.amount > 0 ? ": <b>" + U.pct(m.refund.share * 100, 0) + "</b> of the plant's parts duty comes back." : ".") + "</p>" +
        (rf.sources && rf.sources.length ? App.sourceList(rf.sources) : "") : "") +
      (v.roo.length ? "<h3>Rules of origin</h3>" + roo : v.domestic ? "" : '<p class="muted">No trade agreement between the factory\'s territory and this market: the normal (MFN) rate applies.</p>') +
      ((v.pendingAgreements || []).length ? '<p class="note">Pending agreements (not applied): ' + v.pendingAgreements.map(function (a) { return U.esc(a.name); }).join("; ") + "</p>" : "") +
      "<h3>Sources</h3>" + App.sourceList(allSrc.concat(v.roo.reduce(function (a, r) { return a.concat(r.sources || []); }, [])));
    App.openDrawer(html);
  };

  App.openImp = function (imp, title) {
    var allSrc = [].concat(imp.base.sources || []);
    imp.layers.forEach(function (L) { allSrc = allSrc.concat(L.sources); });
    App.openDrawer('<h2 id="drawer-title">' + U.esc(title) + "</h2>" + (imp.prefNote ? '<p class="note">' + U.esc(imp.prefNote) + "</p>" : "") +
      "<h3>How the tariff adds up</h3>" + App.breakdownTable(imp) + "<h3>Sources</h3>" + App.sourceList(allSrc));
  };

  App.openAudit = function () {
    var eng = App.eng, m = eng.meta, S = eng.snapshot;
    var byJur = {};
    S.sources.forEach(function (s) { (byJur[s.jurisdiction] = byJur[s.jurisdiction] || []).push(s); });
    var html = '<h2 id="drawer-title">Audit trail</h2>' +
      (App.later ? '<p class="note">The tariffs in use come from ' + (m.file ? "the US file opened here" : "the daily reading") + ", on top of the reviewed data " + U.esc(App.own.meta.label) + ". No person has gone through this reading yet, so it has no fingerprint of its own to compare: the one below is of the reviewed data.</p>" : "") +
      '<div class="audit-grid">' +
        akv("Data version", U.esc(m.label)) + akv("Snapshot id", U.esc(m.snapshot_id)) + akv("Pulled from sources", U.esc(U.fmtDate(m.pulled_at))) + akv("Built on", U.esc(m.built_at.replace("T", " ").replace("Z", " UTC"))) +
        akv("Built", m.mode === "curated" ? "From curated files only" : "From official tariffs and curated rules") + akv("Fingerprint (SHA-256)" + (App.later ? " of the reviewed data" : ""), '<code class="hash">' + U.esc(App.own.meta.snapshot_hash) + "</code>") +
      "</div>" + liveSection(m) +
      "<h3>What is in this data</h3><p>" + Object.keys(m.counts).map(function (k) { return "<span class=\"pill\">" + m.counts[k].toLocaleString("en-US") + " " + U.esc(k.replace(/_/g, " ")) + "</span>"; }).join(" ") + "</p>" +
      "<h3>Verification of sources</h3><p>" + Object.keys(m.source_verification).map(function (k) { return U.confBadge(k) + " " + m.source_verification[k]; }).join(" &nbsp; ") + '</p><p class="muted small">Official = read on the issuing agency\'s site or official journal. Secondary = reported by law firms, trade press or agencies summarising the official act. Curated = assembled by this tool from tariff schedules and agreement texts; confirm before filing.</p>' +
      more("Fingerprint of each dataset", '<div class="tbl-wrap"><table class="tbl compact"><tbody>' + Object.keys(App.own.meta.dataset_hashes).map(function (k) { return "<tr><td>" + U.esc(k) + '</td><td><code class="hash">' + U.esc(App.own.meta.dataset_hashes[k].slice(0, 24)) + "…</code></td></tr>"; }).join("") + "</tbody></table></div>") +
      "<h3>Sources by jurisdiction</h3>" + Object.keys(byJur).sort().map(function (j) {
        return more("<b>" + U.esc(j) + '</b>&nbsp;<span class="muted small">' + byJur[j].length + (byJur[j].length === 1 ? " source" : " sources") + "</span>", App.sourceList(byJur[j].map(function (s) { return s.id; })));
      }).join("") +
      '<h3>How the data is kept current</h3><p class="small"><button class="link" data-refresh>Refresh tariffs</button> brings the latest daily reading of the official US, UK and EU tariffs and lists new US tariff notices. New rules that need reading are added by people, reviewed, and released as a new data version.</p>';
    App.openDrawer(html);
  };
  App.openAbout = function () {
    var m = App.eng.meta, co = App.companies;
    App.openDrawer('<h2 id="drawer-title">About EV Tariff Navigator</h2>' +
      "<p>A free planning tool for supply managers: the tariff code and the tariff % on every part of an EV, from every sourcing country into your factories, and the duty on the finished car in each market. It shows percentages and codes only, never prices.</p>" +
      "<h3>Where the numbers come from</h3><p>Part tariffs come from the official schedules of the US, UK, EU, Canada, Mexico, Japan and China; duty rules from the Federal Register, other official journals and cited secondary sources, in a versioned snapshot: " + U.esc(m.label) + ", snapshot " + U.esc(m.snapshot_id) + '. <button class="link" id="ab-audit">Open the audit trail</button>.</p>' +
      "<p>Other names for the parts come from the makers' own service manuals, parts catalogues and emergency-response guides (each company name links to the page that uses it) and from general trade usage.</p>" +
      "<p>Factory locations of " + co.list().length + " automakers come from their public websites and press coverage (as of " + U.esc(U.fmtDate(co.asOf)) + "). They only pre-fill where a vehicle is built: tariff rates never depend on the company, and the default parts list is a generic EV, not any company's bill of materials.</p>" +
      "<h3>Independent, not advice</h3><p>This is an independent project, not endorsed or sponsored by any automaker; company names identify public plant locations and published part names only and belong to their owners. It is not legal or customs advice: confirm classification, origin and rates with a licensed customs broker before you file.</p>" +
      "<h3>Your data</h3><p>Everything you enter stays in this browser (local storage) and is never sent anywhere. The app goes online only when you press Refresh tariffs: it then downloads the latest public tariff data from this project's website and the list of US tariff notices from the Federal Register. Those two sites see an ordinary visit, and nothing about your company, factories or parts.</p>" +
      (App.issues() ? '<h3>Found something wrong?</h3><p>A wrong rate, code, part name or plant: <a href="' + U.esc(App.issues()) + '" target="_blank" rel="noopener">report it here</a> with a link to the source.</p>' : ""),
      function (root) { U.$("#ab-audit", root).onclick = App.openAudit; });
  };
  function akv(k, v) { return '<div class="akv"><div class="muted small">' + U.esc(k) + "</div><div>" + v + "</div></div>"; }

  /* ------------------------------------------------------------------ exports */
  App.exportBOM = function () {
    var byId = {}, total = 0, worth = function (id) { var l = byId[id] || {}; return (Number(l.unit_cost) || 0) * (Number(l.qty) || 1); };
    App.state.bom.forEach(function (l) { byId[l.id] = l; total += worth(l.id); });
    var csv = U.toCSV(App.analysis.lines, [
      { label: "id", get: function (lv) { return lv.id; } }, { label: "name", get: function (lv) { return lv.name; } },
      { label: "system", get: function (lv) { return lv.system; } }, { label: "subsystem", get: function (lv) { return lv.subsystem; } },
      { label: "hs", get: function (lv) { return lv.hs; } }, { label: "import_code", get: function (lv) { return lv.code.code; } },
      { label: "import_code_scheme", get: function (lv) { return lv.code.scheme; } }, { label: "hs6", get: function (lv) { return lv.codes.hs6; } },
      { label: "origin", get: function (lv) { return (byId[lv.id] || {}).origin || lv.origin; } }, { label: "resolved_origin", get: function (lv) { return lv.origin; } },
      { label: "claim_pref", get: function (lv) { return (byId[lv.id] || {}).claimPref !== false ? "Y" : "N"; } },
      { label: "qty", get: function (lv) { return (byId[lv.id] || {}).qty || 1; } },
      { label: "share_pct", get: function (lv) { return total ? (worth(lv.id) / total * 100).toFixed(4) : ""; } },   // its weight in the averages: read back by the import
      { label: "tariff_pct", get: function (lv) { return lv.rate.toFixed(2); } }, { label: "preference", get: function (lv) { return lv.pref || ""; } },
      { label: "layers", get: function (lv) { return [lv.base ? lv.base.id : "MFN"].concat(lv.layers.map(function (L) { return L.id; })).join(" + "); } },
      { label: "lowest_tariff_origin", get: function (lv) { return lv.best.origin; } }, { label: "lowest_tariff_pct", get: function (lv) { return lv.best.rate.toFixed(2); } },
      { label: "saving_pct_points", get: function (lv) { return lv.gain.toFixed(2); } }
    ]);
    U.download("sourcing-" + App.state.program.assembly + "-" + App.eng.meta.snapshot_id + ".csv", csv, "text/csv");
  };
})();
