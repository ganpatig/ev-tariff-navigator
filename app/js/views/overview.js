/* Overview: what the parts pay today and could pay, and which duties that is made of; the total tariff on a car in each
   market, the parts that carry the most, the alerts, and what changes next. Tariff percentages only. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  // Names from different companies and catalogues, to show that any of them works.
  var LOOKUPS = ["choke", "BECM", "e-axle", "frunk", "8507.60"];
  var RANK = { critical: 0, serious: 1, warning: 2, info: 3 };

  EVTN.views.overview = {
    render: function (el, App) {
      var eng = App.eng, st = App.state, P = st.program, r = App.result, A = App.analysis, o = A.overall, N = App.network;
      var two = N && N.two, P2 = two ? N.plants[1] : null, c = App.companies.get(P.company), here = App.the(N.plants[0].name);
      var blocked = r.markets.filter(function (x) { return x.blocked; });

      // The answer in one sentence or two.
      var finding = blocked.length ? "Blocked: " + blocked.map(function (x) { return U.esc(x.name); }).join(", ") + " – " + U.esc(blocked[0].blockReason) + ". " : "";
      if (two) {
        var o2 = P2.analysis.overall;
        finding += "Parts carry an average tariff of <b>" + U.pct(o.rate) + "</b> into " + U.esc(here) + " and <b>" + U.pct(o2.rate) + "</b> into " + U.esc(App.the(P2.name)) + "." +
          (o.withGain || o2.withGain ? " From the lowest-tariff countries that already make them it would be " + U.pct(o.bestRate) + " and " + U.pct(o2.bestRate) + "." : "") +
          (N.summary.lowerElsewhere.length ? " Cars for " + U.esc(App.and(N.summary.lowerElsewhere.map(function (x) { return App.the(eng.countryName(x)); }))) + " would carry less from the other factory." : "");
      } else {
        finding += "Parts into " + U.esc(here) + " carry an average tariff of <b>" + U.pct(o.rate) + "</b>" +
          (o.withGain ? ". Bought from the lowest-tariff countries that already make them, that would be <b>" + U.pct(o.bestRate) + "</b>" : "; every part already comes from the lowest-tariff country that makes it") +
          (o.top && o.top.rate > 0 ? ". The highest system is " + U.esc(o.top.name) + " at " + U.pct(o.top.rate) + "." : ".");
      }

      // Total tariff on a car in each market, from each factory.
      var routeRows = N.routes.map(function (rt) {
        var cells = rt.from.map(function (x) {
          var lo = two && rt.lowest === x.plant, sup = two && rt.built === x.plant;
          return '<td class="num' + (lo ? " lo" : "") + '">' + (x.blocked ? U.chip("critical", "Blocked") : U.rateChip(x.totalPctOfValue)) +
            '<div class="muted tiny">' + (x.domestic ? "built where sold" : "car duty " + U.pct(x.vehicleRate)) + (sup ? ", supplies it" : "") + "</div>" + App.missNote(x.miss) + "</td>";
        }).join("");
        return "<tr><th>" + U.esc(rt.name) + "</th>" + cells + "</tr>";
      }).join("");

      // Parts with the highest tariff today, and the lowest-tariff country that makes each.
      var top = A.lines.filter(function (lv) { return !lv.domestic && lv.rate > 0; }).sort(function (a, b) { return b.rate - a.rate; }).slice(0, 6);
      var topRows = top.map(function (lv) {
        return '<tr><td><button class="linkish" data-part="' + U.esc(lv.id) + '">' + U.esc(lv.name) + '</button><div class="muted tiny">from ' + U.esc(App.the(lv.originName)) + ', <span class="mono">' + U.esc(lv.code.code) + "</span></div></td>" +
          '<td class="num">' + U.rateChip(lv.rate) + "</td>" +
          '<td class="one">' + (lv.gain > 0 ? U.rateChip(lv.best.rate, lv.best.domestic) + ' <span class="small">' + U.esc(lv.best.name) + "</span>" : '<span class="muted small">already the lowest</span>') + "</td></tr>";
      }).join("");

      var flags = r.flags.slice().sort(function (a, b) { return RANK[a.severity] - RANK[b.severity]; }), few = flags.slice(0, 4);
      var today = new Date().toISOString().slice(0, 10), next = eng.timeline.filter(function (t) { return t.date >= today; }).slice(0, 4), fresh = EVTN.views.updates.fresh(App).length;

      el.innerHTML =
        '<section class="card lead"><h2>' + U.esc(c ? c.name : "Your EV program") + '</h2><p class="finding">' + finding + "</p>" +
          '<div id="ov-stack" class="chart-box"></div>' + App.listNote() + App.ageNote() +
          '<p class="lookup"><span>Look up a part under any name:</span> ' + LOOKUPS.map(function (x) { return '<button class="pick" data-look="' + U.esc(x) + '">' + U.esc(x) + "</button>"; }).join("") + "</p></section>" +
        '<div class="grid-2">' +
          '<section class="card"><div class="card-head"><h2>Parts with the highest tariff</h2><button class="btn sm ghost" data-go="bom">All parts</button></div>' +
            (topRows ? '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Part</th><th class="num">Today</th><th>Lowest-tariff country</th></tr></thead><tbody>' + topRows + "</tbody></table></div>" :
              '<p class="muted">No imported part carries a tariff.</p>') +
          "</section>" +
          '<section class="card"><div class="card-head"><h2>Total tariff on a car</h2><button class="btn sm ghost" data-go="plants">Routes to market</button></div>' +
            '<p class="muted small">Duty kept on its parts plus the duty on the finished car, as % of the car\'s value' + (two ? ". The lower of the two factories is highlighted" : "") + ".</p>" +
            '<div class="tbl-wrap"><table class="tbl compact cars"><thead><tr><th>Sold in</th>' + N.plants.map(function (pl) { return '<th class="num">Built in ' + U.esc(pl.name) + "</th>"; }).join("") + "</tr></thead><tbody>" + routeRows + "</tbody></table></div>" +
          "</section>" +
        "</div>" +
        '<div class="grid-2">' +
          '<section class="card"><div class="card-head"><h2>Alerts</h2>' + (flags.length > few.length ? '<button class="btn sm ghost" data-go="brief">All ' + flags.length + " in the report</button>" : "") + "</div>" +
            (few.length ? few.map(function (f) {
              return '<details class="alertrow"><summary>' + U.sevChip(f.severity) + "<b>" + U.esc(f.title) + "</b></summary><p>" + U.esc(f.detail) + "</p>" + (f.action ? "<p><b>What to do:</b> " + U.esc(f.action) + "</p>" : "") + "</details>";
            }).join("") : '<p class="muted">Nothing to watch for these factories and parts.</p>') + "</section>" +
          '<section class="card"><div class="card-head"><h2>What changes next</h2><button class="btn sm ghost" data-go="roadmap">All dates</button></div>' +
            '<ul class="dates">' + next.map(function (t) { return "<li><b>" + U.esc(U.fmtDate(t.date)) + "</b><span>" + U.esc(t.event) + ' <span class="tag">' + U.esc(t.jur) + "</span></span></li>"; }).join("") + "</ul>" +
            '<p class="small">Tariffs as of ' + U.esc(U.fmtDate(App.asOf())) + (fresh ? "; " + fresh + (fresh === 1 ? " newer US tariff notice" : " newer US tariff notices") + ' to look at. <button class="link" data-go="updates">See ' + (fresh === 1 ? "it" : "them") + "</button>" : '. <button class="link" data-refresh>Refresh tariffs</button>') + "</p></section>" +
        "</div>";

      // Today and the lowest-tariff countries, split by the duty that causes it.
      var bars = [];
      N.plants.forEach(function (pl) {
        var ls = (pl.no === 2 ? P2.analysis : A).lines;
        [[two ? pl.name : "Today", false], ["Lowest-tariff countries", true]].forEach(function (x) { var s = App.split(ls, x[1]); bars.push({ label: x[0], values: s.values, total: s.total }); });
      });
      C.stackedBars(U.$("#ov-stack", el), bars, App.SEGS, { fmt: function (v) { return U.pct(v); }, aria: "Average parts tariff by duty: " + bars.map(function (b) { return b.label + " " + U.pct(b.total); }).join(", "), labelW: two ? 230 : 170 });

      U.$all("[data-go]", el).forEach(function (b) { b.onclick = function () { App.go(b.getAttribute("data-go")); }; });
      U.$all("[data-part]", el).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-part")); }; });
      App.wireListNote(el);
    }
  };
})();
