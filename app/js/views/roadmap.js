/* Dates & roadmap: the regulatory calendar, then six EV systems in three phases, tied to the user's own parts. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;

  EVTN.views.roadmap = {
    render: function (el, App) {
      var eng = App.eng, RM = eng.snapshot.roadmap, R = App.result;
      var ui = App.ui.rm || (App.ui.rm = { when: "upcoming", jur: "all", open: "battery" });
      function sysA(id) { return App.analysis.systems.filter(function (x) { return x.id === id; })[0] || null; }
      var today = new Date().toISOString().slice(0, 10);
      var tl = eng.timeline.filter(function (t) {
        if (ui.when === "upcoming" && t.date < today) return false;
        if (ui.when === "past" && t.date >= today) return false;
        if (ui.jur !== "all" && t.jur.split("/").indexOf(ui.jur) < 0) return false;
        return true;
      });
      var jurs = [];
      eng.timeline.forEach(function (t) { t.jur.split("/").forEach(function (j) { if (jurs.indexOf(j) < 0) jurs.push(j); }); });
      var systems = RM.systems;

      var phases = RM.phases.map(function (ph) {
        return '<div class="phase"><div class="ph-h"><span class="ph-n">' + U.esc(ph.label) + '</span> <span class="muted small">' + U.esc(ph.window) + '</span></div><p class="small">' + U.esc(ph.why) + "</p>" +
          ph.systems.map(function (sid) {
            var s = systems.filter(function (x) { return x.id === sid; })[0], g = sysA(sid);
            var sysFlags = R.flags.filter(function (f) { return f.parts && f.parts.length && R.lines.some(function (x) { return x.line.system === sid && f.parts.some(function (p) { return p.indexOf(x.line.name) === 0; }); }); });
            return '<button class="sys-card' + (ui.open === sid ? " on" : "") + '" data-sys="' + sid + '" aria-pressed="' + (ui.open === sid) + '"><span class="sys-name"><span class="sys-dot s' + s.color + '"></span><b>' + U.esc(s.name) + "</b></span>" +
              '<span class="sys-k">' + (g ? "tariff " + U.pct(g.rate) + " · " + g.count + " part" + (g.count === 1 ? "" : "s") : "not in your parts list") + "</span>" +
              (sysFlags.length ? '<span class="sys-k">' + U.chip(sysFlags[0].severity === "critical" ? "critical" : sysFlags[0].severity === "serious" ? "serious" : "warning", sysFlags.length + " alert" + (sysFlags.length > 1 ? "s" : "")) + "</span>" : "") + "</button>";
          }).join("") + "</div>";
      }).join("");

      var s = systems.filter(function (x) { return x.id === ui.open; })[0] || systems[0];
      var g = sysA(s.id);
      var lines = g ? g.lines.slice().sort(function (a, b) { return b.rate - a.rate; }) : [];
      var ms = s.milestones.map(function (d) {
        var ev = eng.timeline.filter(function (t) { return t.date === d; });
        return "<li><b>" + U.esc(U.fmtDate(d)) + "</b> – " + U.esc(ev.map(function (e) { return e.event; }).join("; ") || "milestone") + "</li>";
      }).join("");
      var detail =
        '<div class="sys-detail"><div class="sys-detail-h"><h3><span class="sys-dot s' + s.color + '"></span> ' + U.esc(s.name) + ' <span class="muted small">' + U.esc(RM.phases.filter(function (p) { return p.id === s.phase; })[0].label) + "</span></h3>" +
        '<button class="btn sm" id="rm-3d">See it on the 3D EV, with scenarios</button></div>' +
        '<div class="grid-2 tight"><div>' +
          "<h4>Tariff exposure</h4><p>" + U.esc(s.exposure) + "</p>" +
          "<h4>Sourcing levers</h4><ul>" + s.levers.map(function (l) { return "<li>" + U.esc(l) + "</li>"; }).join("") + "</ul>" +
          "<h4>Actions</h4><ul>" + s.actions.map(function (a) { return "<li><b>" + U.esc(a.q) + "</b> – " + U.esc(a.do) + "</li>"; }).join("") + "</ul>" +
        "</div><div>" +
          "<h4>Your program now</h4>" + (g ? "<p>Average tariff on its parts " + U.pct(g.rate) + (g.withGain ? "; " + U.pct(g.bestRate) + " if every part came from the lowest-tariff country that already makes it" : "") + ".</p>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Part</th><th>Tariff code</th><th>From</th><th>Tariff</th></tr></thead><tbody>' + lines.slice(0, 6).map(function (lv) {
              return '<tr><td><button class="linkish" data-open="' + U.esc(lv.id) + '">' + U.esc(lv.name) + '</button></td><td class="mono small">' + U.esc(lv.code.code) + "</td><td>" + U.esc(lv.originName) + "</td><td>" + U.rateChip(lv.rate, lv.domestic) + "</td></tr>";
            }).join("") + "</tbody></table></div>" : '<p class="muted">No parts from this system in your parts list. <button class="link" id="rm-add">Add a part</button></p>') +
          "<h4>KPIs</h4><ul>" + s.kpis.map(function (k) { return "<li>" + U.esc(k) + "</li>"; }).join("") + "</ul>" +
          "<h4>Decision gates</h4><ul>" + s.gates.map(function (k) { return "<li>" + U.esc(k) + "</li>"; }).join("") + "</ul>" +
          "<h4>Regulatory milestones</h4><ul>" + ms + "</ul>" +
          '<p class="muted small">Key HS headings: ' + U.esc(s.hs.join(", ")) + "</p>" +
        "</div></div></div>";

      el.innerHTML =
        '<section class="card"><h2>Dates that change tariffs</h2>' +
          '<div class="filters"><div class="seg" role="group" aria-label="Time">' + ["upcoming", "past", "all"].map(function (w) { return '<button data-when="' + w + '" class="' + (ui.when === w ? "on" : "") + '">' + w[0].toUpperCase() + w.slice(1) + "</button>"; }).join("") + "</div>" +
          '<div class="seg" role="group" aria-label="Jurisdiction"><button data-jur="all" class="' + (ui.jur === "all" ? "on" : "") + '">All</button>' + jurs.map(function (j) { return '<button data-jur="' + U.esc(j) + '" class="' + (ui.jur === j ? "on" : "") + '">' + U.esc(j) + "</button>"; }).join("") + "</div></div>" +
          '<ol class="timeline">' + tl.map(function (t) {
            return '<li class="' + (t.date >= today ? "future" : "past") + '"><span class="t-date">' + U.esc(U.fmtDate(t.date)) + '</span><span class="tag">' + U.esc(t.jur) + '</span><span class="t-ev">' + U.esc(t.event) + " " + App.srcPills(t.sources) + "</span></li>";
          }).join("") + "</ol>" +
        "</section>" +
        '<section class="card" id="rm-sys"><h2>What to do about each system, and when</h2><p class="muted">Six EV systems in three phases, the most exposed first. Each card shows the average tariff on its parts in your list today.</p>' +
          '<div class="phases">' + phases + "</div>" + detail + "</section>";

      U.$all("[data-sys]", el).forEach(function (b) { b.onclick = function () { ui.open = b.getAttribute("data-sys"); App.render(); }; });
      U.$all("[data-when]", el).forEach(function (b) { b.onclick = function () { ui.when = b.getAttribute("data-when"); App.render(); }; });
      U.$all("[data-jur]", el).forEach(function (b) { b.onclick = function () { ui.jur = b.getAttribute("data-jur"); App.render(); }; });
      U.$all("[data-open]", el).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-open")); }; });
      var add = U.$("#rm-add", el);
      if (add) add.onclick = function () { App.go("bom"); EVTN.views.bom.add(App); };
      U.$("#rm-3d", el).onclick = function () {
        var x = App.ui.sys3d || (App.ui.sys3d = { sys: null, sub: null, color: "system", lane: null, premium: 0, explode: 85, plans: {} });
        if (x.sys !== s.id) { x.sys = s.id; x.sub = null; x.lane = null; }
        App.go("systems");
      };
    }
  };
})();
