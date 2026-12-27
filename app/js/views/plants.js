/* Routes to market – two factories and every route to market, in tariff percentages: the parts tariff into each plant, the duty on
   the finished car from each plant into each market, what is refunded when a car is exported, and what happens to a
   part's tariff when the car is built in the other plant. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }
  var RELIEF = { US: ["us_drawback", "us_offset"], CA: ["ca_oem_parts", "drawback"], SA: ["sa_industrial_exemption", "sa_sez"] };
  // A difference in percentage points, signed: "+4.2 pts", "−1.5 pts", "0 pts".
  function pts(d) { var v = Math.round(d * 10) / 10; return (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(Math.abs(v) % 1 ? 1 : 0) + " pts"; }

  function reliefChecks(App, terr) {
    var P = App.state.program, cat = App.eng.optionsCatalog;
    var keys = (RELIEF[terr] || ["drawback"]).filter(function (k) { return cat[k]; });
    return keys.map(function (k) {
      return '<label class="check tiny"><input type="checkbox" data-popt="' + k + '"' + (P.options[k] ? " checked" : "") + "><span>" + U.esc(cat[k].label) + "</span></label>";
    }).join("");
  }

  function plantCard(App, pl, label) {
    var o = pl.analysis.overall;
    return '<div class="plant-card"><div class="pc-h"><span class="tag">' + U.esc(label) + "</span> <b>" + U.esc(pl.name) + "</b></div>" +
      '<div class="pc-k"><div><div class="k-v">' + U.pct(o.rate) + '</div><div class="muted small">parts tariff today</div></div>' +
      '<div><div class="k-v">' + U.pct(o.bestRate) + '</div><div class="muted small">from the lowest-tariff supplier countries</div></div></div>' +
      '<p class="muted small">' + o.imported + " of " + o.count + " parts imported, " + o.withGain + " could come from a lower-tariff country that already makes them.</p>" +
      '<div class="pc-opts">' + reliefChecks(App, pl.territory) + "</div></div>";
  }

  function routeCell(r, best) {
    if (!r) return "<td>–</td>";
    var sub = r.blocked ? U.esc(r.blockReason) : (r.domestic ? "sold where built: no car duty" : "car duty " + U.pct(r.vehicleRate) + (r.pref ? " (" + r.pref + ")" : "")) +
      " · parts duty kept " + U.pct(r.partsPctOfValue) + " of value" + (r.refundPct > 0 ? " after " + U.pct(r.refundPct, 0) + " refund" : "") + (r.offsetPct > 0 ? " and the Section 232 parts offset" : "");
    return '<td class="' + (best ? "lo" : "") + '">' + (r.blocked ? U.chip("critical", "Blocked") : U.rateChip(r.totalPctOfValue)) + (best && !r.blocked ? ' <span class="tag">lower</span>' : "") +
      '<div class="muted small">' + sub + "</div>" + EVTN.app.missNote(r.miss) +
      '<button class="link small" data-vehp="' + r.plant + '" data-veh="' + U.esc(r.market) + '">car duty breakdown</button></td>';
  }

  function example(N) {
    // The part whose tariff changes most when the car for the first plant's own market is built in plant 2 instead.
    var home = N.plants[0].territory, rt = N.routes.filter(function (x) { return x.market === home; })[0];
    if (!rt) return "";
    var best = null;
    N.lines.forEach(function (pl) {
      var r = pl.routes[home] || [];
      if (!r[0] || !r[1] || r[0].rate <= 0) return;
      var gap = r[0].total - r[1].total;
      if (!best || gap > best.gap) best = { pl: pl, r: r, gap: gap };
    });
    if (!best) return "";
    var the = EVTN.app.the, a = best.r[0], b = best.r[1], p1 = the(N.plants[0].name), p2 = the(N.plants[1].name), mk = the(rt.name);
    return '<div class="explain"><p><b>Example: ' + U.esc(best.pl.name) + " from " + U.esc(best.pl.p1.originName) + ".</b> Into " + U.esc(p1) + " it pays <b>" + U.pct(a.rate) + "</b>. " +
      "Into " + U.esc(p2) + " it pays " + U.pct(b.rate) + (b.refundPts > 0 ? ", " + U.pct(b.refundPts) + " of it refunded on export" : "") +
      "; a car built there and sold in " + U.esc(mk) + " then pays " + U.pct(b.vehicleRate) + " on its whole value, this part and its duty included, so along that route the part carries <b>" +
      U.pct(b.total) + "</b> instead of " + U.pct(a.total) + ".</p>" +
      "<p>The part's own rate into " + U.esc(mk) + " no longer applies, because a car really built there is a product of " + U.esc(the(N.plants[1].countryName)) + ". But the car duty falls on the whole car, also on parts that would have been duty-free in " +
      U.esc(p1) + ", so compare whole routes first, in the table above.</p></div>";
  }

  EVTN.views.plants = {
    render: function (el, App) {
      var eng = App.eng, st = App.state, P = st.program, N = App.network;
      var ui = App.ui.plants || (App.ui.plants = { market: "", all: false, sort: "gap" });
      if (!N || !N.two) {
        el.innerHTML = '<section class="card"><h2>Compare two factories</h2><p class="muted">Pick a factory to compare with ' + U.esc(N.plants[0].name) + ': the tariff on parts into each, the total tariff on a car from each into each market, what comes back when a car is exported, and what happens to a part\'s tariff when the car is built in the other factory.</p>' +
          '<label class="fld"><span>Compare with</span><select id="p2-add">' + App.factoryOptions(2) + "</select></label></section>";
        U.$("#p2-add", el).onchange = function (e) { if (e.target.value) App.setFactory(2, e.target.value); };
        return;
      }
      var p1 = N.plants[0], p2 = N.plants[1];
      if (!ui.market || !N.routes.some(function (r) { return r.market === ui.market; })) ui.market = (N.routes[0] || {}).market || "";
      var share = N.routes.length ? N.routes[0].from[0].partsShare : 75;

      // Routes
      var routeRows = N.routes.map(function (rt) {
        var a = rt.from[0], b = rt.from[1];
        var lo = a && b && !a.blocked && !b.blocked ? (a.totalPctOfValue <= b.totalPctOfValue ? 1 : 2) : 0;
        return "<tr><th>" + U.esc(rt.name) + "</th>" + routeCell(a, lo === 1) + routeCell(b, lo === 2) +
          '<td><select data-rtp="' + U.esc(rt.market) + '" aria-label="Plant that builds cars for ' + U.esc(rt.name) + '">' + opt(1, p1.name, rt.built) + opt(2, p2.name, rt.built) + "</select>" +
          (rt.lowest && rt.lowest !== rt.built ? '<div class="small warn-txt">' + U.esc(N.plants[rt.lowest - 1].name) + " is lower</div>" : "") + "</td></tr>";
      }).join("");

      // Parts along the chosen market's two routes
      var mk = ui.market, mkName = eng.countryName(mk);
      var rows = N.lines.map(function (pl) {
        var r = pl.routes[mk] || [];
        return { pl: pl, a: r[0], b: r[1], gap: r[0] && r[1] ? r[0].total - r[1].total : 0 };
      });
      rows.sort(ui.sort === "name" ? function (x, y) { return x.pl.name < y.pl.name ? -1 : 1; } : function (x, y) { return Math.abs(y.gap) - Math.abs(x.gap); });
      var shown = ui.all ? rows : rows.slice(0, 15);
      var partRows = shown.map(function (x) {
        var pl = x.pl, o1 = pl.p1, o2 = pl.p2;
        var lo = x.a && x.b ? (x.a.total <= x.b.total ? 0 : 1) : -1;
        return '<tr><td><button class="link" data-part="' + U.esc(pl.id) + '">' + U.esc(pl.name) + '</button><div class="muted small">' + U.esc(eng.SYSTEM_LABELS[pl.system] || pl.system) + " · " + U.esc(pl.subsystem) + "</div></td>" +
          '<td class="small">' + U.esc(o1.originName) + (o2 && o2.origin !== o1.origin ? " / " + U.esc(o2.originName) : "") + '<div class="mono muted">' + U.esc(o1.code.code) + "</div></td>" +
          '<td class="' + (lo === 0 ? "lo" : "") + '">' + App.partRouteCell(x.a) + "</td>" +
          '<td class="' + (lo === 1 ? "lo" : "") + '">' + App.partRouteCell(x.b) + "</td>" +
          '<td class=num>' + (x.a && x.b ? pts(-x.gap) : "–") + "</td></tr>";
      }).join("");

      // Systems side by side
      var sysRows = N.systems.map(function (s) {
        var d = s.rate2 === null ? null : s.rate2 - s.rate1;
        return '<tr class="grp"><th>' + U.esc(s.name) + "</th><td class=num>" + U.rateChip(s.rate1) + "</td><td class=num>" + (s.rate2 === null ? "–" : U.rateChip(s.rate2)) + "</td><td class=num>" + (d === null ? "–" : pts(d)) + "</td></tr>" +
          s.subsystems.map(function (sb) {
            var e = sb.rate2 === null ? null : sb.rate2 - sb.rate1;
            return '<tr class="sub"><td class="ind">' + U.esc(sb.name) + '<div class="mono muted small">' + U.esc(sb.codes1.slice(0, 3).join(", ")) + (sb.codes1.length > 3 ? " …" : "") + "</div></td><td class=num>" + U.pct(sb.rate1) + "</td><td class=num>" + (sb.rate2 === null ? "–" : U.pct(sb.rate2)) +
              "</td><td class=num>" + (e === null ? "–" : pts(e)) + "</td></tr>";
          }).join("");
      }).join("");

      // Refunds and origin notes
      var refundRows = [];
      N.routes.forEach(function (rt) {
        rt.from.forEach(function (r) {
          if (r.domestic) return;
          refundRows.push("<tr><td>" + U.esc(r.plantName) + " → " + U.esc(rt.name) + "</td><td class=num>" + (r.refundPct > 0 ? U.pct(r.refundPct, 0) : "0%") + '</td><td class="small">' + U.esc(r.refundRule) + "</td></tr>");
        });
      });
      var notes = N.flags.filter(function (f) { return /^F-(US-DRAWBACK|SA-REFUND|SA-SEZ|ORIGIN-ASSEMBLY|SA-EXEMPT|BIS)/.test(f.id); }).map(function (f) {
        return '<div class="flag sev-' + U.esc(f.severity) + '"><div><b>' + U.esc(f.title) + '</b> <span class="muted small">(' + U.esc(f.plants.join(", ")) + ')</span></div><p class="small">' + U.esc(f.detail) + "</p>" +
          (f.action ? '<p class="small"><b>Action:</b> ' + U.esc(f.action) + "</p>" : "") + "</div>";
      }).join("");

      el.innerHTML =
        '<section class="card"><div class="card-head"><div><h2>Routes to market</h2><p class="muted">' + U.esc(p1.name) + " and " + U.esc(p2.name) + ": the tariff on parts into each, the total tariff on a car from each factory into each market, what is refunded when a car is exported, and what happens to a part's tariff when the car is built in the other factory.</p></div></div>" +
          '<div class="plant-cards">' + plantCard(App, p1, "Main") + plantCard(App, p2, "Comparison") + "</div>" +
          '<p class="muted small">The comparison factory buys its parts from ' + (P.plant2_sourcing === "regional" ? "its own region's usual supplier countries" : "the main factory's supplier countries") + '. Change that under <button class="link" data-go="factories">Company &amp; factories</button>, or for one part in its details.</p>' +
        "</section>" +
        '<section class="card"><h2>Total tariff on a car, by market and factory</h2>' +
          '<p class="muted small">Duty kept on the car\'s parts plus the duty on the finished car, both as % of the car\'s value (parts are about ' + U.pct(share, 0) + " of it). A car sold where it is built pays no car duty. Choose which factory supplies each market; the lower route is marked.</p>" +
          '<div class="tbl-wrap"><table class="tbl compact routes"><thead><tr><th>Market</th><th>Built in ' + U.esc(p1.name) + "</th><th>Built in " + U.esc(p2.name) + "</th><th>Builds it</th></tr></thead><tbody>" + routeRows + "</tbody></table></div>" +
        "</section>" +
        '<section class="card"><h2>What happens to a part\'s tariff when the car is built in the other factory</h2>' + example(N) +
          '<div class="filters"><label class="fld inline"><span>Car sold in</span><select id="pr-mk">' + N.routes.map(function (rt) { return opt(rt.market, rt.name, mk); }).join("") + "</select></label>" +
            '<label class="fld inline"><span>Sort</span><select id="pr-sort">' + opt("gap", "Largest difference first", ui.sort) + opt("name", "By name", ui.sort) + "</select></label></div>" +
          '<div class="tbl-wrap"><table class="tbl compact routes parts"><thead><tr><th>Part</th><th>Bought from · code</th><th>Built in ' + U.esc(p1.name) + "</th><th>Built in " + U.esc(p2.name) + '</th><th class=num title="Plant 2 route minus plant 1 route, in percentage points">Comparison vs main</th></tr></thead><tbody>' + partRows + "</tbody></table></div>" +
          (rows.length > 15 ? '<p><button class="btn sm ghost" id="pr-all">' + (ui.all ? "Show the 15 largest only" : "Show all " + rows.length + " parts") + "</button></p>" : "") +
          '<p class="muted small">Each cell: the part\'s own rate into that plant, less any refund when the car is exported, plus the car\'s duty in ' + U.esc(mkName) + ", which the part's value pays as part of the car.</p>" +
        "</section>" +
        App.fold("pl-sys", "Systems and subsystems in both factories", "Average parts tariff", '<p class="muted small">Average tariff on the parts of each system into each factory, weighted by part value.</p>' +
          '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>System · subsystem</th><th class=num>' + U.esc(p1.name) + "</th><th class=num>" + U.esc(p2.name) + "</th><th class=num>Difference</th></tr></thead><tbody>" + sysRows + "</tbody></table></div>") +
        App.fold("pl-refund", "Can the duty on parts be reclaimed when the car is exported?", "Refund rules on each route",
          '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Route</th><th class=num>Parts duty refunded</th><th>Rule</th></tr></thead><tbody>' + (refundRows.join("") || '<tr><td colspan="3" class="muted">No exported routes.</td></tr>') + "</tbody></table></div>" +
          '<div class="flags">' + notes + "</div>" +
          '<p class="muted small">Planning view, not legal advice: drawback and zone treatment need claims, licences and records. Sources are in each car-duty breakdown and under Rules &amp; updates.</p>');

      U.$all("[data-go]", el).forEach(function (b) { b.onclick = function () { App.go(b.getAttribute("data-go")); }; });
      U.$all("[data-popt]", el).forEach(function (c) { c.onchange = function () { var k = c.getAttribute("data-popt"); App.update(function (x) { x.program.options[k] = c.checked; }); }; });
      U.$all("[data-rtp]", el).forEach(function (s) {
        s.onchange = function () { var code = s.getAttribute("data-rtp"); App.update(function (x) { x.program.markets.forEach(function (m) { if (m.code === code) m.plant = Number(s.value); }); }); };
      });
      U.$all("[data-veh]", el).forEach(function (b) { b.onclick = function () { App.openVehicle(b.getAttribute("data-veh"), Number(b.getAttribute("data-vehp")) || 1); }; });
      U.$all("[data-part]", el).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-part")); }; });
      U.$("#pr-mk", el).onchange = function (e) { ui.market = e.target.value; App.render(); };
      U.$("#pr-sort", el).onchange = function (e) { ui.sort = e.target.value; App.render(); };
      var all = U.$("#pr-all", el);
      if (all) all.onclick = function () { ui.all = !ui.all; App.render(); };
    }
  };
})();
