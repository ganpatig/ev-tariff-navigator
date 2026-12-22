/* Vehicle & assumptions – what is built and the policy assumptions, with the supply-chain flow map. Where it is built
   and sold is chosen on the Company & factories page. Tariff percentages only: no prices or volumes are asked for. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  // Options that only change money amounts are hidden in this tariff-rate view. Drawback and the Section 232 offset
  // change the total tariff of a route (% of the car's value), so they are shown.
  var MONEY_ONLY = { net_45x: 1 };

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  EVTN.views.setup = {
    render: function (el, App) {
      var eng = App.eng, st = App.state, P = st.program, V = P.vehicle, A = App.analysis, N = App.network;
      var two = N && N.two;
      var ui = App.ui.setup || (App.ui.setup = { optsOpen: false, allOpts: false });
      // Options of the countries in play (factories and markets), any that are switched on, and the general ones.
      var inPlay = {};
      [P.assembly, P.plant2].concat(P.markets.map(function (m) { return m.code; })).forEach(function (c) { if (c) inPlay[eng.territoryOf(c) || c] = 1; });
      var allKeys = Object.keys(eng.optionsCatalog).filter(function (k) { return !MONEY_ONLY[k]; });
      var shownKeys = allKeys.filter(function (k) { var g = eng.optionsCatalog[k].group; return ui.allOpts || g === "General" || inPlay[g] || P.options[k]; });
      var optsHtml = shownKeys.map(function (k) {
        var o = eng.optionsCatalog[k];
        return '<label class="check"><input type="checkbox" data-opt="' + k + '"' + (P.options[k] ? " checked" : "") + "><span>" + U.esc(o.label) + ' <span class="muted small">(' + U.esc(o.group) + ")</span></span></label>";
      }).join("");
      var flowP = two && App.ui.flowPlant === 2 ? 2 : 1;

      el.innerHTML =
        '<div class="grid-2">' +
        '<section class="card">' +
          '<h2>The vehicle</h2><p class="muted">What is built decides which parts are in the list and how the finished car is classified. Where it is built and sold is set on <button class="link" data-go="factories">Company &amp; factories</button>. Everything recalculates as you edit.</p>' +
          '<div class="form-grid">' +
            '<label class="fld wide"><span>Program name</span><input id="f-name" value="' + U.esc(P.name) + '"></label>' +
            '<div class="fld wide"><span>Powertrain</span><div class="seg" role="group" aria-label="Powertrain">' + ["BEV", "PHEV", "HEV"].map(function (t) { return '<button data-vt="' + t + '" class="' + (V.vtype === t ? "on" : "") + '" aria-pressed="' + (V.vtype === t) + '">' + t + "</button>"; }).join("") + "</div></div>" +
            '<label class="fld"><span>Vehicle class</span><select id="f-class">' + opt("passenger", "Passenger car / SUV", V.vclass) + opt("light_truck", "Pickup / light commercial", V.vclass) + "</select></label>" +
            '<label class="fld"><span>Battery (kWh)</span><input type="number" id="f-kwh" min="5" max="250" step="1" value="' + V.kwh + '" inputmode="decimal"></label>' +
            '<label class="fld"><span>Cell chemistry</span><select id="f-chem">' + opt("NMC", "NMC / NCA", V.chemistry) + opt("LFP", "LFP", V.chemistry) + "</select></label>" +
            '<label class="fld"><span>Start of production (year)</span><input type="number" id="f-sop" min="2026" max="2035" step="1" value="' + P.sop_year + '" inputmode="numeric"></label>' +
            '<label class="fld"><span>Tariffs in force on</span><input type="date" id="f-date" value="' + U.esc(P.eval_date) + '"></label>' +
            '<label class="fld"><span>Maker group for cars built in China (EU countervailing duty)</span><select id="f-oem">' + eng.OEMS.map(function (o) { return opt(o.code, o.label, V.oem); }).join("") + "</select></label>" +
          "</div>" +
          '<details class="opts" id="f-opts"' + (ui.optsOpen ? " open" : "") + "><summary>Assumptions and policy options</summary>" + optsHtml +
            (shownKeys.length < allKeys.length || ui.allOpts ? '<p><button class="link small" id="f-allopts">' + (ui.allOpts ? "Show only the options for your factories and markets" : "Show the options for every country (" + (allKeys.length - shownKeys.length) + " more)") + "</button></p>" : "") +
            '<div class="form-grid"><label class="fld"><span>USMCA technology-expenditure credit (LVC points, max 10)</span><input type="number" id="f-tech" min="0" max="10" step="1" value="' + (P.options.lvc_tech_credit || 0) + '"></label></div></details>' +
        "</section>" +
        '<section class="card">' +
          '<h2>Supply-chain flow</h2><p class="muted">Part origins → factory → markets. Line width is each origin\'s share of part value; colour is the tariff on that leg. Hover for the rates, click a market for its duty breakdown.' + (two ? " With a comparison factory, each factory shows the markets it supplies." : "") + "</p>" +
          (two ? '<div class="seg" role="group" aria-label="Factory shown in the flow">' + N.plants.map(function (pl) { return '<button data-flowp="' + pl.no + '" class="' + (flowP === pl.no ? "on" : "") + '" aria-pressed="' + (flowP === pl.no) + '">' + U.esc(pl.name) + "</button>"; }).join("") + "</div>" : "") +
          '<div id="flow" class="chart-box"></div>' +
        "</section></div>";

      if (two) {
        // The chosen factory with only the markets it supplies (its own flows and rates).
        var fp = N.plants[flowP - 1], codes = N.routes.filter(function (rt) { return rt.built === flowP; }).map(function (rt) { return rt.market; });
        var fres = Object.assign({}, fp.result, { markets: fp.result.markets.filter(function (m) { return codes.indexOf(m.code) >= 0; }) });
        var fan = Object.assign({}, fp.analysis, { markets: fp.analysis.markets.filter(function (m) { return codes.indexOf(m.code) >= 0; }) });
        C.flowMap(U.$("#flow", el), fres, eng, { analysis: fan });
        U.$all("#flow [data-veh]", el).forEach(function (n) { n.setAttribute("data-vehp", flowP); });
      } else C.flowMap(U.$("#flow", el), App.result, eng, { analysis: A });

      // events
      function upd(fn) { App.update(fn); }
      U.$all("[data-go]", el).forEach(function (b) { b.onclick = function () { App.go(b.getAttribute("data-go")); }; });
      U.$("#f-name", el).onchange = function (e) { upd(function (s) { s.program.name = e.target.value || "EV program"; }); };
      U.$all("[data-vt]", el).forEach(function (b) { b.onclick = function () { upd(function (s) { s.program.vehicle.vtype = b.getAttribute("data-vt"); }); }; });
      U.$("#f-class", el).onchange = function (e) { upd(function (s) { s.program.vehicle.vclass = e.target.value; }); };
      U.$("#f-oem", el).onchange = function (e) { upd(function (s) { s.program.vehicle.oem = e.target.value; }); };
      U.$("#f-kwh", el).onchange = function (e) {
        var k = Math.max(5, Number(e.target.value) || 75);
        upd(function (s) {
          s.program.vehicle.kwh = k;
          if (!s.program.own_bom) s.bom.forEach(function (l) { var lib = eng.libById[l.lib]; if (lib && (lib.scale === "kwh" || lib.id === "BAT-CELL")) l.unit_cost = eng.libLineCost(lib, s.program.vehicle); });
        });
      };
      U.$("#f-chem", el).onchange = function (e) {
        upd(function (s) {
          s.program.vehicle.chemistry = e.target.value;
          if (!s.program.own_bom) s.bom.forEach(function (l) { var lib = eng.libById[l.lib]; if (lib && lib.id === "BAT-CELL") l.unit_cost = eng.libLineCost(lib, s.program.vehicle); });
        });
      };
      U.$("#f-sop", el).onchange = function (e) { upd(function (s) { s.program.sop_year = Math.min(2035, Math.max(2026, Number(e.target.value) || 2027)); }); };
      U.$("#f-date", el).onchange = function (e) { upd(function (s) { s.program.eval_date = e.target.value || eng.meta.pulled_at; }); };
      U.$all("[data-veh]", el).forEach(function (b) { b.onclick = function () { App.openVehicle(b.getAttribute("data-veh"), Number(b.getAttribute("data-vehp")) || 1); }; });
      U.$all("[data-flowp]", el).forEach(function (b) { b.onclick = function () { App.ui.flowPlant = Number(b.getAttribute("data-flowp")); App.render(); }; });
      U.$all("[data-opt]", el).forEach(function (c) { c.onchange = function () { var k = c.getAttribute("data-opt"); upd(function (x) { x.program.options[k] = c.checked; }); }; });
      U.$("#f-tech", el).onchange = function (e) { upd(function (x) { x.program.options.lvc_tech_credit = Math.min(10, Math.max(0, Number(e.target.value) || 0)); }); };
      U.$("#f-opts", el).addEventListener("toggle", function (e) { ui.optsOpen = e.target.open; });
      var allo = U.$("#f-allopts", el);
      if (allo) allo.onclick = function () { ui.allOpts = !ui.allOpts; ui.optsOpen = true; App.render(); };
    }
  };
})();
