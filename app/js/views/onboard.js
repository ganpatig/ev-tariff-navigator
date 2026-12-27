/* First-visit setup (and "Pick a company"): 1. which automaker, 2. which factories and markets. Opens as a dialog over
   the app; skipping keeps a neutral program (one plant in the US). Nothing is sent anywhere. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  var U = EVTN.util;
  var app = null, st = null, lastFocus = null;

  function isOpen() { var m = U.$("#modal"); return !!(m && !m.hidden); }
  function close() {
    var m = U.$("#modal");
    if (!m || m.hidden) return;
    m.hidden = true; m.innerHTML = "";
    U.$("#shell").inert = false;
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
    U.$("#shell").inert = true;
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

  function stepCompany() {
    var list = app.companies.list(), q = st.q.toLowerCase();
    var shown = list.filter(function (c) { return !q || (c.name + " " + (c.group || "")).toLowerCase().indexOf(q) >= 0; });
    return '<h2 id="ob-title" tabindex="-1">Which automaker are you with?</h2>' +
      '<p class="muted">This loads its public factory list. Next you choose the factories and markets. Nothing you enter leaves this browser.</p>' +
      '<label class="ob-search">' + U.icon("search", 16) + '<input type="search" id="ob-q" placeholder="Search ' + list.length + ' automakers" value="' + U.esc(st.q) + '" aria-label="Search automakers" autocomplete="off"></label>' +
      '<div class="co-grid">' + shown.map(function (c) {
        return '<button class="co-tile' + (st.company === c.id ? " on" : "") + '" data-co="' + U.esc(c.id) + '"><span class="co-avatar" aria-hidden="true">' + U.esc(c.name.charAt(0)) + "</span>" +
          "<span><b>" + U.esc(c.name) + '</b><span class="muted small">' + c.plants.length + (c.plants.length === 1 ? " site in " : " sites in ") + c.countries.length + (c.countries.length === 1 ? " country" : " countries") + "</span></span></button>";
      }).join("") +
        '<button class="co-tile ghost" data-co=""><span class="co-avatar" aria-hidden="true">' + U.icon("plus", 16) + '</span><span><b>Not listed</b><span class="muted small">Choose countries yourself</span></span></button></div>' +
      (shown.length ? "" : '<p class="muted">No automaker matches “' + U.esc(st.q) + "”.</p>") +
      '<div class="ob-foot"><button class="btn ghost" id="ob-skip">Skip for now</button><span class="muted small">Factory lists as of ' + U.esc(U.fmtDate(app.companies.asOf)) + ", from public sources. Not endorsed by any automaker.</span></div>";
  }

  function keyCountry(k) {
    if (!k) return "";
    if (String(k).indexOf("country:") === 0) return String(k).slice(8);
    var hit = app.companies.plant(k);
    return hit ? hit.plant.country : "";
  }

  function stepFactories() {
    var c = app.companies.get(st.company), eng = app.eng, id = c ? c.id : "", main = keyCountry(st.main);
    return '<h2 id="ob-title" tabindex="-1">' + (c ? "Where does " + U.esc(c.name) + " build this car?" : "Where is the car built?") + "</h2>" +
      '<p class="muted">Tariffs depend on the country, so any site in the same country gives the same rates. You can change all of this later.</p>' +
      '<div class="ob-pick"><label class="fld"><span>Main factory</span><select id="ob-main">' + app.factoryOptions(1, { company: id, sel: st.main, main: main }) + "</select></label>" +
        '<label class="fld"><span>Compare it with (optional)</span><select id="ob-cmp">' + app.factoryOptions(2, { company: id, sel: st.compare, main: main }) + "</select></label></div>" +
      "<h3>Where is it sold?</h3>" +
      '<div class="mk-chips" role="group" aria-label="Sales markets">' + eng.marketList().map(function (x) {
        var on = st.markets.indexOf(x.code) >= 0;
        return '<button class="mk-chip' + (on ? " on" : "") + '" data-mk="' + x.code + '" aria-pressed="' + on + '">' + (on ? U.icon("check", 14) + " " : "") + U.esc(x.name) + "</button>";
      }).join("") + "</div>" +
      '<div class="ob-foot"><button class="btn ghost" id="ob-back">Back</button>' +
        '<button class="btn primary" id="ob-start"' + (st.markets.length ? "" : " disabled") + ">Show my tariffs</button></div>";
  }

  function finish() {
    var App = app, next = App.companies.apply(App.state, st.company || "", { main: st.main, compare: st.compare || "", markets: st.markets });
    close();
    var c = App.companies.get(st.company);
    App.setState(next, (c ? c.name + " loaded" : "Factories set") + ". To pick other factories or markets, press Change at the top.");
    if (App.ui.route !== "overview") App.go("overview");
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
    var main = U.$("#ob-main", m), cmp = U.$("#ob-cmp", m);
    if (main) main.onchange = function () { st.main = main.value; if (keyCountry(st.compare) === keyCountry(st.main)) st.compare = ""; redraw("#ob-main"); };
    if (cmp) cmp.onchange = function () { st.compare = cmp.value; };
    U.$all("[data-mk]", m).forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute("data-mk"), i = st.markets.indexOf(k);
        if (i >= 0) st.markets.splice(i, 1); else st.markets.push(k);
        redraw('[data-mk="' + k + '"]');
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
