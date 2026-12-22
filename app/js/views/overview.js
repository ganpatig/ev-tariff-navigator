/* Overview – the program at a glance: company and factories, the headline tariff figures, the total tariff on a car in
   each market, the parts that carry the most tariff, and where to go next. Tariff percentages only. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;

  function kpi(label, value, sub, cls) {
    return '<div class="kpi ' + (cls || "") + '"><div class="k-l">' + U.esc(label) + '</div><div class="k-v">' + U.esc(value) + '</div><div class="k-s">' + U.esc(sub) + "</div></div>";
  }
  var ACTIONS = [
    { go: "factories", icon: "factory", title: "Compare factory locations", text: "Parts tariff and the total tariff per market for each of your sites, or any country." },
    { go: "bom", icon: "list", title: "Find the lowest-tariff country for every part", text: "Each part's tariff code, today's tariff and the countries that make it for less." },
    { go: "systems", icon: "cube", title: "Pick a system on the 3D car", text: "Battery, e-powertrain, charging, thermal, body, ADAS: tariff by subsystem and a roadmap." },
    { go: "finder", icon: "search", title: "Look up any part", text: "Components and materials by name, abbreviation or tariff code, alone or inside a subassembly." },
    { go: "scenarios", icon: "sliders", title: "Try a what-if", text: "Move a plant, re-source a system, or test a new tariff, side by side." },
    { go: "brief", icon: "file", title: "Export a report", text: "PDF, Excel, Markdown or JSON with every rate, code and source." }
  ];

  EVTN.views.overview = {
    render: function (el, App) {
      var eng = App.eng, co = App.companies, st = App.state, P = st.program, r = App.result, A = App.analysis, o = A.overall, N = App.network;
      var two = N && N.two, P2 = two ? N.plants[1] : null, c = co.get(P.company);
      var crit = r.flags.filter(function (f) { return f.severity === "critical"; }).length;
      var ser = r.flags.filter(function (f) { return f.severity === "serious"; }).length;
      var blocked = r.markets.filter(function (x) { return x.blocked; });

      // The headline sentence.
      var finding = blocked.length ? "Blocked: " + blocked.map(function (x) { return U.esc(x.name); }).join(", ") + " – " + U.esc(blocked[0].blockReason) + ". " : "";
      if (two) {
        var o2 = P2.analysis.overall;
        finding += "Parts into " + U.esc(App.the(N.plants[0].name)) + " carry an average tariff of <b>" + U.pct(o.rate) + "</b> (" + U.pct(o.bestRate) + " from the lowest-tariff supplier countries); into " +
          U.esc(App.the(P2.name)) + " <b>" + U.pct(o2.rate) + "</b> (" + U.pct(o2.bestRate) + ")." +
          (N.summary.lowerElsewhere.length ? " The other factory gives a lower total tariff for: " + N.summary.lowerElsewhere.map(function (x) { return U.esc(eng.countryName(x)); }).join(", ") + "." : "");
      } else {
        finding += "Building in " + U.esc(App.the(N.plants[0].name)) + ", parts carry an average tariff of <b>" + U.pct(o.rate) + "</b>" +
          (o.withGain ? "; buying each part from the lowest-tariff country that already makes it would bring that to <b>" + U.pct(o.bestRate) + "</b>" : "; every part already comes from the lowest-tariff country that makes it") +
          (o.top && o.top.rate > 0 ? ". Highest-tariff system: " + U.esc(o.top.name) + " at " + U.pct(o.top.rate) + "." : ".");
      }
      var mk = N.routes.map(function (rt) { var x = rt.chosen; return rt.market + " " + (x.blocked ? "blocked" : U.pct(x.totalPctOfValue)); });
      var mkShort = mk.slice(0, 2).join(" · ") + (mk.length > 2 ? " · +" + (mk.length - 2) : "");

      // Total tariff on a car in each market, from each factory.
      var routeRows = N.routes.map(function (rt) {
        var cells = rt.from.map(function (x) {
          var lo = two && rt.lowest === x.plant, sup = two && rt.built === x.plant;
          return '<td class="num' + (lo ? " lo" : "") + '">' + (x.blocked ? U.chip("critical", "Blocked") : U.rateChip(x.totalPctOfValue)) +
            '<div class="muted tiny">' + (x.domestic ? "built where sold" : "car duty " + U.pct(x.vehicleRate)) + (sup ? " · supplies it" : "") + "</div>" + App.missNote(x.miss) + "</td>";
        }).join("");
        return "<tr><th>" + U.esc(rt.name) + "</th>" + cells + "</tr>";
      }).join("");

      // Parts with the highest tariff today, and the lowest-tariff country that makes each.
      var top = A.lines.filter(function (lv) { return !lv.domestic && lv.rate > 0; }).sort(function (a, b) { return b.rate - a.rate; }).slice(0, 6);
      var topRows = top.map(function (lv) {
        return '<tr><td><button class="linkish" data-part="' + U.esc(lv.id) + '">' + U.esc(lv.name) + '</button><div class="muted tiny">from ' + U.esc(lv.originName) + " · " + U.esc(lv.code.code) + "</div></td>" +
          '<td class="num">' + U.rateChip(lv.rate) + "</td>" +
          "<td>" + (lv.gain > 0 ? U.rateChip(lv.best.rate, lv.best.domestic) + ' <span class="small">' + U.esc(lv.best.name) + "</span>" : '<span class="muted small">already the lowest</span>') + "</td></tr>";
      }).join("");

      var title = c ? c.name : "Your EV program";
      var sub = '<span class="ov-fac">' + U.icon("factory", 14) + " " + U.esc(N.plants[0].name) + "</span>" +
        (two ? ' <span class="muted">compared with</span> <span class="ov-fac">' + U.icon("factory", 14) + " " + U.esc(P2.name) + "</span>" : "") +
        ' <span class="muted">· sold in ' + U.esc(P.markets.map(function (m) { return eng.countryName(m.code); }).join(", ")) + "</span>";

      el.innerHTML =
        '<section class="card hero">' +
          '<div class="hero-main"><div class="eyebrow">' + U.esc(P.name) + "</div><h2>" + U.esc(title) + '</h2><p class="hero-sub">' + sub + '</p><p class="finding">' + finding + "</p>" +
            App.listNote() + App.ageNote() +
            '<div class="row-actions"><button class="btn primary" data-go="factories">' + U.icon("factory", 16) + " Change factories</button>" +
              '<button class="btn" data-go="bom">' + U.icon("list", 16) + " Parts & sourcing</button>" +
              '<button class="btn ghost" data-go="brief">' + U.icon("download", 16) + " Report</button>" +
              (c ? "" : '<button class="btn ghost" id="ov-pick">' + U.icon("factory", 16) + " Pick your company</button>") + "</div></div>" +
        "</section>" +
        '<div class="kpis">' +
          (two ? kpi("Parts tariff today", U.pct(o.rate) + " · " + U.pct(P2.analysis.overall.rate), "main · comparison factory")
            : kpi("Parts tariff today", U.pct(o.rate), "average over " + o.count + " parts, weighted by part value")) +
          (two ? kpi("At lowest-tariff supplier countries", U.pct(o.bestRate) + " · " + U.pct(P2.analysis.overall.bestRate), "every part bought where it pays least")
            : kpi("At lowest-tariff supplier countries", U.pct(o.bestRate), o.withGain ? o.withGain + " part" + (o.withGain > 1 ? "s have" : " has") + " a lower-tariff supplier country" : "already the lowest")) +
          kpi("Highest-tariff system", o.top ? U.pct(o.top.rate) : "–", o.top ? o.top.name : "") +
          kpi("Total tariff on a car", mk.length ? mkShort : "No markets", mk.length > 2 ? mk.join(", ") : "parts duty kept + car duty, % of the car's value") +
          kpi("Alerts", crit + ser ? (crit ? crit + " blocker" + (crit > 1 ? "s" : "") + (ser ? ", " : "") : "") + (ser ? ser + " high" : "") : "None high", r.flags.length + " flags in total", crit ? "crit" : ser ? "warn" : "") +
        "</div>" +
        '<div class="grid-2">' +
          '<section class="card"><div class="card-head"><h2>Total tariff on a car, by market</h2><button class="btn sm ghost" data-go="plants">Routes to market</button></div>' +
            '<p class="muted small">Parts duty kept plus the duty on the finished car, as % of the car\'s value' + (two ? "; lower of the two factories highlighted" : "") + ".</p>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Sold in</th>' + N.plants.map(function (pl, i) { return '<th class="num">' + (two ? (i ? "Comparison" : "Main factory") : "From the main factory") + '<div class="tiny muted">' + U.esc(pl.name) + "</div></th>"; }).join("") + "</tr></thead><tbody>" + routeRows + "</tbody></table></div>" +
          "</section>" +
          '<section class="card"><div class="card-head"><h2>Parts with the highest tariff</h2><button class="btn sm ghost" data-go="bom">All parts</button></div>' +
            '<p class="muted small">Into ' + U.esc(N.plants[0].name) + " today, and the lowest-tariff country that already makes each part.</p>" +
            (topRows ? '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Part</th><th class="num">Today</th><th>Lowest-tariff source</th></tr></thead><tbody>' + topRows + "</tbody></table></div>" :
              '<p class="muted">No imported part carries a tariff.</p>') +
          "</section>" +
        "</div>" +
        '<section class="card"><h2>What you can do here</h2><div class="actions-grid">' + ACTIONS.map(function (x) {
          return '<button class="action" data-go="' + x.go + '"><span class="action-ic" aria-hidden="true">' + U.icon(x.icon, 20) + '</span><span><b>' + U.esc(x.title) + '</b><span class="muted small">' + U.esc(x.text) + "</span></span></button>";
        }).join("") + "</div></section>";

      U.$all("[data-go]", el).forEach(function (b) { b.onclick = function () { App.go(b.getAttribute("data-go")); }; });
      U.$all("[data-part]", el).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-part")); }; });
      App.wireListNote(el);
      var pick = U.$("#ov-pick", el);
      if (pick) pick.onclick = function () { EVTN.onboard.open(App); };
    }
  };
})();
