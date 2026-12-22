/* First-visit setup (and "change company"): 1. which automaker, 2. which factories and markets. Opens as a dialog over
   the app; skipping keeps a neutral program (one plant in the US). Nothing is sent anywhere. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  var U = EVTN.util;
  var app = null, st = null, lastFocus = null;
  var EV_TXT = { yes: "builds EVs", planned: "EVs planned", no: "", "": "" };

  function isOpen() { var m = U.$("#modal"); return !!(m && !m.hidden); }
  function close() {
    var m = U.$("#modal");
    if (!m || m.hidden) return;
    m.hidden = true; m.innerHTML = "";
    document.body.classList.remove("noscroll");
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  /* opts.auto: opened on page load, not by the user. Embedded pages may not move focus without a user action, so the
     dialog then waits for the first click or key before it takes focus. */
  function open(App, step, opts) {
    app = App;
    lastFocus = document.activeElement;
    var P = App.state.program;
    st = { step: step || 1, company: P.company || null, q: "", noFocus: !!(opts && opts.auto),
      main: App.factoryKey(1), compare: App.factoryKey(2), markets: P.markets.map(function (m) { return m.code; }) };
    var m = U.$("#modal");
    m.hidden = false;
    document.body.classList.add("noscroll");
    draw();
  }

  function pickDefaults(id) {
    var d = app.companies.defaults(id);
    st.main = d.main || "country:US";
    st.compare = d.compare || "";
    st.markets = d.markets.slice();
  }

  /* A new step starts at its top with the focus on its title; a redraw within a step keeps its place. */
  function draw() {
    var m = U.$("#modal"), box = U.$(".modal", m), top = box && st.drawn === st.step ? box.scrollTop : 0, fresh = st.drawn !== st.step;
    m.innerHTML = '<div class="modal" role="dialog" aria-modal="true" aria-labelledby="ob-title">' + (st.step === 1 ? stepCompany() : stepFactories()) + "</div>";
    wire(m);
    U.$(".modal", m).scrollTop = top;
    if (fresh && !st.noFocus) U.$("#ob-title", m).focus({ preventScroll: true });
    st.drawn = st.step;
    st.noFocus = false;   // later redraws follow a click or a key press
  }

  function head(n) {
    return '<div class="ob-steps" aria-hidden="true"><span class="' + (n === 1 ? "on" : "done") + '">1 Company</span><span class="' + (n === 2 ? "on" : "") + '">2 Factories &amp; markets</span></div>';
  }

  function stepCompany() {
    var list = app.companies.list(), q = st.q.toLowerCase();
    var shown = list.filter(function (c) { return !q || (c.name + " " + (c.group || "")).toLowerCase().indexOf(q) >= 0; });
    return head(1) +
      '<h2 id="ob-title" tabindex="-1">Which automaker are you with?</h2>' +
      '<p class="muted">See the tariff code and tariff of every EV part, from any supplier country into your factories, and the duty on the finished car. Pick your company to load its public factory list, or choose countries yourself. Nothing you enter leaves this browser.</p>' +
      '<label class="ob-search">' + U.icon("search", 16) + '<input type="search" id="ob-q" placeholder="Search ' + list.length + ' automakers" value="' + U.esc(st.q) + '" aria-label="Search automakers" autocomplete="off"></label>' +
      '<div class="co-grid" role="list">' + shown.map(function (c) {
        var us = c.vehiclePlants.filter(function (p) { return p.country === "US"; }).length;
        return '<button class="co-tile' + (st.company === c.id ? " on" : "") + '" data-co="' + U.esc(c.id) + '" role="listitem">' +
          '<span class="co-tile-h"><span class="co-avatar" aria-hidden="true">' + U.esc(c.name.charAt(0)) + "</span><b>" + U.esc(c.name) + "</b></span>" +
          '<span class="muted small">' + c.plants.length + (c.plants.length === 1 ? " site in " : " sites in ") + c.countries.length + (c.countries.length === 1 ? " country" : " countries") + (us ? " · " + us + " US vehicle " + (us === 1 ? "plant" : "plants") : "") + "</span>" +
          (c.evPlants ? '<span class="tiny muted">' + c.evPlants + " building EVs or batteries</span>" : "") + "</button>";
      }).join("") +
        (shown.length ? "" : '<p class="muted">No automaker matches "' + U.esc(st.q) + '". Pick "My company is not listed" below.</p>') +
      "</div>" +
      '<div class="co-grid alt">' +
        '<button class="co-tile ghost" data-co=""><span class="co-tile-h"><span class="co-avatar" aria-hidden="true">' + U.icon("plus", 16) + "</span><b>My company is not listed</b></span>" +
          '<span class="muted small">A supplier, a start-up or another automaker: choose any countries as factories.</span></button>' +
      "</div>" +
      '<div class="ob-foot"><button class="btn ghost" id="ob-skip">Skip for now</button><span class="muted small">Plant lists as of ' + U.esc(U.fmtDate(app.companies.asOf)) + ". Not endorsed by any automaker.</span></div>";
  }

  function factoryRows(c) {
    var co = app.companies, eng = app.eng;
    var rows = c ? c.vehiclePlants.filter(co.canAssemble) : [];
    var lastCountry = null;
    var html = rows.slice().sort(function (a, b) { return c.countries.indexOf(a.country) - c.countries.indexOf(b.country); }).map(function (p) {
      var grp = p.country !== lastCountry ? '<tr class="grp"><th colspan="3">' + U.esc(eng.countryName(p.country)) + "</th></tr>" : "";
      lastCountry = p.country;
      var k = p.id, main = st.main === k, cmp = st.compare === k;
      var mainCountry = keyCountry(st.main);
      return grp + "<tr><td><b>" + U.esc(p.name) + '</b><div class="muted tiny">' + U.esc(p.place) +
          (p.status !== "operating" ? " · " + U.esc(co.STATUS_LABEL[p.status].toLowerCase()) : "") + (EV_TXT[p.ev] ? " · " + EV_TXT[p.ev] : "") + "</div></td>" +
        '<td class="ctr"><input type="radio" name="ob-main" value="' + U.esc(k) + '"' + (main ? " checked" : "") + ' aria-label="Main factory: ' + U.esc(p.name) + '"></td>' +
        '<td class="ctr"><input type="radio" name="ob-cmp" value="' + U.esc(k) + '"' + (cmp ? " checked" : "") + (p.country === mainCountry ? " disabled" : "") + ' aria-label="Compare with ' + U.esc(p.name) + '"></td></tr>';
    }).join("");
    var countries = eng.assemblyCountries().slice().sort(function (a, b) { return a.name < b.name ? -1 : 1; });
    var mainIsCountry = String(st.main).indexOf("country:") === 0, cmpIsCountry = String(st.compare).indexOf("country:") === 0;
    var sel = function (id, cur, none) {
      return '<select id="' + id + '" aria-label="' + (id === "ob-main-c" ? "Main factory country" : "Comparison country") + '">' + (none ? '<option value="">' + none + "</option>" : "") +
        countries.map(function (x) { return '<option value="country:' + x.code + '"' + ("country:" + x.code === cur ? " selected" : "") + ">" + U.esc(x.name) + "</option>"; }).join("") + "</select>";
    };
    html += '<tr class="ob-other"><td><b>' + (c ? "A new site in another country" : "A site in") + '</b><div class="ob-pick">' + sel("ob-main-c", mainIsCountry ? st.main : "country:US") + "</div></td>" +
      '<td class="ctr"><input type="radio" name="ob-main" value="other"' + (mainIsCountry ? " checked" : "") + ' aria-label="Main factory in the chosen country"></td><td class="ctr"></td></tr>' +
      '<tr class="ob-other"><td><b>Compare with a site in</b><div class="ob-pick">' + sel("ob-cmp-c", cmpIsCountry ? st.compare : "", "Choose a country…") + "</div></td><td></td>" +
      '<td class="ctr"><input type="radio" name="ob-cmp" value="other"' + (cmpIsCountry ? " checked" : "") + ' aria-label="Compare with the chosen country"></td></tr>' +
      '<tr><td><b>No comparison</b></td><td></td><td class="ctr"><input type="radio" name="ob-cmp" value=""' + (!st.compare ? " checked" : "") + ' aria-label="No comparison factory"></td></tr>';
    return html;
  }
  function keyCountry(k) {
    if (!k) return "";
    if (String(k).indexOf("country:") === 0) return String(k).slice(8);
    var hit = app.companies.plant(k);
    return hit ? hit.plant.country : "";
  }

  function stepFactories() {
    var c = app.companies.get(st.company), eng = app.eng;
    return head(2) +
      '<h2 id="ob-title" tabindex="-1">' + (c ? "Where does " + U.esc(c.name) + " build this vehicle?" : "Where is the vehicle built?") + "</h2>" +
      '<p class="muted">Choose the main factory, and another to compare if you like. Tariffs depend on the country: any site in the same country gives the same rates. You can change both any time from the bar at the top.</p>' +
      '<div class="tbl-wrap ob-tbl"><table class="tbl compact"><thead><tr><th>Factory</th><th class="ctr">Main</th><th class="ctr">Compare</th></tr></thead><tbody>' + factoryRows(c) + "</tbody></table></div>" +
      "<h3>Where is it sold?</h3>" +
      '<div class="mk-chips" role="group" aria-label="Sales markets">' + eng.marketList().map(function (x) {
        var on = st.markets.indexOf(x.code) >= 0;
        return '<button class="mk-chip' + (on ? " on" : "") + '" data-mk="' + x.code + '" aria-pressed="' + on + '">' + (on ? U.icon("check", 14) + " " : "") + U.esc(x.name) + "</button>";
      }).join("") + "</div>" +
      '<div class="ob-foot"><button class="btn ghost" id="ob-back">' + "Back</button>" +
        '<button class="btn primary" id="ob-start"' + (st.markets.length ? "" : " disabled") + ">Show my tariffs</button></div>";
  }

  function finish() {
    var App = app, base = App.state;
    var main = st.main === "other" ? U.$("#ob-main-c").value : st.main;
    var cmp = st.compare === "other" ? U.$("#ob-cmp-c").value : st.compare;
    var next = App.companies.apply(base, st.company || "", { main: main, compare: cmp || "", markets: st.markets });
    close();
    var c = App.companies.get(st.company);
    App.ui.route = "overview";
    if (location.hash !== "#overview") history.replaceState(null, "", "#overview");
    App.setState(next, c ? "Loaded " + c.name + "'s factories. Change them any time from the bar at the top." : "Factories set. Change them any time from the bar at the top.");
  }

  function wire(m) {
    var skip = U.$("#ob-skip", m);
    if (skip) skip.onclick = close;
    var q = U.$("#ob-q", m);
    if (q) q.oninput = U.debounce(function () { st.q = q.value; var pos = q.value.length; draw(); var n = U.$("#ob-q"); if (n) { n.focus(); n.setSelectionRange(pos, pos); } }, 150);
    U.$all("[data-co]", m).forEach(function (b) {
      b.onclick = function () {
        var id = b.getAttribute("data-co") || null;
        if (id !== st.company) { st.company = id; pickDefaults(id); }
        st.step = 2; draw();
      };
    });
    var back = U.$("#ob-back", m);
    if (back) back.onclick = function () { st.step = 1; draw(); };
    // After a redraw the focus goes back to the control that was used.
    var redraw = function (sel) { draw(); var n = U.$(sel, U.$("#modal")); if (n) n.focus({ preventScroll: true }); };
    U.$all('input[name="ob-main"]', m).forEach(function (r) {
      r.onchange = function () {
        st.main = r.value === "other" ? U.$("#ob-main-c", m).value : r.value;
        if (keyCountry(st.compare) === keyCountry(st.main)) st.compare = "";
        redraw('input[name="ob-main"]:checked');
      };
    });
    U.$all('input[name="ob-cmp"]', m).forEach(function (r) {
      r.onchange = function () { st.compare = r.value === "other" ? (U.$("#ob-cmp-c", m).value || "") : r.value; redraw('input[name="ob-cmp"]:checked'); };
    });
    var mc = U.$("#ob-main-c", m);
    if (mc) mc.onchange = function () { st.main = mc.value; if (keyCountry(st.compare) === keyCountry(st.main)) st.compare = ""; redraw("#ob-main-c"); };
    var cc = U.$("#ob-cmp-c", m);
    if (cc) cc.onchange = function () { st.compare = cc.value && keyCountry(cc.value) !== keyCountry(st.main) ? cc.value : ""; redraw("#ob-cmp-c"); };
    U.$all("[data-mk]", m).forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute("data-mk"), i = st.markets.indexOf(k);
        if (i >= 0) st.markets.splice(i, 1); else st.markets.push(k);
        draw();
        var again = U.$('[data-mk="' + k + '"]', U.$("#modal"));
        if (again) again.focus({ preventScroll: true });
      };
    });
    var start = U.$("#ob-start", m);
    if (start) start.onclick = finish;
    // Keep keyboard focus inside the dialog.
    m.onkeydown = function (e) {
      if (e.key !== "Tab") return;
      var f = U.$all("button:not([disabled]), input:not([disabled]), select", m);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
  }

  EVTN.onboard = { open: open, close: close, isOpen: isOpen };
})();
