/* App shell: state, recompute, sidebar, top bar with the company and factory context, routing, first-visit setup,
   drawers (rate breakdown, vehicle duty, audit trail, about). */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  var U = EVTN.util, C = EVTN.charts;
  // v2 adds the company and factories. A program saved by an earlier version is not carried over: every visitor starts
  // from the company picker.
  var STORE_KEY = "evtn.state.v2";
  var ROUTES = [
    { id: "overview", label: "Overview", icon: "home", group: "" },
    { id: "factories", label: "Company & factories", icon: "factory", group: "Set up" },
    { id: "setup", label: "Vehicle & assumptions", icon: "car", group: "Set up" },
    { id: "bom", label: "Parts & sourcing", icon: "list", group: "Analyse" },
    { id: "systems", label: "Vehicle systems (3D)", icon: "cube", group: "Analyse" },
    { id: "plants", label: "Routes to market", icon: "route", group: "Analyse" },
    { id: "scenarios", label: "What-if scenarios", icon: "sliders", group: "Analyse" },
    { id: "brief", label: "Report", icon: "file", group: "Analyse" },
    { id: "finder", label: "Part finder", icon: "search", group: "Look up" },
    { id: "explorer", label: "Tariff codes", icon: "hash", group: "Look up" },
    { id: "roadmap", label: "EV roadmap", icon: "flag", group: "Look up" },
    { id: "sources", label: "Data & sources", icon: "database", group: "Look up" }
  ];
  var SEGS = [
    { key: "mfn", label: "MFN / general duty", cls: "s1", cats: ["MFN"] },
    { key: "s232", label: "Section 232", cls: "s2", cats: ["s232_auto", "s232_auto_cert", "s232_metal"] },
    { key: "s301", label: "Section 301 (China/Brazil)", cls: "s3", cats: ["s301_cn", "s301_br"] },
    { key: "fl301", label: "Forced-labor 301", cls: "s4", cats: ["fl301"] },
    { key: "trade", label: "AD/CVD, surtaxes, counter-tariffs", cls: "s5", cats: ["adcvd", "cvd", "s338_ca", "surtax", "counter", "retaliation"] },
    { key: "other", label: "Fees, CBAM, import tax, what-if", cls: "s6", cats: ["fees", "cbam", "import_tax", "hypothetical"] }
  ];

  var App = (EVTN.app = { SEGS: SEGS, ROUTES: ROUTES });

  // A duty layer in two or three words, for table cells.
  var LAYER_SHORT = { "US-232-AUTO-VEH": "Section 232 cars", "US-232-AUTO-PARTS": "Section 232 car parts", "US-232-AUTO-CERT": "Section 232 certified part", "US-232-METALS": "Section 232 metals",
    "US-301-CN": "Section 301 China", "US-FL301": "Section 301 forced labor", "US-301-BR": "Section 301 Brazil" };
  App.layerShort = function (L) { return LAYER_SHORT[L.id] || L.label.split(" – ")[0].split(" (")[0]; };

  App.segValues = function (catMap) {
    var v = {};
    SEGS.forEach(function (g) { v[g.key] = g.cats.reduce(function (s, c) { return s + Math.max(0, catMap[c] || 0); }, 0); });
    return v;
  };
  App.combinedCats = function (res) {
    var out = {};
    [res.byCategory.parts, res.byCategory.vehicle].forEach(function (m) { Object.keys(m).forEach(function (k) { out[k] = (out[k] || 0) + m[k]; }); });
    return out;
  };
  function routeOf(id) { return ROUTES.filter(function (r) { return r.id === id; })[0] || null; }

  App.init = function (snapshot, hotData) {
    App.eng = TariffEngine.create(snapshot);
    App.src = EVTN.sourcing.create(App.eng);
    App.plants = EVTN.plants.create(App.eng, App.src);
    App.companies = EVTN.companies.create(App.eng, App.src);
    App.finder = EVTN.finder.create(App.eng);
    var saved = (hotData && hotData.state) || U.store.get(STORE_KEY);
    var fresh = !(saved && saved.program && saved.bom);
    // A first visit starts from a neutral program (one plant in the US, no company) and opens the company picker.
    App.state = fresh ? App.eng.defaultState() : migrate(saved);
    App.ui = (hotData && hotData.ui) || { route: "overview", selected: null };
    var hash = (location.hash || "").replace("#", "");
    if (routeOf(hash)) App.ui.route = hash;
    if (!routeOf(App.ui.route)) App.ui.route = "overview";
    U.initTooltip();
    buildShell();
    App.recompute();
    App.render();
    if (fresh && !(hotData && hotData.ui)) EVTN.onboard.open(App, 1, { auto: true });
    U.downloadsCap();   // resolve the host's save capability early; hides binary exports where saving is unavailable
    window.addEventListener("hashchange", function () {
      var h = (location.hash || "").replace("#", "");
      if (routeOf(h) && h !== App.ui.route) { App.ui.route = h; App.render(); }
    });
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
    var d = App.eng.defaultState();
    s.program.options = Object.assign(d.program.options, s.program.options || {});
    s.program.vehicle = Object.assign(d.program.vehicle, s.program.vehicle || {});
    s.scenarios = s.scenarios || [];
    s.shocks = s.shocks || [];
    s.bom.forEach(function (l) { l.flags = l.flags || {}; l.tags = l.tags || []; l.hs = App.eng.currentCode(l.hs); });  // corrected HS codes
    var P = s.program;
    P.company = App.companies.get(P.company) ? P.company : "";
    P.factory1 = P.factory1 || ""; P.factory2 = P.factory2 || "";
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
    var c = r.connectors || {}, fr = (r.federal_register || []).slice(0, 30), errs = r.error_list || [];
    var eds = READ.filter(function (x) { return c[x[0]] && c[x[0]].edition; }).map(function (x) { return x[2] + ": " + c[x[0]].edition; });
    return "<h3>Read from official tariffs</h3><p>" + App.liveSummary(m) + "</p>" +
      '<p class="muted small">US, UK and EU rates come from the official tariff services; Canada, Mexico, Japan and China from their published schedules' + (eds.length ? " (" + U.esc(eds.join("; ")) + ")" : "") + ". Türkiye applies the EU rate. " + U.esc(App.gapText()) + "</p>" +
      (errs.length ? "<details><summary>" + errs.length + (errs.length === 1 ? " note" : " notes") + " from the read</summary><ul class=\"small\">" + errs.map(function (e) { return "<li>" + U.esc(e) + "</li>"; }).join("") + "</ul></details>" : "") +
      (fr.length ? "<details><summary>Federal Register notices scanned (" + (r.federal_register || []).length + ")</summary><ul class=\"small\">" + fr.map(function (d) {
        return "<li>" + U.esc(U.fmtDate(d.publication_date)) + " · " + (d.url ? '<a href="' + U.esc(d.url) + '" target="_blank" rel="noopener">' + U.esc(d.title) + "</a>" : U.esc(d.title)) +
          (d.catalog_hits && d.catalog_hits.length ? ' <span class="pill">cites ' + U.esc(d.catalog_hits.join(", ")) + "</span>" : "") + "</li>";
      }).join("") + "</ul></details>" : "");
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
  App.the = function (name) { return /^(United|Netherlands|Philippines|Czech Republic)/.test(name) ? "the " + name : name; };
  /* Whose parts list the figures rest on. A list that came from the user's own CSV is marked own_bom. */
  App.listNote = function () {
    var own = App.state.program.own_bom;
    return '<p class="list-note">' + U.icon("info", 15) + "<span>" + (own ? "These figures use your own parts list." :
      "These figures use a <b>typical EV parts list</b> with typical supplier countries, not any company's own data. ") + (own ? "" : '<button class="link" data-own>Use your own parts list</button>') + "</span></p>";
  };
  App.wireListNote = function (el) {
    var b = U.$("[data-own]", el);
    if (b) b.onclick = function () { App.go("bom"); var f = U.$("#b-import"); if (f) { f.scrollIntoView({ block: "center" }); f.classList.add("pulse"); } };
  };
  /* The project's home page (set when the site or a release is built) and how old this copy's data is. */
  App.home = function () { var m = document.querySelector('meta[name="evtn:home"]'); return m ? m.getAttribute("content") || "" : ""; };
  App.issues = function () { var m = document.querySelector('meta[name="evtn:issues"]'); return m ? m.getAttribute("content") || "" : ""; };
  App.ageNote = function (now) {
    var m = App.eng.meta, days = Math.floor(((now || Date.now()) - Date.parse(m.pulled_at)) / 864e5);
    if (!(days > 60)) return "";
    return '<p class="note warn">This copy\'s tariff data is from ' + U.esc(U.fmtDate(m.pulled_at)) + ", " + days + " days ago, and tariffs change often. " +
      (App.home() ? '<a href="' + U.esc(App.home()) + '" target="_blank" rel="noopener">Get the newest version</a>.' : "Get a newer version before you rely on it.") + "</p>";
  };
  App.update = function (mutator, opts) {
    mutator(App.state);
    App.save();
    App.recompute();
    if (!opts || opts.render !== false) App.render(opts && opts.keepFocus);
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
    App.state = App.eng.defaultState();
    App.save(); App.recompute(); App.go("overview");
    EVTN.onboard.open(App);
  };
  App.go = function (route) {
    App.ui.route = route;
    App.ui.navOpen = false;
    if (location.hash !== "#" + route) history.replaceState(null, "", "#" + route);
    App.render();
    window.scrollTo(0, 0);
    var v = U.$("#view");
    if (v) v.focus({ preventScroll: true });
  };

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
  /* Options for the main (1) or comparison (2) factory: the company's vehicle plants by country, then any country. */
  App.factoryOptions = function (which, companyId) {
    var eng = App.eng, co = App.companies, P = App.state.program, c = co.get(companyId !== undefined ? companyId : P.company);
    var sel = App.factoryKey(which), block = which === 2 ? P.assembly : null, html = which === 2 ? opt("", "None", sel) : "";
    if (c) {
      c.countries.forEach(function (cc) {
        var ps = c.vehiclePlants.filter(function (p) { return p.country === cc && co.canAssemble(p); });
        if (!ps.length) return;
        html += '<optgroup label="' + U.esc(c.name + " in " + eng.countryName(cc)) + '">' + ps.map(function (p) {
          return opt(p.id, p.name + (p.status !== "operating" ? " (" + co.STATUS_LABEL[p.status].toLowerCase() + ")" : ""), sel, cc === block);
        }).join("") + "</optgroup>";
      });
    }
    html += '<optgroup label="' + (c ? "Another location" : "Any location") + '">' + eng.assemblyCountries().slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; }).map(function (x) {
      return opt("country:" + x.code, (c ? "A new site in " : "") + x.name, sel, x.code === block);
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

  /* ------------------------------------------------------------------ shell */
  function buildShell() {
    var root = document.getElementById("app");
    root.innerHTML =
      '<a class="skip" href="#view">Skip to content</a>' +
      '<div class="shell" id="shell">' +
        '<aside class="side" id="side" aria-label="Main navigation"></aside>' +
        '<div class="side-scrim" id="side-scrim" hidden></div>' +
        '<div class="main">' +
          '<header class="topbar" id="topbar"></header>' +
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
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape") return;
      if (EVTN.onboard && EVTN.onboard.isOpen()) { EVTN.onboard.close(); return; }
      if (App.ui.navOpen) { App.ui.navOpen = false; renderSide(); return; }
      App.closeDrawer();
    });
    var t = U.store.get("evtn.theme");
    if (t) document.documentElement.setAttribute("data-theme", t);
  }

  App.render = function () {
    renderChrome();
    var view = EVTN.views[App.ui.route] || EVTN.views.overview;
    var el = U.$("#view");
    var y = window.scrollY;
    el.innerHTML = "";
    el.className = "view view-" + App.ui.route;
    view.render(el, App);
    App.stackTables(el);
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

  function renderSide() {
    var P = App.state.program, c = App.companies.get(P.company), m = App.eng.meta, html = "", group = null;
    ROUTES.forEach(function (r) {
      if (r.group !== group) { group = r.group; if (group) html += '<div class="side-group">' + U.esc(group) + "</div>"; }
      var on = App.ui.route === r.id;
      html += '<a class="side-link' + (on ? " on" : "") + '" href="#' + r.id + '" data-route="' + r.id + '"' + (on ? ' aria-current="page"' : "") + ">" + U.icon(r.icon, 18) + "<span>" + U.esc(r.label) + "</span></a>";
    });
    var side = U.$("#side");
    side.innerHTML =
      '<div class="side-brand"><span class="mark" aria-hidden="true">' + U.icon("layers", 18) + '</span><span>EV Tariff Navigator</span>' +
        '<button class="icon-btn side-x" id="side-x" aria-label="Close navigation">' + U.icon("close", 18) + "</button></div>" +
      '<button class="side-company" id="side-company" title="Change company">' +
        '<span class="co-avatar" aria-hidden="true">' + (c ? U.esc(c.name.charAt(0)) : U.icon("factory", 16)) + "</span>" +
        '<span class="co-meta"><span class="tiny muted">Company</span><span class="co-name">' + U.esc(c ? c.name : "Choose one") + "</span></span>" + U.icon("chevron", 16) + "</button>" +
      '<nav class="side-nav" aria-label="Sections">' + html + "</nav>" +
      '<div class="side-foot">' +
        '<button class="badge-ver" id="ver-btn" title="Open the source version and audit trail">' + U.icon("database", 14) + " " + "Tariff data of " + U.esc(U.fmtDate(m.pulled_at)) + "</button>" +
        '<button class="link small" id="about-btn">About this tool</button>' +
      "</div>";
    U.$("#shell").classList.toggle("nav-open", !!App.ui.navOpen);
    U.$("#side-scrim").hidden = !App.ui.navOpen;
    U.$all("a.side-link", side).forEach(function (a) { a.onclick = function (e) { e.preventDefault(); App.go(a.getAttribute("data-route")); }; });
    U.$("#side-company").onclick = function () { App.ui.navOpen = false; EVTN.onboard.open(App); };
    U.$("#side-x").onclick = function () { App.ui.navOpen = false; renderSide(); };
    U.$("#ver-btn").onclick = App.openAudit;
    U.$("#about-btn").onclick = App.openAbout;
  }

  function renderTop() {
    var r = routeOf(App.ui.route) || ROUTES[0];
    U.$("#topbar").innerHTML =
      '<button class="icon-btn menu-btn" id="menu-btn" aria-label="Open navigation" aria-expanded="' + (!!App.ui.navOpen) + '">' + U.icon("menu", 20) + "</button>" +
      "<h1>" + U.esc(r.label) + "</h1>" +
      '<div class="top-actions">' +
        '<label class="top-search"><span class="sr-only">Find a part or tariff code</span>' + U.icon("search", 16) + '<input type="search" id="top-q" placeholder="Find a part or tariff code" autocomplete="off"></label>' +
        '<button class="icon-btn top-find" id="top-find" aria-label="Find a part">' + U.icon("search", 20) + "</button>" +
        '<button class="icon-btn" id="theme-btn" aria-label="Switch light or dark theme" title="Theme">' + U.icon("theme", 18) + "</button>" +
      "</div>";
    U.$("#menu-btn").onclick = function () { App.ui.navOpen = true; renderSide(); var f = U.$("#side .side-link.on") || U.$("#side .side-link"); if (f) f.focus(); };
    U.$("#top-q").onkeydown = function (e) {
      if (e.key !== "Enter" || !e.target.value.trim()) return;
      App.ui.finder = Object.assign(App.ui.finder || { kinds: "all" }, { q: e.target.value.trim(), family: null });
      App.go("finder");
    };
    U.$("#top-find").onclick = function () { App.go("finder"); var q = U.$("#fd-q"); if (q) q.focus(); };
    U.$("#theme-btn").onclick = function () {
      var cur = document.documentElement.getAttribute("data-theme");
      var dark = cur ? cur === "dark" : window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
      var next = dark ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      U.store.set("evtn.theme", next);
      if (App.ui.route === "systems") App.render();
    };
  }

  /* The company and factories every page works on, always one change away. */
  function renderCtx() {
    var P = App.state.program, N = App.network, two = N && N.two, el = U.$("#ctxbar");
    var o1 = App.analysis.overall, o2 = two ? N.plants[1].analysis.overall : null, c = App.companies.get(P.company);
    // The Company & factories page has the same choices in its first card.
    el.hidden = App.ui.route === "factories";
    if (el.hidden) { el.innerHTML = ""; return; }
    el.classList.toggle("open", !!App.ui.ctxOpen);
    el.innerHTML = '<div class="ctx-mini"><span class="ctx-sum"><span class="tiny muted">' + U.esc(c ? c.name : "No company chosen") + " · parts tariff " + U.pct(o1.rate) + (two ? " · " + U.pct(o2.rate) : "") + "</span>" +
        "<b>" + U.esc(N.plants[0].name) + (two ? " vs " + U.esc(N.plants[1].name) : "") + "</b></span>" +
        '<button class="btn sm" id="ctx-toggle" aria-expanded="' + (!!App.ui.ctxOpen) + '">' + (App.ui.ctxOpen ? "Done" : "Change") + "</button></div>" +
      '<div class="ctx" role="group" aria-label="Company and factories">' +
      '<label class="ctx-item co"><span>Company</span><select id="ctx-co">' + App.companyOptions(P.company) + "</select></label>" +
      '<label class="ctx-item"><span>Main factory</span><select id="ctx-f1">' + App.factoryOptions(1) + "</select></label>" +
      '<label class="ctx-item"><span>Compare with</span><select id="ctx-f2">' + App.factoryOptions(2) + "</select></label>" +
      '<div class="ctx-stat" title="Average tariff on the parts list, weighted by part value">' +
        '<span class="tiny muted">Parts tariff</span><span class="ctx-v">' + U.pct(o1.rate) + (two ? ' <span class="muted">·</span> ' + U.pct(o2.rate) : "") + "</span>" +
        '<span class="tiny muted">' + (two ? "main · comparison" : "main factory") + "</span></div>" +
      "</div>";
    U.$("#ctx-toggle").onclick = function () { App.ui.ctxOpen = !App.ui.ctxOpen; renderCtx(); };
    U.$("#ctx-co").onchange = function (e) { App.setCompany(e.target.value); };
    U.$("#ctx-f1").onchange = function (e) { App.setFactory(1, e.target.value); };
    U.$("#ctx-f2").onchange = function (e) { App.setFactory(2, e.target.value); };
  }

  function renderFooter() {
    var m = App.eng.meta;
    U.$("#foot").innerHTML = "<p>" + U.esc(m.label) + " (snapshot " + U.esc(m.snapshot_id) + ", hash " + U.esc(m.snapshot_hash.slice(0, 12)) + "). An independent planning tool, not legal advice: confirm classification, origin and rates with a licensed customs broker before filing. Plant locations come from public sources; not endorsed by any automaker. " +
      '<button class="link" id="foot-audit">Audit trail</button> · <button class="link" id="foot-about">About</button> · ' + (App.issues() ? '<a class="link" href="' + U.esc(App.issues()) + '" target="_blank" rel="noopener">Report an error</a> · ' : "") + '<button class="link" id="foot-reset">Start over</button></p>';
    U.$("#foot-audit").onclick = App.openAudit;
    U.$("#foot-about").onclick = App.openAbout;
    U.$("#foot-reset").onclick = function () { App.confirm("Start over?", "Your company, factories, parts list and saved scenarios go back to the defaults, and the company picker opens. This cannot be undone.", "Start over", App.reset); };
  }

  /* ------------------------------------------------------------------ drawers */
  var lastFocus = null;
  App.openDrawer = function (html, onMount) {
    lastFocus = document.activeElement;
    var d = U.$("#drawer"), s = U.$("#scrim");
    U.$("#drawer-in").innerHTML = '<button class="icon-btn drawer-x" id="drawer-x" aria-label="Close">' + U.icon("close", 20) + "</button>" + html;
    d.hidden = false; s.hidden = false;
    document.body.classList.add("noscroll");
    U.$("#drawer-x").onclick = App.closeDrawer;
    d.scrollTop = 0;
    if (onMount) onMount(U.$("#drawer-in"));
    App.stackTables(U.$("#drawer-in"));
    setTimeout(function () { U.$("#drawer-x").focus(); }, 30);
  };
  App.closeDrawer = function () {
    var d = U.$("#drawer");
    if (!d || d.hidden) return;
    d.hidden = true; U.$("#scrim").hidden = true;
    document.body.classList.remove("noscroll");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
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

  /* Stacked rate breakdown table for a part import or a vehicle import. */
  App.breakdownTable = function (imp, kind) {
    var rows = [];
    rows.push("<tr><td><b>" + U.esc(imp.base.label) + "</b>" + (imp.base.note ? '<div class="muted small">' + U.esc(imp.base.note) + "</div>" : "") + "</td><td class=num>" + U.pct(imp.base.rate, 2) +
      "</td><td>" + U.confBadge(imp.base.conf) + " " + srcPills(imp.base.sources) + "</td></tr>");
    imp.layers.forEach(function (L) {
      var rateTxt = L.rate === null ? "n/q" : L.mode === "cap_inclusive" ? "+" + U.pct(L.additional, 2) + " (cap " + U.pct(L.rate, 1) + ")" : "+" + U.pct(L.additional, 2);
      rows.push("<tr><td>" + U.esc(L.label) + (L.status !== "in_force" ? ' <span class="tag">' + U.esc(L.status) + "</span>" : "") +
        (L.baseLabel && L.baseLabel !== "full value" ? '<div class="muted small">Applied to ' + U.esc(L.baseLabel) + "</div>" : "") +
        (L.note ? '<div class="muted small">' + U.esc(L.note) + "</div>" : "") + (L.stacking ? '<div class="muted small">Stacking: ' + U.esc(L.stacking) + "</div>" : "") +
        "</td><td class=num>" + rateTxt + "</td><td>" + U.confBadge(L.conf) + " " + srcPills(L.sources) + "</td></tr>");
    });
    rows.push('<tr class="total"><td>Total duty</td><td class=num>' + U.pct(imp.totalRate, 2) + "</td><td></td></tr>");
    if (imp.elected) rows.push('<tr class="fee"><td>Without certifying the part for US vehicle production' +
      '<div class="muted small">The importer certifies that the part will be used to build or repair vehicles in the US. You can switch this off in Setup.</div></td><td class=num>' +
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
    return '<div class="tbl-wrap"><table class="tbl breakdown"><thead><tr><th>Layer</th><th class=num>Rate</th><th>Verification · sources</th></tr></thead><tbody>' + rows.join("") + "</tbody></table></div>" + foot;
  };

  /* Every tariff code the catalog holds for a part, the importing country's first. */
  App.codesBlock = function (lv) {
    var c = lv.code, k = lv.codes, rows = [];
    rows.push("<tr><th>" + U.esc(c.scheme) + ' <span class="muted small">(used in ' + U.esc(App.analysis.assemblyName) + ")</span></th><td><b class=\"mono\">" + U.esc(c.code) + "</b>" +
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
    return '<div class="tbl-wrap"><table class="tbl compact origins"><thead><tr><th>Source from</th><th class=num>Tariff</th><th>How</th><th>Layers on top</th><th>Makes this part?</th>' + (o.use ? "<th></th>" : "") + "</tr></thead><tbody>" +
      opts.map(function (x, i) {
        var how = x.domestic ? "No import (same customs territory)" : x.pref ? "Preference: " + x.pref : x.base === "MFN" ? "MFN rate" : x.base;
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

  App.openPart = function (lineId) {
    var x = App.result.lines.filter(function (l) { return l.line.id === lineId; })[0];
    var lv = App.analysis.lines.filter(function (l) { return l.id === lineId; })[0];
    if (!x || !lv) return;
    var imp = x.imp, l = x.line, eng = App.eng, row = eng.catalog[l.hs] || {};
    var allSrc = [].concat(imp.base.sources || []);
    imp.layers.forEach(function (L) { allSrc = allSrc.concat(L.sources); });
    var showAll = !!App.ui.partAll;
    var html = '<h2 id="drawer-title">' + U.esc(l.name) + "</h2>" +
      '<p class="muted">' + U.esc(row.desc || "") + "</p>" +
      "<h3>Tariff codes</h3>" + App.codesBlock(lv) +
      "<h3>Today: " + U.esc(eng.countryName(x.origin)) + " → " + U.esc(App.analysis.assemblyName) + " " + U.rateChip(imp.totalRate, imp.domestic) + "</h3>" +
      (imp.prefNote ? '<p class="note">' + U.esc(imp.prefNote) + "</p>" : "") +
      (imp.domestic ? '<p>No import: the part is sourced inside the assembly customs territory.</p>' : App.breakdownTable(imp, "part")) +
      (row.note ? '<p class="note">' + U.esc(row.note) + "</p>" : "") + plant2Block(lineId) +
      '<h3>Tariff by sourcing country</h3><p class="muted small">Same part into ' + U.esc(App.analysis.assemblyName) + ", lowest tariff first. " +
        (showAll ? "Every origin country in the data." : "Countries that realistically supply this part (the parts library's regional sources, nearby hubs and major exporters).") + "</p>" +
      '<label class="check"><input type="checkbox" id="dw-all"' + (showAll ? " checked" : "") + "><span>Show every country</span></label>" +
      '<div id="dw-origins">' + App.originTable(App.src.originRanking(App.state, l, showAll), { use: true, best: lv.gain > 0 ? lv.best.origin : null }) + "</div>" +
      '<p class="muted small">Rates assume the supplier certifies origin where a trade agreement applies. A move can also change vehicle duties through rules of origin: the Overview and What-if scenarios show the program effect.</p>' +
      "<h3>Sources</h3>" + App.sourceList(allSrc);
    App.openDrawer(html, function (root) {
      function wire() {
        U.$all("button[data-use]", root).forEach(function (b) {
          b.onclick = function () {
            var o = b.getAttribute("data-use");
            App.update(function (s) { s.bom.forEach(function (y) { if (y.id === l.id) { y.origin = o; y.mode = App.eng.defaultMode(o, s.program.assembly, y.mode); } }); });
            App.closeDrawer();
            U.toast(l.name + " now sourced from " + App.eng.countryName(o));
          };
        });
      }
      wire();
      var o2sel = U.$("#dw-o2", root);
      if (o2sel) o2sel.onchange = function () {
        var v = o2sel.value;
        App.update(function (s) { s.bom.forEach(function (y) { if (y.id === l.id) { if (v) y.origin2 = v; else delete y.origin2; } }); });
        App.openPart(l.id);
        U.toast(v ? "The comparison factory now buys " + l.name + " from " + App.eng.countryName(v) : "The comparison factory buys " + l.name + " from the main factory's supplier country");
      };
      U.$("#dw-all", root).onchange = function (e) {
        App.ui.partAll = e.target.checked;
        U.$("#dw-origins", root).innerHTML = App.originTable(App.src.originRanking(App.state, l, App.ui.partAll), { use: true, best: lv.gain > 0 ? lv.best.origin : null });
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
    return "<h3>Into the comparison factory: " + U.esc(lv2.originName) + " → " + U.esc(P2.name) + " " + U.rateChip(lv2.rate, lv2.domestic) + "</h3>" +
      '<label class="fld inline"><span>The comparison factory buys it from</span><select id="dw-o2">' + o2 + "</select></label>" +
      '<p class="small">Tariff code there: <b class="mono">' + U.esc(lv2.code.code) + "</b> (" + U.esc(lv2.code.scheme) + ")" + (lv2.code.note ? ' <span class="muted">' + U.esc(lv2.code.note) + "</span>" : "") + "</p>" +
      (x2 && !x2.imp.domestic ? "<details><summary>Rate breakdown in " + U.esc(P2.name) + "</summary>" + App.breakdownTable(x2.imp, "part") + "</details>" : "") +
      "<h3>This part along each route</h3><p class=\"muted small\">Its own rate into the plant, less any duty refunded when the car is exported, plus the car's duty in the market, which the part's value pays as part of the car. Built where it is sold, a car pays no car duty. Lower total marked.</p>" +
      App.partRoutesTable(lineId);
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
    var html = '<h2 id="drawer-title">Vehicle duty: ' + U.esc(eng.countryName(res.assembly)) + " → " + U.esc(m.name) + "</h2>" +
      '<p class="muted">' + (v.domestic ? "Domestic sale" : "Finished-vehicle import duty, " + U.esc(v.valuation) + " valuation") + (v.hts ? " · tariff line " + U.esc(v.hts) : "") + "</p>" +
      (m.blocked ? '<p class="alert crit">' + U.icon("stop", 14) + " " + U.esc(m.blockReason) + "</p>" : "") +
      (v.domestic ? "<p>No import duty: the vehicle is sold inside the assembly customs territory. Parts duties still apply at the plant.</p>" : "<h3>Stacked rate breakdown</h3>" + App.breakdownTable(v, "vehicle")) +
      (v.zone ? '<p class="note">Built in a Saudi special economic zone: the car counts as a foreign good for Saudi and GCC customs.</p>' : "") +
      (rf && !v.domestic ? "<h3>Duty on parts when this car is exported</h3><p>" + U.esc(rf.label) + (m.refund.amount > 0 ? ": <b>" + U.pct(m.refund.share * 100, 0) + "</b> of the plant's parts duty comes back." : ".") + "</p>" +
        (rf.sources && rf.sources.length ? App.sourceList(rf.sources) : "") : "") +
      (v.roo.length ? "<h3>Rules of origin</h3>" + roo : v.domestic ? "" : '<p class="muted">No trade agreement between the assembly territory and this market: MFN applies.</p>') +
      ((v.pendingAgreements || []).length ? '<p class="note">Pending agreements (not applied): ' + v.pendingAgreements.map(function (a) { return U.esc(a.name); }).join("; ") + "</p>" : "") +
      "<h3>Sources</h3>" + App.sourceList(allSrc.concat(v.roo.reduce(function (a, r) { return a.concat(r.sources || []); }, [])));
    App.openDrawer(html);
  };

  App.openImp = function (imp, title) {
    var allSrc = [].concat(imp.base.sources || []);
    imp.layers.forEach(function (L) { allSrc = allSrc.concat(L.sources); });
    App.openDrawer('<h2 id="drawer-title">' + U.esc(title) + "</h2>" + (imp.prefNote ? '<p class="note">' + U.esc(imp.prefNote) + "</p>" : "") +
      "<h3>Stacked rate breakdown</h3>" + App.breakdownTable(imp, "part") + "<h3>Sources</h3>" + App.sourceList(allSrc));
  };

  App.openAudit = function () {
    var eng = App.eng, m = eng.meta, S = eng.snapshot;
    var byJur = {};
    S.sources.forEach(function (s) { (byJur[s.jurisdiction] = byJur[s.jurisdiction] || []).push(s); });
    var html = '<h2 id="drawer-title">Source version and audit trail</h2>' +
      '<div class="audit-grid">' +
        akv("Data version", m.label) + akv("Snapshot id", m.snapshot_id) + akv("Pulled from sources", U.fmtDate(m.pulled_at)) + akv("Built on", m.built_at.replace("T", " ").replace("Z", " UTC")) +
        akv("Built", m.mode === "curated" ? "From curated files only" : "From official tariffs and curated rules") + akv("Snapshot hash (SHA-256)", '<code class="hash">' + U.esc(m.snapshot_hash) + "</code>") +
      "</div>" + liveSection(m) +
      "<h3>What is in this snapshot</h3><p>" + Object.keys(m.counts).map(function (k) { return "<span class=\"pill\">" + m.counts[k] + " " + U.esc(k.replace(/_/g, " ")) + "</span>"; }).join(" ") + "</p>" +
      "<h3>Verification of sources</h3><p>" + Object.keys(m.source_verification).map(function (k) { return U.confBadge(k) + " " + m.source_verification[k]; }).join(" &nbsp; ") + '</p><p class="muted small">Official = read on the issuing agency\'s site or official journal. Secondary = reported by law firms, trade press or agencies summarising the official act. Curated = assembled by this tool from tariff schedules and agreement texts; confirm before filing.</p>' +
      '<h3>Dataset hashes</h3><div class="tbl-wrap"><table class="tbl compact"><tbody>' + Object.keys(m.dataset_hashes).map(function (k) { return "<tr><td>" + U.esc(k) + '</td><td><code class="hash">' + U.esc(m.dataset_hashes[k].slice(0, 24)) + "…</code></td></tr>"; }).join("") + "</tbody></table></div>" +
      "<h3>Sources by jurisdiction</h3>" + Object.keys(byJur).sort().map(function (j) {
        return "<details><summary><b>" + U.esc(j) + "</b> · " + byJur[j].length + " sources</summary>" + App.sourceList(byJur[j].map(function (s) { return s.id; })) + "</details>";
      }).join("") +
      '<h3>How to refresh</h3><p class="small">Run <code>python -m evtariff.build_snapshot --live</code> in <code>pipeline/</code> where the network can reach hts.usitc.gov, federalregister.gov and trade-tariff.service.gov.uk. The build writes a new snapshot id, hashes every dataset, and the alert job compares it with the previous snapshot for the HTS codes in saved BOMs.</p>';
    App.openDrawer(html);
  };
  App.openAbout = function () {
    var m = App.eng.meta, co = App.companies;
    App.openDrawer('<h2 id="drawer-title">About EV Tariff Navigator</h2>' +
      "<p>A free planning tool for supply managers: the tariff code and the tariff % on every part of an EV, from every sourcing country into your factories, and the duty on the finished car in each market. It shows percentages and codes only, never prices.</p>" +
      "<h3>Where the numbers come from</h3><p>Part tariffs come from the official schedules of the US, UK, EU, Canada, Mexico, Japan and China; duty rules from the Federal Register, other official journals and cited secondary sources, in a versioned snapshot: " + U.esc(m.label) + ", snapshot " + U.esc(m.snapshot_id) + '. <button class="link" id="ab-audit">Open the audit trail</button>.</p>' +
      "<p>Factory locations of " + co.list().length + " automakers come from their public websites and press coverage (as of " + U.esc(U.fmtDate(co.asOf)) + "). They only pre-fill where a vehicle is built: tariff rates never depend on the company, and the default parts list is a generic EV, not any company's bill of materials.</p>" +
      "<h3>Independent, not advice</h3><p>This is an independent project, not endorsed or sponsored by any automaker; company names identify public plant locations only and belong to their owners. It is not legal or customs advice: confirm classification, origin and rates with a licensed customs broker before you file.</p>" +
      "<h3>Your data</h3><p>Everything you enter stays in this browser (local storage). Nothing is sent anywhere: the page makes no network requests.</p>" +
      (App.issues() ? '<h3>Found something wrong?</h3><p>A wrong rate, code or plant: <a href="' + U.esc(App.issues()) + '" target="_blank" rel="noopener">report it here</a> with a link to the source.</p>' : ""),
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
