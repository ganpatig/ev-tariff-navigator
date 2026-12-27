/* Vehicle systems (3D): pick a system on the exploded 3D EV, see what it pays, and compare where/how-made scenarios on a roadmap. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;

  var SHORT = { battery: "Battery", powertrain: "E-powertrain", charging: "Charging", thermal: "Thermal", body: "Body & chassis", adas: "ADAS & cockpit" };
  var BINS = [1, 5, 15, 30];
  var RAMP = { light: ["#fde7d4", "#fbc08f", "#f68b4a", "#d9531e", "#9c3510"], dark: ["#4a3426", "#7a4a2a", "#b0602c", "#e07a36", "#ffa463"] };
  var LOCAL = { light: "#b8c2cc", dark: "#5b6672" }, NODATA = { light: "#e6eaef", dark: "#2c3238" };
  var BIN_LABELS = ["under 1%", "1–5%", "5–15%", "15–30%", "30% or more"];

  function isDark() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark";
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }
  function theme() { return isDark() ? "dark" : "light"; }
  function binOf(rate) { for (var i = 0; i < BINS.length; i++) if (rate < BINS[i]) return i; return BINS.length; }
  /* Percentage-point change of a tariff rate: d = before − after, so a positive d is a lower tariff. */
  function pts(d) { return Math.abs(d) < 0.05 ? "no change" : (d > 0 ? "−" : "+") + (Math.round(Math.abs(d) * 10) / 10).toLocaleString("en-US") + " pts"; }
  function arrow(a, b) { return U.pct(a) + " → " + U.pct(b); }
  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  /* Duty rate per system|subsystem for a program result (complete units colour every subsystem they replace). */
  function rateMap(res, strat) {
    var m = {};
    res.lines.forEach(function (x) {
      var u = x.line.unit ? strat.units.filter(function (d) { return d.id === x.line.unit; })[0] : null;
      (u ? u.subsystems : [strat.subOf(x.line)]).forEach(function (sub) {
        var k = x.line.system + "|" + sub, g = m[k] || (m[k] = { t: 0, fob: 0, dom: true, origins: [], n: 0 });
        g.t += (x.imp.totalRate || 0) * (x.imp.perVehicle.fob || 0) / 100; g.fob += x.imp.perVehicle.fob; g.n++;
        if (!x.imp.domestic) g.dom = false;
        if (g.origins.indexOf(x.origin) < 0) g.origins.push(x.origin);
      });
    });
    Object.keys(m).forEach(function (k) { m[k].rate = m[k].fob > 0 ? m[k].t / m[k].fob * 100 : 0; });
    return m;
  }

  EVTN.views.systems = {
    render: function (el, App) {
      var eng = App.eng, R = App.result, RM = eng.snapshot.roadmap, N = App.network, two = !!(N && N.two);
      var strat = App.strat || (App.strat = EVTN.strategy.create(eng));
      var ui = App.ui.sys3d || (App.ui.sys3d = { sys: null, sub: null, color: "system", lane: null, premium: 0, explode: 85, plans: {} });
      var systems = RM.systems.map(function (s) { return { id: s.id, name: s.name, color: s.color, short: SHORT[s.id] || s.name, phase: s.phase }; });
      function sysOf(id) { return systems.filter(function (s) { return s.id === id; })[0]; }
      function plan() { return ui.plans[ui.sys] || (ui.plans[ui.sys] = { where: {}, unit: null }); }
      function planActive() { var p = ui.plans[ui.sys]; return !!(p && (Object.keys(p.where).length || p.unit)); }

      el.innerHTML =
        '<div class="sys-top">' +
          '<section class="card sys-3d">' +
            '<div class="card-head"><div><h2>Vehicle systems</h2><p class="muted">Click a system on the exploded EV, or use the buttons under it, to see the tariff codes of its parts, the tariff they pay today and the scenarios that cut it.</p></div></div>' +
            '<div class="toolbar x-tools">' +
              '<div class="seg" role="group" aria-label="Colour the model by" id="x-color">' +
                '<button data-c="system">Systems</button><button data-c="duty">Duty today</button><button data-c="plan">Scenario</button></div>' +
              (two ? '<div class="seg" role="group" aria-label="Duty colours for plant" id="x-plant">' + N.plants.map(function (pl) { return '<button data-pl="' + pl.no + '">' + U.esc(pl.country) + " plant</button>"; }).join("") + "</div>" : "") +
              '<label class="x-explode"><span>Explode</span><input type="range" id="x-explode" min="0" max="100" step="1" value="' + ui.explode + '" aria-label="Explode the model"></label>' +
              '<span class="sp"></span>' +
              '<button class="icon-btn x-z" id="x-zin" aria-label="Zoom in">+</button><button class="icon-btn x-z" id="x-zout" aria-label="Zoom out">−</button>' +
              '<button class="btn sm ghost" id="x-reset">Reset view</button>' +
            "</div>" +
            '<div class="ev3d-host" id="x-host"></div>' +
            '<div id="x-legend" class="legend x-legend"></div>' +
            '<div class="x-chips" role="group" aria-label="EV systems" id="x-chips"></div>' +
            '<div class="x-subchips" role="group" aria-label="Subassemblies" id="x-subchips"></div>' +
          "</section>" +
          '<section class="card sys-panel" id="x-panel" aria-live="polite"></section>' +
        "</div>" +
        '<section class="card" id="x-lanes"></section>' +
        '<section class="card" id="x-subs"></section>';

      var viewer = EVTN.ev3d && EVTN.ev3d.available() ? EVTN.ev3d.get() : null;
      var host = U.$("#x-host", el);
      if (viewer && viewer.mode !== "none") {
        viewer.mount(host);
        viewer.on("pick", function (hit) {
          if (!hit) { if (ui.sub) select(ui.sys, null); return; }
          select(hit.sys, hit.sub);
        });
        viewer.on("lost", function () { host.insertAdjacentHTML("beforeend", '<p class="note x-lost">The 3D view lost its graphics context. Reload the page to restore it; the buttons below still work.</p>'); });
        if (viewer.mode === "svg") {
          host.classList.add("is-svg");
          host.insertAdjacentHTML("afterend", '<p class="muted small">Simplified side view: this browser cannot show 3D graphics (WebGL). Click a part, or use the buttons below.</p>');
          U.$all(".x-explode, .x-z, #x-reset", el).forEach(function (n) { n.hidden = true; });
        }
      } else {
        host.classList.add("is-empty");
        // Only reached when three.js itself is missing: without WebGL the viewer still draws the 2D schematic above.
        host.innerHTML = '<p class="muted x-nogl">The 3D model could not load because its graphics library (three.js) did not download; a network filter may be blocking it. Reload to try again, or use the system buttons below: everything else works the same.</p>';
        U.$all(".x-explode, .x-z, #x-reset", el).forEach(function (n) { n.hidden = true; });
      }

      /* ---------------------------------------------------------------- 3D colouring and tooltips */
      function currentLane() {
        if (!ui.sys) return null;
        var lanes = getLanes(), id = ui.lane || (planActive() ? "plan" : "best");
        return lanes.filter(function (l) { return l.id === id; })[0] || lanes.filter(function (l) { return l.id === "best"; })[0] || lanes[0];
      }
      // Duty colours and hover text can show plant 2; the scenarios and roadmap below stay with plant 1.
      function dutyBase() { return two && ui.plant === 2 ? N.plants[1].result : R; }
      function colorFn() {
        if (ui.color === "system") return null;
        var res = dutyBase();
        if (ui.color === "plan") { var l = currentLane(); if (l) res = l.result; }
        var map = App.cached("ratemap-" + (res === R ? "base" : res === dutyBase() ? "plant2" : ui.sys + "-" + (ui.lane || "") + "-" + ui.premium + "-" + JSON.stringify(ui.plans[ui.sys] || {})), function () { return rateMap(res, strat); });
        var th = theme();
        return function (sys, sub) {
          var g = map[sys + "|" + sub];
          if (!g) return NODATA[th];
          if (g.dom) return LOCAL[th];
          return RAMP[th][binOf(g.rate)];
        };
      }
      function describe(sys, sub, label) {
        var res = dutyBase(), tag = "Today" + (two ? " (" + (ui.plant === 2 ? N.plants[1].name : N.plants[0].name) + " plant)" : "");
        if (ui.color === "plan" && ui.sys === sys) { var l = currentLane(); if (l && l.id !== "today") { res = l.result; tag = l.name; } }
        var g = rateMap(res, strat)[sys + "|" + sub];
        var head = "<b>" + U.esc(label) + "</b><br>" + U.esc(sub) + " · " + U.esc(sysOf(sys) ? sysOf(sys).name : sys);
        if (!g) return head + '<br><span class="muted">Not in your parts list</span>';
        var sa = subA(sys, sub);
        return head + "<br>" + U.esc(tag) + ": " + (g.dom ? "made in the plant's customs territory, no import duty" : "tariff " + U.pct(g.rate)) +
          "<br>From " + U.esc(g.origins.map(function (o) { return eng.countryName(o); }).join(", ")) +
          (sa && sa.codes.length ? "<br>Tariff code" + (sa.codes.length > 1 ? "s " : " ") + U.esc(sa.codes.slice(0, 3).join(", ")) + (sa.codes.length > 3 ? " …" : "") : "") +
          '<br><span class="muted">Click to open this subassembly</span>';
      }
      function legend() {
        var box = U.$("#x-legend", el);
        if (ui.color === "system") {
          box.innerHTML = systems.map(function (s) { return '<span><i class="sw s' + s.color + '"></i>' + U.esc(s.name) + "</span>"; }).join("");
          return;
        }
        var th = theme();
        box.innerHTML = '<span class="muted">' + (ui.color === "plan" ? "Duty after the selected scenario" : "Effective duty rate today") + ":</span>" +
          RAMP[th].map(function (c, i) { return '<span><i class="sw" style="background:' + c + '"></i>' + BIN_LABELS[i] + "</span>"; }).join("") +
          '<span><i class="sw" style="background:' + LOCAL[th] + '"></i>Local, no import</span><span><i class="sw" style="background:' + NODATA[th] + ';box-shadow:inset 0 0 0 1px var(--line)"></i>Not in your list</span>';
      }
      function paint3d() {
        if (viewer && viewer.mode !== "none") viewer.update({ systems: systems, selection: { sys: ui.sys, sub: ui.sub }, colorOf: colorFn(), describe: describe });
        legend();
        U.$all("#x-plant button", el).forEach(function (b) {
          var on = Number(b.getAttribute("data-pl")) === (ui.plant === 2 ? 2 : 1);
          b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
        });
        U.$all("#x-color button", el).forEach(function (b) {
          var c = b.getAttribute("data-c");
          b.classList.toggle("on", c === ui.color);
          b.setAttribute("aria-pressed", String(c === ui.color));
          b.disabled = c === "plan" && !ui.sys;
          b.title = b.disabled ? "Select a system first" : "";
        });
      }

      /* ---------------------------------------------------------------- chips */
      function renderChips() {
        U.$("#x-chips", el).innerHTML = systems.map(function (s) {
          var a = sysA(s.id);
          return '<button class="x-chip' + (ui.sys === s.id ? " on" : "") + '" data-sys="' + s.id + '" aria-pressed="' + (ui.sys === s.id) + '"><i class="sys-dot s' + s.color + '"></i><span>' + U.esc(s.short) + "</span>" +
            '<span class="x-chip-v">' + (a ? U.pct(a.rate) : "–") + "</span></button>";
        }).join("") + (ui.sys ? '<button class="x-chip ghost" data-sys="">All systems</button>' : "");
        U.$all("#x-chips [data-sys]", el).forEach(function (b) { b.onclick = function () { select(b.getAttribute("data-sys") || null, null); }; });
        var sub = U.$("#x-subchips", el);
        if (!ui.sys) { sub.innerHTML = ""; return; }
        var subs = strat.subTotals(R, ui.sys);
        sub.innerHTML = '<span class="muted small">Subassemblies:</span>' + subs.map(function (g) {
          return '<button class="x-sub' + (ui.sub === g.sub ? " on" : "") + '" data-sub="' + U.esc(g.sub) + '" aria-pressed="' + (ui.sub === g.sub) + '">' + U.esc(g.sub) + (g.domestic ? "" : ' <span class="x-sub-v">' + U.pct(g.dutyRate) + "</span>") + "</button>";
        }).join("");
        U.$all("#x-subchips [data-sub]", el).forEach(function (b) { b.onclick = function () { var s = b.getAttribute("data-sub"); select(ui.sys, ui.sub === s ? null : s); }; });
      }

      /* ---------------------------------------------------------------- right panel */
      function sysA(id) { return App.analysis.systems.filter(function (x) { return x.id === id; })[0] || null; }
      function sys2(id) { return two ? N.systems.filter(function (x) { return x.id === id; })[0] || null : null; }
      function subA(sys, sub) { var S = sysA(sys); return S ? S.subsystems.filter(function (x) { return x.name === sub; })[0] || null : null; }
      function partsTable(lines) {
        return '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Part</th><th>Tariff code</th><th>From</th><th class="num">Today</th><th>Lowest-tariff country</th></tr></thead><tbody>' +
          lines.map(function (lv) {
            return '<tr><td><button class="linkish" data-open="' + U.esc(lv.id) + '">' + U.esc(lv.name) + '</button></td><td class="mono small" title="' + U.esc(lv.code.scheme) + '">' + U.esc(lv.code.code) + "</td><td>" + U.esc(lv.originName) +
              '</td><td class="num">' + U.rateChip(lv.rate, lv.domestic) + "</td><td>" +
              (lv.gain > 0 ? U.esc(lv.best.name) + " " + U.pct(lv.best.rate) + (lv.best.pref ? ' <span class="muted tiny">' + U.esc(lv.best.pref) + "</span>" : "") : '<span class="muted small">' + (lv.domestic ? "local, no import" : "already the lowest") + "</span>") + "</td></tr>";
          }).join("") + "</tbody></table></div>";
      }
      function renderPanel() {
        var box = U.$("#x-panel", el), AN = App.analysis;
        if (!ui.sys) {
          var rows = systems.map(function (s) { return { s: s, a: sysA(s.id) }; }).sort(function (x, y) { return ((y.a || {}).rate || 0) - ((x.a || {}).rate || 0); });
          var max = Math.max.apply(null, rows.map(function (r) { return (r.a || {}).rate || 0; }).concat([1]));
          box.innerHTML = "<h2>Where the tariff sits</h2><p class=\"muted\">Average tariff on each system's parts at the " + U.esc(AN.assemblyName) + " plant (weighted by part value), and what it would be if every part came from the lowest-tariff country that already makes it. Pick one to drill in.</p>" +
            '<ul class="x-sysbars">' + rows.map(function (r) {
              var s = r.s, a = r.a || { rate: 0, bestRate: 0, count: 0, withGain: 0 };
              return '<li><button class="x-sysbar" data-sys="' + s.id + '"><span class="x-sb-n"><i class="sys-dot s' + s.color + '"></i>' + U.esc(s.name) + '</span><span class="x-sb-t"><i class="s' + s.color + '" style="width:' + ((a.rate || 0) / max * 100).toFixed(1) + '%"></i></span><span class="x-sb-v">' + U.pct(a.rate || 0) +
                '</span><span class="x-sb-s muted small">' + (a.withGain ? U.pct(a.bestRate) + " at lowest-tariff supplier countries · " : "") + a.count + " part" + (a.count === 1 ? "" : "s") + "</span></button></li>";
            }).join("") + "</ul>" +
            '<p class="note small">How it works: every piece of the model is a subassembly of the parts library (cells, BMS, e-motor, inverter, chiller, cameras…). Pick one to see each part\'s tariff code and its tariff from every country; the scenarios below show the tariff if it is made somewhere else or bought as a complete unit.</p>';
          U.$all("[data-sys]", box).forEach(function (b) { b.onclick = function () { select(b.getAttribute("data-sys"), null); }; });
          return;
        }
        var s = sysOf(ui.sys), a = sysA(ui.sys) || { rate: 0, bestRate: 0, count: 0, withGain: 0, subsystems: [], lines: [] };
        var ph = RM.phases.filter(function (p) { return p.id === s.phase; })[0] || {};
        var rsys = RM.systems.filter(function (x) { return x.id === ui.sys; })[0] || {};
        var sa = ui.sub ? subA(ui.sys, ui.sub) : null;
        var top = a.lines.slice().sort(function (x, y) { return y.rate - x.rate; })[0];
        var body = ui.sub
          ? "<h3>" + U.esc(ui.sub) + ' <button class="link small" id="x-clear-sub">show whole system</button></h3>' +
            (sa ? '<p class="muted small">Tariff ' + U.pct(sa.rate) + (sa.bestRate < sa.rate - 0.05 ? " today, " + U.pct(sa.bestRate) + " at lowest-tariff supplier countries" : "") + ".</p>" + partsTable(sa.lines)
              : '<p class="muted">This subassembly is on the model but not in your parts list. <button class="link" id="x-add">Add a part</button></p>')
          : '<h3>Subsystems</h3><div class="tbl-wrap"><table class="tbl compact x-subtbl"><thead><tr><th>Subsystem</th><th>Tariff codes</th><th class="num">Today</th><th class="num">Lowest</th></tr></thead><tbody>' +
            a.subsystems.map(function (g) {
              var dom = g.lines.every(function (lv) { return lv.domestic; });
              return '<tr><td><button class="linkish" data-subpick="' + U.esc(g.name) + '">' + U.esc(g.name) + '</button><div class="muted tiny">' + g.lines.length + " part" + (g.lines.length > 1 ? "s" : "") + "</div></td>" +
                '<td class="mono small">' + U.esc(g.codes.slice(0, 3).join(", ")) + (g.codes.length > 3 ? " …" : "") + "</td>" +
                '<td class="num">' + U.rateChip(g.rate || 0, dom) + '</td><td class="num">' + (dom ? "–" : U.pct(g.bestRate || 0)) + "</td></tr>";
            }).join("") + "</tbody></table></div>";
        box.innerHTML =
          '<div class="x-ph"><h2><i class="sys-dot s' + s.color + '"></i>' + U.esc(s.name) + '</h2><span class="tag">' + U.esc((ph.label || "") + (ph.window ? " · " + ph.window : "")) + "</span></div>" +
          '<div class="x-kpis">' +
            kpi("Tariff today", U.pct(a.rate || 0) + (two && sys2(ui.sys) ? " · " + U.pct(sys2(ui.sys).rate2 || 0) : ""), two ? N.plants[0].name + " plant · " + N.plants[1].name + " plant" : "average over " + a.count + " part" + (a.count === 1 ? "" : "s")) +
            kpi("At lowest-tariff supplier countries", U.pct(a.bestRate || 0), a.withGain ? a.withGain + " part" + (a.withGain > 1 ? "s" : "") + " can go lower" : "already the lowest") +
            kpi("Highest part", top ? U.pct(top.rate) : "–", top ? top.name : "") +
          "</div>" + body +
          (rsys.exposure ? '<details class="opts"><summary>Tariff exposure and levers for this system</summary><p class="small">' + U.esc(rsys.exposure) + '</p><ul class="small">' + (rsys.levers || []).map(function (l) { return "<li>" + U.esc(l) + "</li>"; }).join("") + "</ul></details>" : "") +
          '<div class="row-actions"><button class="btn sm" id="x-open-bom">Open in the parts list</button><button class="btn sm ghost" id="x-open-rm">Roadmap for this system</button></div>';
        U.$all("[data-open]", box).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-open")); }; });
        U.$all("[data-subpick]", box).forEach(function (b) { b.onclick = function () { select(ui.sys, b.getAttribute("data-subpick")); }; });
        if (U.$("#x-clear-sub", box)) U.$("#x-clear-sub", box).onclick = function () { select(ui.sys, null); };
        U.$("#x-open-bom", box).onclick = function () { App.ui.bom = { open: {} }; App.ui.bom.open[ui.sys] = true; App.go("bom"); var g = U.$('[data-grp="' + ui.sys + '"]'); if (g) g.scrollIntoView({ block: "center" }); };
        if (U.$("#x-add", box)) U.$("#x-add", box).onclick = function () { App.go("bom"); EVTN.views.bom.add(App); };
        U.$("#x-open-rm", box).onclick = function () { App.ui.rm = Object.assign(App.ui.rm || { when: "upcoming", jur: "all" }, { open: ui.sys }); App.go("roadmap"); U.$("#rm-sys").scrollIntoView(); };
      }
      function kpi(l, v, s) { return '<div class="x-kpi"><div class="k-l">' + U.esc(l) + '</div><div class="k-v">' + U.esc(v) + '</div><div class="k-s">' + U.esc(s) + "</div></div>"; }

      /* ---------------------------------------------------------------- scenario lanes + roadmap */
      function getLanes() {
        var p = planActive() ? plan() : null;
        return App.cached("lanes|" + ui.sys + "|" + ui.premium + "|" + JSON.stringify(p), function () {
          return strat.lanes(App.state, ui.sys, { base: R, premium: ui.premium, plan: p });
        });
      }
      /* How a scenario changes the vehicle duty in one export market (plain text). */
      function effectText(e) {
        var where = e.name + ": ", rates = "vehicle duty " + arrow(e.rateBefore || 0, e.rateAfter || 0);
        if (e.failing.length) {
          var f = e.failing[0];
          return where + f.agreement + " lost – " + f.label.replace(/ \(.*\)$/, "").toLowerCase() + " " + U.pct(f.value) + (f.dir === "max" ? " above " : " below ") + f.threshold + "% (" + rates + ")";
        }
        if (e.fixed.length) return where + e.fixed[0].agreement + " regained (" + rates + ")";
        return where + rates;
      }
      function effSig(e) { return e.failing.length || e.fixed.length || Math.abs((e.rateAfter || 0) - (e.rateBefore || 0)) >= 0.05; }
      function laneRates(l) { var b = l.rm ? l.rm.start.dutyRate : 0, a = l.rm ? l.rm.end.dutyRate : b; return { before: b, after: a, d: b - a }; }
      function laneBar(label, v, scale, cls) {
        var span = (scale.max - scale.min) || 1, zero = -scale.min / span * 100, w = Math.abs(v) / span * 100, left = v >= 0 ? zero : zero - w;
        return '<span class="lbar"><span class="lbar-l">' + label + '</span><span class="lbar-t"><i class="lbar-z" style="left:' + zero.toFixed(2) + '%"></i>' +
          '<i class="lbar-b ' + cls + (v < 0 ? " neg" : "") + '" style="left:' + left.toFixed(2) + "%;width:" + Math.max(Math.abs(v) >= 0.05 ? 0.8 : 0, w).toFixed(2) + '%"></i></span>' +
          '<span class="lbar-v">' + pts(v) + "</span></span>";
      }
      function renderLanes() {
        var box = U.$("#x-lanes", el);
        if (!ui.sys) {
          box.innerHTML = '<h2>Scenarios and roadmap</h2><p class="muted">Pick a system on the model to compare nearshoring, friend-shoring, localizing, buying it built and a phased best mix, with a month-by-month tariff roadmap.</p>';
          return;
        }
        var s = sysOf(ui.sys), lanes = getLanes(), cur = currentLane();
        var vals = lanes.map(function (l) { return laneRates(l).d; });
        var scale = { min: Math.min(0, Math.min.apply(null, vals)), max: Math.max(0.1, Math.max.apply(null, vals)) };
        var lowest = lanes.filter(function (l) { return l.id !== "today"; }).sort(function (a, b) { return laneRates(b).d - laneRates(a).d; })[0];
        box.innerHTML =
          '<div class="card-head"><div><h2>Scenarios for ' + U.esc(s.name) + '</h2><p class="muted">Each scenario moves this system\'s parts to other countries (or buys them as one unit) and re-checks every duty layer and the rules of origin for vehicle exports. A move is kept only if it lowers the program\'s combined duties and logistics, so a part that saves duty but breaks a vehicle rule of origin is not suggested.</p></div>' +
          '<label class="x-prem"><span>Price premium for a new source</span><input type="range" id="x-prem" min="0" max="40" step="5" value="' + ui.premium + '" aria-describedby="x-prem-help"><output id="x-prem-out">+' + ui.premium + '%</output></label></div>' +
          '<p class="muted small" id="x-prem-help">At +0% every new source is priced like today\'s. Raise it to see which moves still pay off when the new supplier is dearer.</p>' +
          '<div class="x-tl"><h3>How each scenario plays out over 36 months</h3><p class="muted small">Average tariff on this system\'s parts as each scenario\'s moves land (by their lead times). The highlighted line is the scenario selected below; click a line to select it.</p><div id="x-timeline"></div></div>' +
          '<div class="x-lanegrid"><div>' +
            '<div class="legend"><span><i class="sw s1"></i>Change in this system\'s average tariff</span></div>' +
            '<div class="lanes" role="group" aria-label="Scenarios">' + lanes.map(function (l) {
              var on = cur && cur.id === l.id, lr = laneRates(l);
              var eff = (l.marketEffects || []).filter(effSig);
              var meta = l.id === "today" ? "Starting point" : l.moves.length ? l.moves.length + " move" + (l.moves.length > 1 ? "s" : "") + " · done within " + doneBy(l) : "No move lowers the tariff";
              return '<button class="lane' + (on ? " on" : "") + '" data-lane="' + l.id + '" aria-pressed="' + on + '">' +
                '<span class="lane-h"><b>' + U.esc(l.name) + "</b>" + (lowest && lowest.id === l.id && lr.d >= 0.05 ? ' <span class="badge-best">Lowest tariff</span>' : "") + (l.fastest ? ' <span class="badge-fast">Most within 18 months</span>' : "") + "</span>" +
                '<span class="lane-d">' + U.esc(l.desc) + "</span>" +
                (l.id === "today" ? '<span class="lane-m">' + U.esc(s.name) + " tariff " + U.pct(lr.before) + "</span>" : laneBar("Tariff", lr.d, scale, "s1") + '<span class="lane-m">' + U.esc(arrow(lr.before, lr.after)) + "</span>") +
                '<span class="lane-m">' + U.esc(meta) + "</span>" +
                (eff.length ? '<span class="lane-e">' + eff.slice(0, 2).map(function (e) { return (e.rateAfter > e.rateBefore ? U.icon("alert", 12) : U.icon("check", 12)) + " " + U.esc(effectText(e)); }).join("<br>") + "</span>" : "") +
                "</button>";
            }).join("") + "</div>" +
          '</div><div id="x-roadmap"></div></div>';
        U.$all("[data-lane]", box).forEach(function (b) { b.onclick = function () { ui.lane = b.getAttribute("data-lane"); renderLanes(); if (ui.color === "plan") paint3d(); }; });
        var prem = U.$("#x-prem", box);
        prem.oninput = function () { U.$("#x-prem-out", box).textContent = "+" + prem.value + "%"; };
        prem.onchange = function () { ui.premium = Number(prem.value); renderLanes(); renderSubs(); if (ui.color === "plan") paint3d(); };
        renderRoadmap(U.$("#x-roadmap", box), cur, s);
        renderTimeline(U.$("#x-timeline", box), lanes, cur);
      }

      /* All scenarios on one timeline: a step line per scenario, highlighted when selected, named at its end. */
      function shortName(l) {
        return { near: "Nearshore", friend: "Friend-shore", local: "Make local", best: "Best mix", plan: "Your plan" }[l.id] || (l.id === "unit" && l.option ? "Buy built (" + l.option.X + ")" : l.name);
      }
      function renderTimeline(box, lanes, cur) {
        var withRm = lanes.filter(function (l) { return l.rm; });
        var base = withRm.length ? withRm[0].rm.start.dutyRate : ((sysA(ui.sys) || {}).rate || 0), narrow = (box.clientWidth || 600) < 520;
        var series = lanes.filter(function (l) { return l.id !== "today" && l.rm; }).map(function (l) {
          var pts0 = [{ m: 0, v: base }], level = base;
          l.rm.steps.forEach(function (st) {
            if (!st.moves.length) return;
            level = st.sysRate;
            pts0.push({ m: Math.min(36, Math.max.apply(null, st.moves.map(function (x) { return x.lead || 0; }))), v: level, st: st });
          });
          return { lane: l, pts: pts0, end: level, on: cur && cur.id === l.id };
        });
        var W = Math.max(300, Math.floor(box.clientWidth || 600)), H = narrow ? 210 : 230, padL = 48, padR = narrow ? 112 : 150, padT = 12, padB = 26;
        var vals = [base, 0];
        series.forEach(function (sr) { sr.pts.forEach(function (p) { vals.push(p.v); }); });
        var y0 = Math.min.apply(null, vals), y1 = Math.max.apply(null, vals), pad = (y1 - y0) * 0.12 || 1;
        y0 = Math.max(0, y0 - pad); y1 += pad;
        function X(m) { return padL + m / 36 * (W - padL - padR); }
        function Y(v) { return padT + (1 - (v - y0) / ((y1 - y0) || 1)) * (H - padT - padB); }
        var svg = '<svg class="chart tl" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + U.esc("Average tariff on this system's parts over 36 months for each scenario: " + series.map(function (sr) { return shortName(sr.lane) + " " + U.pct(sr.end); }).join(", ")) + '">';
        [0, 0.5, 1].forEach(function (t) {
          var v = y0 + t * (y1 - y0), y = Y(v);
          svg += '<line class="grid" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '"/><text class="tick" x="' + (padL - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end">' + U.esc(U.pct(v)) + "</text>";
        });
        (narrow ? [0, 18, 36] : [0, 6, 12, 18, 24, 36]).forEach(function (m) {
          svg += '<text class="tick" x="' + X(m).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="' + (m === 0 ? "start" : m === 36 ? "end" : "middle") + '">' + (m === 0 ? "Today" : m + (m === 36 && !narrow ? " months" : " mo")) + "</text>";
        });
        function path(sr) {
          var d = "M" + X(0).toFixed(1) + "," + Y(base).toFixed(1);
          sr.pts.slice(1).forEach(function (p) { d += "H" + X(p.m).toFixed(1) + "V" + Y(p.v).toFixed(1); });
          return d + "H" + X(36).toFixed(1);
        }
        // Selected line last, so it draws on top.
        series.slice().sort(function (a, b) { return (a.on ? 1 : 0) - (b.on ? 1 : 0); }).forEach(function (sr) {
          var tip = "<b>" + U.esc(sr.lane.name) + "</b><br>Tariff today " + U.pct(base) + " → " + U.pct(sr.end) +
            sr.pts.slice(1).map(function (p) { return "<br>by ≈" + p.m + " months: " + U.pct(p.v) + " (" + p.st.moves.length + " move" + (p.st.moves.length > 1 ? "s" : "") + ")"; }).join("") +
            (sr.pts.length < 2 ? "<br>No move lowers the tariff" : "");
          svg += '<path class="tl-line' + (sr.on ? " on" : "") + '" d="' + path(sr) + '"/>';
          sr.pts.slice(1).forEach(function (p) { svg += '<circle class="tl-dot' + (sr.on ? " on" : "") + '" cx="' + X(p.m).toFixed(1) + '" cy="' + Y(p.v).toFixed(1) + '" r="' + (sr.on ? 4.5 : 3.5) + '"/>'; });
          svg += '<path class="tl-hit" d="' + path(sr) + '" data-lane="' + sr.lane.id + '" data-tip="' + U.esc(tip) + '"/>';
        });
        // End labels, pushed apart so they never overlap.
        var labs = series.map(function (sr) { return { sr: sr, y: Y(sr.end) + 4 }; }).sort(function (a, b) { return a.y - b.y; });
        for (var i = 1; i < labs.length; i++) if (labs[i].y - labs[i - 1].y < 14) labs[i].y = labs[i - 1].y + 14;
        var over = labs.length ? labs[labs.length - 1].y - (H - padB + 2) : 0;
        if (over > 0) labs.forEach(function (lb) { lb.y -= over; });
        labs.forEach(function (lb) {
          svg += '<text class="tl-lab' + (lb.sr.on ? " on" : "") + '" x="' + (X(36) + 6).toFixed(1) + '" y="' + lb.y.toFixed(1) + '" data-lane="' + lb.sr.lane.id + '">' + U.esc(shortName(lb.sr.lane)) + " " + U.esc(U.pct(lb.sr.end)) + "</text>";
        });
        svg += "</svg>";
        box.innerHTML = svg;
        U.$all("[data-lane]", box).forEach(function (n) {
          n.addEventListener("click", function () { ui.lane = n.getAttribute("data-lane"); renderLanes(); if (ui.color === "plan") paint3d(); });
        });
      }
      function doneBy(l) {
        var last = 0;
        l.moves.forEach(function (m) { last = Math.max(last, m.lead || 0); });
        return last ? "≈" + last + " months" : "–";
      }

      function renderRoadmap(box, lane, s) {
        if (!lane || !lane.rm) { box.innerHTML = ""; return; }
        var rm = lane.rm, base = rm.start.dutyRate;
        var ptsL = [{ label: "Today", v: base, kind: "total" }];
        var level = base;
        rm.steps.forEach(function (st) { var nv = st.moves.length ? st.sysRate : level; ptsL.push({ label: st.horizon.short, v: nv, d: level - nv, step: st, kind: "step" }); level = nv; });
        ptsL.push({ label: "After", v: level, kind: "total" });
        var W = Math.max(300, Math.floor(box.clientWidth || 520)), H = 230, padT = 26, padB = 40, padL = 8, padR = 8;
        var max = Math.max.apply(null, ptsL.map(function (p) { return Math.max(p.v, p.kind === "step" ? p.v + p.d : 0); })) * 1.06 || 1;
        var band = (W - padL - padR) / ptsL.length, bw = Math.min(64, band * 0.58);
        function Y(v) { return padT + (1 - v / max) * (H - padT - padB); }
        var svg = '<svg class="chart wf" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + U.esc("Average tariff on " + s.name + " parts: today " + U.pct(base) + ", after this scenario " + U.pct(level)) + '">';
        svg += '<line class="grid" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(0) + '" y2="' + Y(0) + '"/>';
        var prevTop = null;
        ptsL.forEach(function (p, i) {
          var cx = padL + band * i + band / 2, x = cx - bw / 2, y0, y1, cls, label, tip;
          if (p.kind === "total") {
            y0 = Y(p.v); y1 = Y(0); cls = "s1";
            label = U.pct(p.v);
            tip = "<b>" + (i ? "After this scenario" : "Today") + "</b><br>Average tariff on " + U.esc(s.name) + " parts: " + U.pct(p.v);
          } else {
            var a = p.v + p.d, b = p.v;
            y0 = Y(Math.max(a, b)); y1 = Y(Math.min(a, b)); cls = p.d >= 0 ? "s3" : "s2";
            label = Math.abs(p.d) < 0.05 ? "no change" : pts(p.d);
            tip = "<b>" + U.esc(p.step.horizon.label) + "</b><br>" + (p.step.moves.length ? p.step.moves.map(function (m) { return U.esc(m.label); }).join("<br>") + "<br>Tariff " + arrow(a, b) : "No moves in this window");
          }
          if (prevTop !== null) svg += '<line class="ref" x1="' + (cx - band + bw / 2) + '" x2="' + x + '" y1="' + prevTop + '" y2="' + prevTop + '"/>';
          var h = Math.max(p.kind === "step" && Math.abs(p.d) < 0.05 ? 0 : 1.5, y1 - y0);
          if (h > 0) svg += '<rect class="' + cls + '" x="' + x.toFixed(1) + '" y="' + y0.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" data-tip="' + U.esc(tip) + '"/>';
          else svg += '<rect class="hit" x="' + x.toFixed(1) + '" y="' + (y0 - 6).toFixed(1) + '" width="' + bw.toFixed(1) + '" height="12" data-tip="' + U.esc(tip) + '"/><line class="ref" x1="' + x + '" x2="' + (x + bw) + '" y1="' + y0 + '" y2="' + y0 + '"/>';
          svg += '<text class="val" x="' + cx + '" y="' + (y0 - 8) + '" text-anchor="middle">' + U.esc(label) + "</text>";
          svg += '<text class="tick" x="' + cx + '" y="' + (H - padB + 16) + '" text-anchor="middle">' + U.esc(p.label) + "</text>";
          prevTop = p.kind === "total" && i ? null : Y(p.v);
        });
        svg += "</svg>";
        var steps = rm.steps.map(function (st) {
          return '<li class="rm-h' + (st.moves.length ? "" : " empty") + '"><div class="rm-hh"><b>' + U.esc(st.horizon.label) + "</b>" +
            (st.moves.length ? '<span class="muted small">tariff ' + U.esc(arrow(st.sysRateBefore, st.sysRate)) + " (" + pts(st.sysRateBefore - st.sysRate) + ")</span>" : '<span class="muted small">no moves</span>') + "</div>" +
            (st.moves.length ? '<ul class="rm-moves">' + st.moves.map(function (m) {
              var bits = ["≈" + m.lead + " months", m.kind === "localize" ? "localize" : m.kind === "complete" ? "buy built" : "re-source"];
              if (m.breakEvenPremium !== undefined && m.breakEvenPremium > 0.5) bits.push("pays off up to ≈+" + Math.round(m.breakEvenPremium) + "% price");
              if (m.test) bits.push(m.test.agreement + " content " + U.pct(m.test.share, 0) + (m.test.met ? " ≥ " : " < ") + m.test.need + "%");
              return "<li>" + U.esc(m.label) + ' <span class="muted small">' + U.esc(bits.join(" · ")) + "</span></li>";
            }).join("") + "</ul>" : "") + "</li>";
        }).join("");
        var offsetNote = App.result.assemblyTerr === "US" && lane.id !== "today" ? '<p class="footnote">' + U.icon("info", 12) + " These are border duty rates. For US assembly, Section 232 auto-parts duty can be partly refunded through the US offset (up to 3.75% of the vehicle's MSRP until 30 Apr 2030), so cutting 232 duty can matter less than the rate suggests.</p>" : "";
        box.innerHTML = '<h3 class="x-rm-h">Roadmap: ' + U.esc(lane.name) + "</h3>" +
          '<p class="muted small">Average tariff on ' + U.esc(s.name) + ' parts, today and after each window. Moves are timed by indicative lead times (re-sourcing to an existing supplier vs new capacity in ' + U.esc(eng.countryName(App.state.program.assembly)) + ").</p>" +
          svg + '<ol class="rm-list">' + steps + "</ol>" + offsetNote +
          '<div class="row-actions"><button class="btn primary sm" id="x-apply"' + (lane.moves.length ? "" : " disabled") + '>Apply to my parts list</button><button class="btn sm" id="x-save"' + (lane.moves.length ? "" : " disabled") + '>Save as scenario</button><button class="btn sm ghost" id="x-show">Colour the model by this scenario</button></div>';
        U.$("#x-show", box).onclick = function () { ui.color = "plan"; paint3d(); var h = U.$("#x-host", el); if (h && h.scrollIntoView) h.scrollIntoView({ block: "nearest", behavior: "smooth" }); };
        U.$("#x-save", box).onclick = function () {
          if (!lane.moves.length) return;
          var sc = JSON.parse(JSON.stringify(rm.sc));
          sc.id = "sc" + Date.now();
          sc.name = s.short + ": " + lane.name + (ui.premium ? " (+" + ui.premium + "% price)" : "");
          App.update(function (st) { st.scenarios.push(sc); }, { render: false });
          U.toast("Saved under What-if: " + sc.name);
        };
        U.$("#x-apply", box).onclick = function () {
          if (!lane.moves.length) return;
          App.confirm("Apply '" + lane.name + "' to your parts list?", "This changes " + lane.moves.length + " sourcing decision" + (lane.moves.length > 1 ? "s" : "") + " for " + s.name +
            (lane.moves.some(function (m) { return m.kind === "complete"; }) ? " and replaces the unit's components with one bought-in unit" : "") +
            ". Save it as a scenario first if you want to compare later.", "Apply", function () {
              var applied = eng.applyScenario(App.state, rm.sc);
              ui.plans[ui.sys] = { where: {}, unit: null };
              ui.lane = null;
              App.update(function (st) { st.bom = applied.bom; st.program.conversion_cost = applied.program.conversion_cost; });
              U.toast(s.short + ": parts list updated");
            });
        };
      }

      /* ---------------------------------------------------------------- where / how table */
      function renderSubs() {
        var box = U.$("#x-subs", el);
        if (!ui.sys) {
          box.innerHTML = '<h2>Where and how is it made?</h2><p class="muted">Pick a system to choose, subassembly by subassembly, the country it comes from and whether you assemble it or buy it built.</p>';
          return;
        }
        var s = sysOf(ui.sys), p = plan(), unit = strat.unitFor(ui.sys), A = App.state.program.assembly;
        var subs = strat.subTotals(R, ui.sys);
        var useUnit = !!(p.unit && unit);
        var html = '<div class="card-head"><div><h2>Where and how is ' + U.esc(s.name) + ' made?</h2><p class="muted">Build your own scenario: pick a country for each subassembly' + (unit ? ", or buy the " + U.esc(unit.name.toLowerCase()) + " built" : "") + '. It appears as “Your plan” in the scenarios above.</p></div>' +
          (planActive() ? '<button class="btn sm ghost" id="x-plan-clear">Clear my plan</button>' : "") + "</div>";
        if (unit) {
          var options = App.cached("unitopts|" + ui.sys + "|" + ui.premium, function () { return strat.completeOptions(App.state, ui.sys, { base: R, premium: ui.premium }); });
          var regional = options.filter(function (o) { return o.build === "regional"; });
          var chosen = useUnit ? options.filter(function (o) { return o.X === p.unit.X && o.build === (p.unit.build || "regional"); })[0] : null;
          if (useUnit && !chosen) chosen = options.filter(function (o) { return o.X === p.unit.X; })[0];
          var builds = useUnit ? options.filter(function (o) { return o.X === p.unit.X; }) : [];
          html += '<div class="unit-box"><h3>How is the ' + U.esc(unit.name.toLowerCase()) + " made?</h3>" +
            '<div class="seg" role="group" aria-label="Make or buy"><button data-make="inhouse" class="' + (useUnit ? "" : "on") + '" aria-pressed="' + !useUnit + '">Assembled at your plant from components</button><button data-make="buy" class="' + (useUnit ? "on" : "") + '" aria-pressed="' + useUnit + '">Bought built from a tier-1</button></div>' +
            (useUnit ? '<div class="form-grid"><label class="fld"><span>Tier-1 country</span><select id="x-unit-x">' + regional.map(function (o) {
              return opt(o.X, o.name + " · unit tariff " + U.pct(o.unitDutyRate) + (o.pref ? " · " + o.pref : "") + " · " + s.short + " " + U.pct(o.sys.dutyRate), p.unit.X);
            }).join("") + "</select></label>" +
              '<label class="fld"><span>Components inside the unit</span><select id="x-unit-b">' + builds.map(function (o) {
                return opt(o.build, o.build === "regional" ? "Sourced by the tier-1 in its own region" : "Today's components, routed through " + o.name, p.unit.build || "regional");
              }).join("") + "</select></label></div>" : "") +
            (chosen ? unitResult(chosen, unit) : '<p class="muted small">Today you buy the components and assemble the ' + U.esc(unit.name.toLowerCase()) + " in " + U.esc(eng.countryName(A)) + ": duty is paid on each component and your assembly labour is not dutiable. Switch to “Bought built” to compare tier-1 locations (HS " + U.esc(unit.hs) + ").</p>") +
            "</div>";
        }
        html += '<div class="tbl-wrap"><table class="tbl x-where"><thead><tr><th>Subassembly</th><th>Made in today</th><th class="num">Tariff today</th><th>Where should it be made?</th><th class="num">Tariff after</th><th>Lead time</th></tr></thead><tbody>' +
          subs.map(function (g) {
            var inUnit = useUnit && unit.subsystems.indexOf(g.sub) >= 0;
            var opts = inUnit || g.unit ? [] : App.cached("where|" + ui.sys + "|" + g.sub + "|" + ui.premium, function () { return strat.whereOptions(App.state, R, ui.sys, g.sub, ui.premium); });
            var pick = p.where[g.sub] || "";
            var chosenOpt = opts.filter(function (o) { return o.origin === pick; })[0];
            var kind = chosenOpt ? (chosenOpt.origin === A || chosenOpt.domestic ? "localize" : "resource") : null;
            var sel = inUnit ? '<span class="muted small">Inside the bought-in unit</span>' : g.unit ? '<span class="muted small">Bought-in unit (change it above)</span>' :
              '<select data-where="' + U.esc(g.sub) + '" aria-label="' + U.esc("Where should " + g.sub + " be made") + '">' + opt("", "Keep as today", pick) + opts.map(function (o) {
                return opt(o.origin, o.name + (o.today ? " (today)" : "") + " · tariff " + U.pct(o.dutyRate) + (o.pref ? " · " + o.pref : "") + (o.domestic && !o.today ? " · local" : ""), pick);
              }).join("") + "</select>";
            return '<tr class="' + (ui.sub === g.sub ? "cur" : "") + '"><td><button class="linkish" data-subpick="' + U.esc(g.sub) + '">' + U.esc(g.sub) + '</button><div class="muted tiny">' + g.lines.length + " line" + (g.lines.length > 1 ? "s" : "") + "</div></td>" +
              "<td>" + U.esc(g.origins.map(function (o) { return eng.countryName(o); }).join(", ")) + "</td>" +
              '<td class="num">' + U.rateChip(g.dutyRate, g.domestic) + "</td>" +
              "<td>" + sel + "</td>" +
              '<td class="num">' + (chosenOpt ? U.rateChip(chosenOpt.dutyRate, chosenOpt.domestic) + ' <span class="muted small">' + pts(g.dutyRate - chosenOpt.dutyRate) + "</span>" : "–") + "</td>" +
              "<td>" + (kind ? "≈" + strat.leadMonths(g.sub, kind) + " months · " + kind : "–") + "</td></tr>";
          }).join("") + "</tbody></table></div>";
        var planLane = planActive() ? getLanes().filter(function (l) { return l.id === "plan"; })[0] : null;
        var pr = planLane ? laneRates(planLane) : null;
        html += planLane ? '<div class="plan-sum"><b>Your plan:</b> average tariff on ' + U.esc(s.name) + " parts " + U.esc(arrow(pr.before, pr.after)) + " (" + pts(pr.d) + "). " +
          (planLane.marketEffects || []).filter(effSig).slice(0, 2).map(function (e) { return U.esc(effectText(e)) + ". "; }).join("") +
          '<button class="link" id="x-plan-show">Show it on the roadmap</button></div>' :
          '<p class="muted small">Tariffs here are for the subassembly alone (average over its parts, weighted by value); the scenario row “Your plan” shows the effect on the whole system and on vehicle exports through rules of origin.</p>';
        box.innerHTML = html;
        U.$all("[data-where]", box).forEach(function (sel) {
          sel.onchange = function () {
            var k = sel.getAttribute("data-where");
            if (sel.value) plan().where[k] = sel.value; else delete plan().where[k];
            ui.lane = planActive() ? "plan" : null;
            renderLanes(); renderSubs(); if (ui.color === "plan") paint3d();
          };
        });
        U.$all("[data-subpick]", box).forEach(function (b) { b.onclick = function () { select(ui.sys, b.getAttribute("data-subpick")); }; });
        U.$all("[data-make]", box).forEach(function (b) {
          b.onclick = function () {
            if (b.getAttribute("data-make") === "buy") {
              if (!plan().unit) {
                var best = App.cached("unitopts|" + ui.sys + "|" + ui.premium, function () { return strat.completeOptions(App.state, ui.sys, { base: R, premium: ui.premium }); }).filter(function (o) { return o.build === "regional"; })[0];
                plan().unit = { X: best ? best.X : A, build: "regional" };
              }
            } else plan().unit = null;
            ui.lane = planActive() ? "plan" : null;
            renderLanes(); renderSubs(); if (ui.color === "plan") paint3d();
          };
        });
        var ux = U.$("#x-unit-x", box), ub = U.$("#x-unit-b", box);
        if (ux) ux.onchange = function () { plan().unit = { X: ux.value, build: "regional" }; ui.lane = "plan"; renderLanes(); renderSubs(); if (ui.color === "plan") paint3d(); };
        if (ub) ub.onchange = function () { plan().unit.build = ub.value; ui.lane = "plan"; renderLanes(); renderSubs(); if (ui.color === "plan") paint3d(); };
        var clr = U.$("#x-plan-clear", box);
        if (clr) clr.onclick = function () { ui.plans[ui.sys] = { where: {}, unit: null }; ui.lane = null; renderLanes(); renderSubs(); if (ui.color === "plan") paint3d(); };
        var show = U.$("#x-plan-show", box);
        if (show) show.onclick = function () { ui.lane = "plan"; renderLanes(); var l = U.$("#x-lanes", el); if (l.scrollIntoView) l.scrollIntoView({ block: "start", behavior: "smooth" }); };
      }
      function unitResult(o, unit) {
        var t = o.u.test, bits = [], v = o.u.value || 0;
        bits.push(U.chip(o.unitDutyRate < 1 ? "good" : o.unitDutyRate < 15 ? "warning" : "critical", "Unit tariff " + U.pct(o.unitDutyRate)));
        if (t) bits.push(U.chip(t.met ? "good" : "serious", U.esc(t.agreement) + " content " + U.pct(t.share, 0) + (t.met ? " ≥ " : " < ") + t.need + "%"));
        else if (!o.u.domestic) bits.push(U.chip("info", "No trade agreement with the plant"));
        else bits.push(U.chip("local", "Same customs territory as the plant"));
        var eff = (o.marketEffects || []).filter(effSig);
        var share = function (x) { return v > 0 ? U.pct(x / v * 100, 0) : "–"; };
        var before = (sysA(ui.sys) || {}).rate || 0;
        return '<div class="unit-res"><p>' + bits.join(" ") + "</p>" +
          '<p class="small">The unit\'s price is made of components (' + share(o.u.compValue) + ")" + (o.u.embedded >= 1 ? ", the tier-1's own import duty on them (" + share(o.u.embedded) + ")" : "") +
          " and its assembly value-add (" + share(o.u.valueAdd) + ")" + (ui.premium ? ", plus a " + ui.premium + "% premium" : "") + ". Average tariff on " + U.esc(sysOf(ui.sys).name) + " parts: " + U.esc(arrow(before, o.sys.dutyRate)) + ".</p>" +
          (eff.length ? '<p class="small">' + eff.slice(0, 2).map(function (e) { return (e.rateAfter > e.rateBefore ? U.icon("alert", 12) : U.icon("check", 12)) + " " + U.esc(effectText(e)); }).join("<br>") + "</p>" : "") +
          (o.originRisk ? '<p class="alert small">' + U.icon("alert", 12) + " " + U.pct(o.originRisk.cnShare, 0) + " of the unit's component value is Chinese. If assembly in " + U.esc(o.name) + " is not a substantial transformation, US Customs can treat the unit as Chinese origin: its tariff would be " + U.pct(o.originRisk.rateIfCN) + " instead of " + U.pct(o.unitDutyRate) + ".</p>" : "") +
          '<p class="muted small">' + U.esc(unit.note) + " The tier-1's value-add is assumed to replace your own assembly one-for-one.</p></div>";
      }

      /* ---------------------------------------------------------------- selection + wiring */
      function select(sys, sub) {
        var changed = sys !== ui.sys;
        ui.sys = sys || null;
        ui.sub = sys ? sub || null : null;
        if (changed) { ui.lane = null; if (!ui.sys && ui.color === "plan") ui.color = "duty"; }
        paint3d();
        renderChips();
        renderPanel();
        if (changed) { renderLanes(); }
        renderSubs();
      }

      U.$all("#x-color button", el).forEach(function (b) { b.onclick = function () { if (b.disabled) return; ui.color = b.getAttribute("data-c"); paint3d(); }; });
      U.$all("#x-plant button", el).forEach(function (b) { b.onclick = function () { ui.plant = Number(b.getAttribute("data-pl")); if (ui.color === "system") ui.color = "duty"; paint3d(); }; });
      var ex = U.$("#x-explode", el);
      ex.oninput = function () { ui.explode = Number(ex.value); if (viewer) viewer.setExplode(ui.explode / 100, false); };
      U.$("#x-zin", el).onclick = function () { if (viewer) viewer.zoom(0.85); };
      U.$("#x-zout", el).onclick = function () { if (viewer) viewer.zoom(1.18); };
      U.$("#x-reset", el).onclick = function () { if (viewer) { viewer.resetView(); viewer.setExplode(0.85, true); } ui.explode = 85; ex.value = 85; };
      if (viewer && viewer.intro && Math.abs(viewer.explode.target - ui.explode / 100) > 0.001) viewer.setExplode(ui.explode / 100, true);

      paint3d();
      renderChips();
      renderPanel();
      renderLanes();
      renderSubs();
    }
  };
})();
