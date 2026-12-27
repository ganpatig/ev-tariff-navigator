/* Parts list: every part by EV system, where it is bought, its tariff today and the lowest-tariff country that makes it.
   Rates only (% of customs value); no money amounts. Adding parts and bringing or saving a list happen in drawers. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  var PRESETS = [["full", "The whole car"], ["phase1", "Battery and e-powertrain"], ["battery", "Battery only"], ["cellplant", "Cell plant: raw and refined materials"], ["granular", "This list, split into components (bolts, chips…)"]];
  // Assumptions the import made: the user should look at them.
  var CONFIRM = [["code from name", "Code taken from the part name: confirm"], ["near code", "Nearest tariff line: confirm"], ["usual country", "Usual source country: confirm"]];

  function originOptions(App, sel) {
    var eng = App.eng, opt = App.opt, h = opt("LOCAL", eng.countryName(App.state.program.assembly) + " (local)", sel);
    Object.keys(eng.regionNames).forEach(function (rg) {
      var cs = eng.originCountries().filter(function (c) { return c.region === rg; });
      if (cs.length) h += '<optgroup label="' + U.esc(eng.regionNames[rg]) + '">' + cs.map(function (c) { return opt(c.code, c.name, sel); }).join("") + "</optgroup>";
    });
    return h;
  }
  function pts(x) { return U.pct(Math.abs(x)).replace("%", "") + " pts"; }
  function count(n, one, many) { return n + " " + (n === 1 ? one : many || one + "s"); }

  EVTN.views.bom = {
    render: function (el, App) {
      var eng = App.eng, st = App.state, A = App.analysis, N = App.network, two = !!(N && N.two), o = A.overall;
      var CS = two ? 6 : 5, lv2Of = {}, byId = {}, opts = {};
      if (two) N.plants[1].analysis.lines.forEach(function (x) { lv2Of[x.id] = x; });
      st.bom.forEach(function (l) { byId[l.id] = l; });
      var ui = App.ui.bom || (App.ui.bom = {});
      ui.q = ui.q || "";
      if (!ui.open) { ui.open = {}; if (A.systems[0]) ui.open[A.systems[0].id] = true; }

      // The parts to show. A search also finds a part by its other names ("BECM" finds the battery control unit).
      function filter() {
        var q = ui.q.trim().toLowerCase(), ids = {};
        if (q.length > 1) {
          var res = App.finder.search(q, { limit: 30, kinds: ["component", "library"] });
          if (!res.closest) res.forEach(function (m) { if (m.score >= 58 || m.plain) ids[m.item.key] = 1; });
        }
        return function (lv, sub) {
          var l = byId[lv.id] || {};
          if (ui.onlyGain && !(lv.gain > 0)) return false;
          return !q || ids["component:" + l.comp] || ids["library:" + l.lib] || (lv.name + " " + lv.hs + " " + lv.code.code + " " + lv.originName + " " + sub.name).toLowerCase().indexOf(q) >= 0;
        };
      }
      function row(lv) {
        var l = byId[lv.id] || {}, id = U.esc(lv.id), v2 = two ? lv2Of[lv.id] : null;
        var why = lv.pref ? lv.pref : lv.layers.filter(function (L) { return L.add > 0; }).map(App.layerShort).join(" + ");
        return '<tr data-id="' + id + '"><td class="pn"><button class="linkish" data-open="' + id + '">' + U.esc(lv.name) + '</button><div class="muted small"><span class="mono">' + U.esc(lv.code.code) + "</span>" + (lv.code.exact ? "" : ' <span title="' + U.esc(lv.code.note || "") + '">(first 6 digits)</span>') + "</div>" +
            CONFIRM.map(function (t) { return (l.tags || []).indexOf(t[0]) >= 0 ? '<div class="tiny warn-t" title="' + U.esc(l.notes || "") + '">' + t[1] + "</div>" : ""; }).join("") + "</td>" +
          '<td><select data-from="' + id + '" data-keep="from:' + id + '" aria-label="Country that supplies ' + U.esc(lv.name) + '">' + (opts[l.origin || lv.origin] || (opts[l.origin || lv.origin] = originOptions(App, l.origin || lv.origin))) + "</select></td>" +
          '<td><button class="chip-btn" data-open="' + id + '" aria-label="How the tariff on ' + U.esc(lv.name) + ' adds up">' + U.rateChip(lv.rate, lv.domestic) + "</button>" + (why ? '<div class="muted tiny">' + U.esc(why) + "</div>" : "") + "</td>" +
          (two ? "<td>" + (v2 ? '<button class="chip-btn" data-open="' + id + '" aria-label="' + U.esc(lv.name + " into " + N.plants[1].name) + '">' + U.rateChip(v2.rate, v2.domestic) + "</button>" + (v2.origin !== lv.origin ? '<div class="muted tiny">from ' + U.esc(v2.originName) + "</div>" : "") : "–") + "</td>" : "") +
          '<td class="best">' + (lv.domestic ? '<span class="muted small">Made locally</span>' : lv.gain > 0 ? '<span class="best-in"><span>' + U.rateChip(lv.best.rate, lv.best.domestic) + " " + U.esc(lv.best.name) + '<span class="muted tiny">saves ' + pts(lv.gain) + (lv.best.pref ? ", " + U.esc(lv.best.pref) : "") + "</span></span>" +
            '<button class="btn sm" data-best="' + id + '" data-to="' + U.esc(lv.best.origin) + '" aria-label="Buy ' + U.esc(lv.name) + " from " + U.esc(App.the(lv.best.name)) + '">Use</button></span>' : '<span class="muted small">Already the lowest</span>') + "</td>" +
          '<td class="acts"><button class="icon-btn" data-del="' + id + '" aria-label="Remove ' + U.esc(lv.name) + '">' + U.icon("trash", 16) + "</button></td></tr>";
      }

      // One group per system. The rows of a closed group are only made when it is opened.
      var groups = [];
      function groupRows(S) {
        return S.subs.map(function (x) {
          var sub = x.sub;
          return '<tr class="sub"><th colspan="' + CS + '">' + U.esc(sub.name) + ' <span class="muted small">' + U.pct(sub.rate) + (sub.bestRate < sub.rate - 0.05 ? " today, could be " + U.pct(sub.bestRate) : "") + "</span></th></tr>" + x.lines.map(row).join("");
        }).join("");
      }
      function draw() {
        var ok = filter(), hunting = !!(ui.q.trim() || ui.onlyGain), box = U.$("#b-tbl", el), n = 0;
        groups = A.systems.map(function (S) {
          var subs = S.subsystems.map(function (sub) { return { sub: sub, lines: sub.lines.filter(function (lv) { return ok(lv, sub); }) }; }).filter(function (x) { return x.lines.length; });
          return { S: S, subs: subs, n: subs.reduce(function (s, x) { return s + x.lines.length; }, 0) };
        }).filter(function (g) { n += g.n; return g.n; });
        groups.forEach(function (g) { g.open = ui.q.trim() ? true : !!ui.open[g.S.id]; });
        box.innerHTML = groups.length ? '<div class="tbl-wrap"><table class="tbl bom"><thead><tr><th>Part</th><th>Buy from</th><th>Tariff today</th>' + (two ? "<th>Into " + U.esc(App.the(App.second())) + "</th>" : "") + "<th>Lowest-tariff country</th><th></th></tr></thead>" + groups.map(function (g) {
          var S = g.S;
          return '<tbody class="grp"><tr class="grp"><th colspan="' + CS + '"><button class="grp-b" data-grp="' + S.id + '" data-keep="grp:' + S.id + '" aria-expanded="' + g.open + '" aria-controls="b-g-' + S.id + '">' + U.icon("chevron", 18) + "<b>" + U.esc(S.name) + '</b><span class="muted small">' + (hunting ? g.n + " of " : "") + count(S.count, "part") + "</span>" +
            '<span class="grp-r">' + U.rateChip(S.rate || 0) + (S.bestRate < S.rate - 0.05 ? '<span class="muted small">could be ' + U.pct(S.bestRate) + "</span>" : "") + "</span></button></th></tr></tbody>" +
            '<tbody id="b-g-' + S.id + '"' + (g.open ? "" : " hidden") + ">" + (g.open ? groupRows(g) : "") + "</tbody>";
        }).join("") + "</table></div>" : '<p class="muted">' + (A.lines.length ? "No part in your list matches." + (ui.q.trim() ? ' <button class="link" data-look="' + U.esc(ui.q.trim()) + '">Look “' + U.esc(ui.q.trim()) + '” up in the whole catalogue</button>' : "") : "The list is empty. Add a part, or start from a typical list under Import or export.") + "</p>";
        var all = U.$("#b-all", el), closed = groups.some(function (g) { return !g.open; });
        all.hidden = !groups.length || !!ui.q.trim();
        all.textContent = closed ? "Open all" : "Close all";
        all.onclick = function () { groups.forEach(function (g) { ui.open[g.S.id] = closed; }); draw(); };
        App.stackTables(box);
      }

      el.innerHTML =
        '<section class="card">' +
          '<div class="card-head"><div><h2>' + count(o.count, "part") + " into " + U.esc(App.the(A.assemblyName)) + '</h2><p class="muted">Average tariff <b>' + U.pct(o.rate) + "</b> today" + (o.withGain ? ", <b>" + U.pct(o.bestRate) + "</b> if each came from the lowest-tariff country that already makes it" : "; every part already comes from the lowest-tariff country that makes it") + ". Click a part to see how its tariff adds up.</p></div>" +
            '<div class="row-actions"><button class="btn primary" id="b-add">' + U.icon("plus", 16) + ' Add a part</button><button class="btn" id="b-files">Import or export</button></div></div>' +
          (ui.report ? '<p class="note" id="b-report">' + U.esc(ui.report) + ' <button class="link" id="b-ok">Got it</button></p>' : st.program.own_bom ? "" : App.listNote()) +
          '<div class="filters"><input type="search" id="b-q" placeholder="Search your list" value="' + U.esc(ui.q) + '" aria-label="Search your parts list by any name, code or country">' +
            '<label class="check"><input type="checkbox" id="b-only"' + (ui.onlyGain ? " checked" : "") + '><span>Only parts with a lower-tariff country</span></label><button class="btn sm ghost" id="b-all"></button></div>' +
          '<div id="b-tbl"></div>' +
          '<p class="muted small">Rates are % of the customs value with every duty that applies. Averages are weighted by typical part value. "Lowest-tariff country" only names countries that already make the part and assumes the supplier certifies origin; click the part for every country. "First 6 digits": the importing country adds its own digits.</p>' +
        "</section>" +
        App.fold("b-why", "Which duties cause the tariff", "By vehicle system", '<div id="b-sys" class="chart-box"></div>');
      draw();
      App.whenOpen(el, "b-why", function () {
        C.stackedBars(U.$("#b-sys", el), A.systems.map(function (S) { var s = App.split(S.lines); return { label: S.name, values: s.values, total: S.rate || 0 }; }), App.SEGS, { fmt: function (v) { return U.pct(v); }, aria: "Average tariff by EV system and duty", labelW: 210 });
      });

      // events
      App.wireListNote(el);
      U.$("#b-add", el).onclick = function () { EVTN.views.bom.add(App); };
      U.$("#b-files", el).onclick = function () { EVTN.views.bom.files(App); };
      var okb = U.$("#b-ok", el), q = U.$("#b-q", el);
      if (okb) okb.onclick = function () { delete ui.report; App.render(); };
      q.oninput = U.debounce(function () { ui.q = q.value; draw(); }, 200);
      U.$("#b-only", el).onchange = function (e) { ui.onlyGain = e.target.checked; draw(); };
      var box = U.$("#b-tbl", el);
      /* The page was drawn again: the focus stays on the row that was worked on, or goes to the one that took its place. */
      function stay(id, n, what) {
        var rows = U.$all("#b-tbl tr[data-id]", el), r = rows.filter(function (x) { return x.getAttribute("data-id") === id; })[0] || rows[Math.min(n, rows.length - 1)], f = r && U.$(what, r);
        if (f) f.focus({ preventScroll: true });
      }
      box.onclick = function (e) {
        var b = e.target.closest("button"), id;
        if (!b) return;
        var n = U.$all("tr[data-id]", box).indexOf(b.closest("tr"));
        if (b.hasAttribute("data-open")) App.openPart(b.getAttribute("data-open"));
        else if (b.hasAttribute("data-grp")) {
          id = b.getAttribute("data-grp");
          var g = groups.filter(function (x) { return x.S.id === id; })[0], tb = U.$("#b-g-" + id, box);
          g.open = !g.open; ui.open[id] = g.open;
          if (g.open && !tb.innerHTML) { tb.innerHTML = groupRows(g); App.stackTables(box); }
          tb.hidden = !g.open; b.setAttribute("aria-expanded", String(g.open));
          if (!ui.q.trim()) U.$("#b-all", el).textContent = groups.some(function (x) { return !x.open; }) ? "Open all" : "Close all";
        } else if (b.hasAttribute("data-best")) {
          id = b.getAttribute("data-best");
          var to = b.getAttribute("data-to"), was = Object.assign({}, byId[id]);
          App.buyFrom(id, to);
          stay(id, n, "select");
          U.toast(was.name + " now comes from " + App.the(eng.countryName(to)) + ".", "", function () { App.setLine(id, function (l) { l.origin = was.origin; l.mode = was.mode; }); });
        } else if (b.hasAttribute("data-del")) {
          id = b.getAttribute("data-del");
          var at = App.state.bom.map(function (l) { return l.id; }).indexOf(id), gone = App.state.bom[at];
          App.update(function (s) { s.bom.splice(at, 1); });
          stay(id, n, "[data-open]");
          U.toast(gone.name + " removed.", "", function () { App.update(function (s) { s.bom.splice(Math.min(at, s.bom.length), 0, gone); }); });
        }
      };
      box.onchange = function (e) { var id = e.target.getAttribute("data-from"); if (id) App.buyFrom(id, e.target.value); };
    },

    /* Drawer: search or browse the catalogue, click to add. It stays open, so several parts can be added. */
    add: function (App) {
      var eng = App.eng, fd = App.finder;
      App.openDrawer('<h2 id="drawer-title">Add a part</h2><label class="big-search">' + U.icon("search", 18) + '<input type="search" id="ad-q" data-focus placeholder="Any name or tariff code" aria-label="Find a part to add" autocomplete="off"></label><div id="ad-res"></div>', function (root) {
        var q = U.$("#ad-q", root), box = U.$("#ad-res", root), added = {};
        function btn(key, html) { return '<button class="hit" data-add="' + U.esc(key) + '">' + html + '<span class="hit-a">' + (added[key] ? U.icon("check", 16) + " Added" : U.icon("plus", 16) + " Add") + "</span></button>"; }
        function draw() {
          var t = q.value.trim();
          if (t.length < 2) {
            box.innerHTML = '<p class="muted small">Or pick one of the main assemblies:</p>' + Object.keys(eng.SYSTEM_LABELS).map(function (s) {
              var ps = eng.library.filter(function (p) { return p.system === s; });
              return ps.length ? App.more(U.esc(eng.SYSTEM_LABELS[s]) + '&nbsp;<span class="muted small">' + ps.length + "</span>", ps.map(function (p) { return btn("library:" + p.id, '<span class="hit-n"><b>' + U.esc(p.name) + '</b><span class="muted small">' + U.esc(p.subsystem) + '</span></span><span class="hit-c mono">' + U.esc(p.hs_code) + "</span>"); }).join("")) : "";
            }).join("");
            return;
          }
          var res = fd.search(t, { limit: 20 });
          box.innerHTML = (res.closest ? '<p class="muted small">No exact match. These are the closest:</p>' : "") + res.map(function (m) { return btn(m.item.key, App.hitRow(m)); }).join("");
        }
        q.oninput = U.debounce(draw, 150);
        box.onclick = function (e) {
          var b = e.target.closest("[data-add]");
          if (!b) return;
          var k = b.getAttribute("data-add");
          EVTN.views.finder.add(App, k);
          added[k] = 1;
          U.$(".hit-a", b).innerHTML = U.icon("check", 16) + " Added";
        };
        draw();
      });
    },

    /* Drawer: bring your own list, save this one, or start from a typical one. */
    files: function (App) {
      App.openDrawer('<h2 id="drawer-title">Import or export</h2>' +
        '<h3>Use your own parts list</h3><ol class="steps"><li>Take the template, or any CSV file with a column of part names.<br><button class="btn sm" id="b-tpl">' + U.icon("download", 15) + " Template</button></li>" +
          "<li>Fill in the names your company uses. Countries and tariff codes help; where they are missing the app fills in the usual ones and marks them.</li>" +
          '<li>Open the file here. It stays on this computer.<br><label class="btn sm primary file">' + U.icon("upload", 15) + ' Open a CSV file<input type="file" id="b-file" accept=".csv,text/csv"></label></li></ol><p id="b-msg" role="alert"></p>' +
        '<h3>Save this list</h3><p class="muted small">With the tariff codes, today\'s tariffs and the lowest-tariff countries. The file can be opened here again.</p><button class="btn sm" id="b-export">' + U.icon("download", 15) + " Export CSV</button>" +
        '<h3>Start from a typical list</h3><p class="muted small">This replaces the parts you have now.</p><div class="picks">' + PRESETS.map(function (p) { return '<button class="btn sm ghost" data-preset="' + p[0] + '">' + p[1] + "</button>"; }).join("") + "</div>", function (root) {
        var msg = U.$("#b-msg", root), file = U.$("#b-file", root);
        U.$("#b-tpl", root).onclick = function () {
          U.download("parts-template.csv", "Part name,Tariff code (if you know it),Supplier country,Quantity,Value per piece (optional: only weights the averages)\nTraction inverter,8504.40.9578,Germany,1,\nHex bolt M8,,China,120,\nBrake caliper,,Mexico,4,\n", "text/csv");
        };
        U.$("#b-export", root).onclick = App.exportBOM;
        file.onchange = function () { var f = file.files && file.files[0]; if (f) importFile(App, f, function (t) { msg.textContent = t; msg.className = "warn-t"; file.value = ""; }); };
        U.$all("[data-preset]", root).forEach(function (b) {
          b.onclick = function () {
            var v = b.getAttribute("data-preset"), back = undoList(App);
            App.ui.bom = {};
            App.update(function (s) { if (v !== "granular") delete s.program.own_bom; s.bom = v === "granular" ? App.finder.granular(s) : App.eng.presetBOM(v, s.program.assembly, s.program.vehicle); });
            App.closeDrawer();
            U.toast(count(App.state.bom.length, "part") + " in the list.", "", back);
          };
        });
      });
    }
  };

  /* Remembers the list as it is now and returns what puts it back. */
  function undoList(App) {
    var was = JSON.parse(JSON.stringify({ bom: App.state.bom, own: App.state.program.own_bom || false }));
    return function () {
      App.ui.bom = {};
      App.update(function (s) { s.bom = was.bom; if (was.own) s.program.own_bom = was.own; else delete s.program.own_bom; });
    };
  }

  function importFile(App, f, fail) {
    var rd = new FileReader(), ansi = false;
    rd.onload = function () {
      // Excel's plain "CSV" is not UTF-8: letters such as ü come out broken, so read it again in the Windows character set.
      if (!ansi && /\ufffd/.test(String(rd.result))) { ansi = true; rd.readAsText(f, "windows-1252"); return; }
      var rows = U.parseCSV(String(rd.result || ""));
      var got = App.finder.importRows(rows, App.state.program.assembly, App.state.program.vehicle);
      if (!got.lines.length) { fail(rows.length ? "No part in that file could be placed. The first row must name the columns, one of them “Part name”: compare it with the template." : "That file has no rows."); return; }
      var say = [];
      if (got.fromName) say.push(count(got.fromName, "tariff code") + " taken from the part name");
      if (got.nearCode) say.push(count(got.nearCode, "code") + " matched to the nearest line");
      if (got.usual) say.push(count(got.usual, "blank country", "blank countries") + " filled with the usual source");
      App.ui.bom = { report: count(got.lines.length, "part") + " imported." + (say.length ? " " + say.join("; ") + ": marked in the list, please confirm." : "") +
        (got.skipped.length ? " Left out: " + got.skipped.slice(0, 6).map(function (x) { return x.name + " (" + x.why + ")"; }).join("; ") + (got.skipped.length > 6 ? " and " + (got.skipped.length - 6) + " more" : "") + "." : "") };
      var back = undoList(App);
      App.update(function (s) { s.bom = got.lines; s.program.own_bom = true; });
      App.closeDrawer();
      U.toast(count(got.lines.length, "part") + " imported" + (got.skipped.length ? ", " + got.skipped.length + " left out" : "") + ".", "", back);
    };
    rd.onerror = function () { fail("The file could not be read."); };
    rd.readAsText(f);
  }
})();
