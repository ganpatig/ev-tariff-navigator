/* Find a part: any name a company or a supplier uses for it, an abbreviation or a tariff code brings up the part, its
   tariff code and its lowest tariff into each factory. With an empty field the whole catalogue can be browsed by vehicle
   system. A part opens in a drawer: its other names, every usual supplier country, alone or inside its assembly.
   Rates only (% of customs value). */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;
  var EXAMPLES = ["choke", "BECM", "e-axle", "frunk", "M8 bolt", "SiC MOSFET", "seat foam", "8541.29"];
  var KIND = { library: "Assembly", line: "Tariff line" };
  var FIRST = 12;            // results shown before "Show all": the part that was meant is nearly always among the first three

  function plantsOf(App) {
    var N = App.network, a = App.state.program.assembly, out = [{ code: a, name: App.eng.countryName(a) }];
    if (N && N.two && N.plants[1].country !== a) out.push({ code: N.plants[1].country, name: N.plants[1].countryName });
    return out;
  }
  function rateCell(App, list) {
    var b = App.lowest(list), cn = list.filter(function (r) { return r.origin === "CN"; })[0];
    if (!b) return '<span class="muted small">no usual supplier listed</span>';
    return U.rateChip(b.rate, b.domestic) + ' <span class="small">from ' + U.esc(b.name) + (b.pref ? " (" + U.esc(b.pref) + ")" : "") + "</span>" +
      (cn && cn !== b ? '<div class="muted tiny">China ' + U.pct(cn.rate) + "</div>" : "");
  }
  function place(App, it) { return (App.eng.SYSTEM_LABELS[it.system] || it.system) + " · " + it.subsystem; }
  /* The parts that are in the user's list already: key of the part -> id of the line. */
  function mine(App) {
    var out = {};
    App.state.bom.forEach(function (l) { var it = App.itemOf(l); if (it && !out[it.key]) out[it.key] = l.id; });
    return out;
  }

  /* ---------------------------------------------------------------- nothing typed yet */
  function browse(App, ui) {
    var eng = App.eng, n = eng.meta.counts, all = App.finder.items.filter(function (it) { return it.kind !== "line"; });
    var systems = Object.keys(eng.SYSTEM_LABELS).map(function (s) { return { id: s, name: eng.SYSTEM_LABELS[s], parts: all.filter(function (it) { return it.system === s; }) }; }).filter(function (s) { return s.parts.length; });
    var cur = systems.filter(function (s) { return s.id === ui.sys; })[0], subs = [];
    if (cur) cur.parts.forEach(function (it) { if (subs.indexOf(it.subsystem) < 0) subs.push(it.subsystem); });
    return '<p class="muted">Type what your company or supplier calls it. ' + (n.part_names ? n.part_names.toLocaleString("en-US") + " names lead to " + all.length + " parts and assemblies, with the names " + App.finder.companies.length + " companies use in their own manuals and catalogues. A misspelled name brings up the closest parts." : "A misspelled name brings up the closest parts.") + "</p>" +
      '<p class="lookup"><span>Try:</span> ' + EXAMPLES.map(function (x) { return '<button class="pick" data-fex="' + U.esc(x) + '">' + U.esc(x) + "</button>"; }).join("") + "</p>" +
      "<h3>Or browse by vehicle system</h3>" +
      '<div class="picks" role="group" aria-label="Vehicle system">' + systems.map(function (s) {
        return '<button class="btn sm' + (cur === s ? " primary" : "") + '" data-fsys="' + s.id + '" data-keep="fsys:' + s.id + '" aria-pressed="' + (cur === s) + '">' + U.esc(s.name) + " <span>" + s.parts.length + "</span></button>";
      }).join("") + "</div>" +
      (cur ? '<div class="cat">' + subs.map(function (sub) {
        return "<section><h4>" + U.esc(sub) + "</h4><ul>" + cur.parts.filter(function (it) { return it.subsystem === sub; }).sort(function (a, b) { return a.kind === b.kind ? (a.name < b.name ? -1 : 1) : a.kind === "library" ? -1 : 1; }).map(function (it) {
          return '<li><button class="linkish" data-fopen="' + U.esc(it.key) + '">' + U.esc(it.name) + "</button>" + (it.kind === "library" ? ' <span class="tag">Assembly</span>' : "") + "</li>";
        }).join("") + "</ul></section>";
      }).join("") + "</div>" : "");
  }

  /* ---------------------------------------------------------------- results */
  function results(App, ui) {
    var eng = App.eng, fd = App.finder, plants = plantsOf(App), res = fd.search(ui.q, { limit: 40 }), have = mine(App);
    var fam = ui.family ? fd.families.filter(function (f) { return f.id === ui.family; })[0] : null;
    var list = fam ? fd.family(fam.id).map(function (it) { return { item: it, why: "", who: [] }; }) : res;
    var rows = (ui.all ? list : list.slice(0, FIRST)).map(function (m) {
      var it = m.item, note = App.hitNote(m);
      return '<tr><td><button class="linkish" data-fopen="' + U.esc(it.key) + '" data-keep="open:' + U.esc(it.key) + '">' + U.esc(it.name) + "</button>" + (KIND[it.kind] ? ' <span class="tag">' + KIND[it.kind] + "</span>" : "") +
          (note ? '<div class="small">' + U.esc(note) + "</div>" : "") + (it.kind === "line" ? "" : '<div class="muted tiny">' + U.esc(place(App, it)) + "</div>") + "</td>" +
        '<td><span class="mono">' + U.esc(it.hs) + "</span>" + (it.kind === "line" ? "" : '<div class="muted tiny">' + U.esc(U.cut(it.desc, 110)) + "</div>") + "</td>" +
        plants.map(function (pl) { return "<td>" + rateCell(App, App.usual(it, pl.code)) + "</td>"; }).join("") +
        '<td class="acts">' + (have[it.key] ? '<button class="btn sm ghost" data-fmine="' + U.esc(have[it.key]) + '" data-keep="add:' + U.esc(it.key) + '">In your list</button>' : '<button class="btn sm" data-fadd="' + U.esc(it.key) + '" data-keep="add:' + U.esc(it.key) + '" aria-label="Add ' + U.esc(it.name) + ' to your parts list">Add</button>') + "</td></tr>";
    }).join("");
    return (res.closest && !fam ? '<p class="note"><b>Nothing is called “' + U.esc(ui.q) + '” here.</b> These are the closest parts by name, spelling and family. Check the tariff code before you rely on one.</p>' : "") +
      (res.suggestion && !fam ? "<p>Did you mean <button class=\"link\" data-fex=\"" + U.esc(res.suggestion) + '">' + U.esc(res.suggestion) + "</button>?</p>" : "") +
      (res.families.length ? '<div class="picks"><span class="muted small">Whole families:</span> ' + res.families.map(function (f) {
        return '<button class="btn sm' + (ui.family === f.id ? " primary" : " ghost") + '" data-ffam="' + U.esc(f.id) + '" data-keep="fam:' + U.esc(f.id) + '" aria-pressed="' + (ui.family === f.id) + '">' + U.esc(f.name) + " <span>" + f.count + "</span></button>";
      }).join("") + (fam ? '<button class="link" data-ffam="">Back to the search results</button>' : "") + "</div>" : "") +
      (rows ? '<div class="tbl-wrap"><table class="tbl compact finder"><thead><tr><th>Part</th><th>US tariff code</th>' + plants.map(function (pl) { return "<th>Lowest tariff into " + U.esc(App.the(pl.name)) + "</th>"; }).join("") + "<th></th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
        (!ui.all && list.length > FIRST ? '<p><button class="btn sm" id="fd-all">Show all ' + list.length + "</button></p>" : "") +
        '<p class="muted small">The lowest rate among the countries that usually supply the part. Click a part for every country, its other names and what changes when it is bought inside an assembly.</p>'
        : '<p class="muted">Nothing close to “' + U.esc(ui.q) + '”. Try a broader word (for example “sensor” or “seal”) or the first digits of a tariff code.</p>');
  }

  EVTN.views.finder = {
    render: function (el, App) {
      var ui = App.ui.finder || (App.ui.finder = {});
      ui.q = ui.q || "";
      el.innerHTML = '<section class="card"><h2 class="sr-only">Find a part</h2><label class="big-search">' + U.icon("search", 20) +
        '<input type="search" id="fd-q" data-focus placeholder="Any name, abbreviation or tariff code" value="' + U.esc(ui.q) + '" aria-label="Find a part" autocomplete="off"></label><div id="fd-out" aria-live="polite"></div></section>';
      var q = U.$("#fd-q", el), out = U.$("#fd-out", el);
      function draw() {
        out.innerHTML = ui.q.trim() ? results(App, ui) : browse(App, ui);
        App.stackTables(out);
      }
      function again(key) {
        draw(); App.saveAddress();
        var f = key && U.$all("[data-keep]", out).filter(function (b) { return b.getAttribute("data-keep") === key; })[0];
        if (f) f.focus({ preventScroll: true });
      }
      q.oninput = U.debounce(function () { ui.q = q.value; ui.family = null; ui.all = false; again(); }, 200);
      out.onclick = function (e) {
        var b = e.target.closest("button"), v;
        if (!b) return;
        if ((v = b.getAttribute("data-fopen"))) EVTN.views.finder.open(App, v);
        else if ((v = b.getAttribute("data-fadd"))) EVTN.views.finder.add(App, v);
        else if ((v = b.getAttribute("data-fmine"))) App.openPart(v);
        else if (b.id === "fd-all") { ui.all = true; again(); var next = U.$all("[data-fopen]", out)[FIRST]; if (next) next.focus({ preventScroll: true }); }
        else if ((v = b.getAttribute("data-fex"))) { ui.q = q.value = v; ui.family = null; ui.all = false; again(); q.focus({ preventScroll: true }); }
        else if (b.hasAttribute("data-ffam")) { ui.family = b.getAttribute("data-ffam") || null; ui.all = false; again(b.getAttribute("data-keep")); }
        else if ((v = b.getAttribute("data-fsys"))) { ui.sys = ui.sys === v ? "" : v; again(b.getAttribute("data-keep")); }
      };
      draw();
    },

    /* Put a part on the user's list, with its first usual supplier country. */
    add: function (App, key) {
      var it = App.finder.items.filter(function (x) { return x.key === key; })[0], id;
      if (!it) return;
      App.update(function (s) {
        var n = 0, line = App.finder.lineFor(it, s.program.assembly, s.program.vehicle, 0);
        while (s.bom.some(function (l) { return l.id === line.id; })) { n++; line = App.finder.lineFor(it, s.program.assembly, s.program.vehicle, n); }
        id = line.id;
        s.bom.push(line);
      });
      U.toast(it.name + " added to your parts list.", "", function () { App.update(function (s) { s.bom = s.bom.filter(function (l) { return l.id !== id; }); }); });
    },

    /* Drawer: other names, codes, every usual supplier country into each factory, the part inside its assembly, and an
       assembly bought whole or as its components. */
    open: function (App, key) {
      var eng = App.eng, fd = App.finder, it = fd.items.filter(function (x) { return x.key === key; })[0];
      if (!it) return;
      var plants = plantsOf(App), opts = App.state.program.options, codes = App.src.allCodes(it.hs), have = mine(App)[key], names = App.namesBlock(it);
      var origins = it.origins && it.origins.length ? it.origins : App.MIX.concat(["US", "SA"]);
      var originRows = origins.filter(function (o) { return eng.countries[o]; }).map(function (o) {
        return "<tr><td>" + U.esc(eng.countryName(o)) + "</td>" + plants.map(function (pl) {
          var r = fd.rates({ hs: it.hs, origins: [o] }, pl.code, o, opts)[0];
          return "<td class=num>" + (r ? U.rateChip(r.rate, r.domestic) + (r.pref ? ' <span class="muted tiny">' + U.esc(r.pref) + "</span>" : "") : "–") + "</td>";
        }).join("") + "</tr>";
      }).join("");
      var codeRows = plants.map(function (pl) {
        var c = App.src.importCode(it.hs, eng.territoryOf(pl.code));
        return "<tr><th>" + U.esc(c.scheme) + ' <span class="muted small">(' + U.esc(pl.name) + ")</span></th><td><b class=\"mono\">" + U.esc(c.code) + "</b>" + (c.note ? '<div class="muted small">' + U.esc(c.note) + "</div>" : "") + "</td></tr>";
      }).join("") + (codes.hs6 ? '<tr><th>HS 6-digit (international)</th><td class="mono">' + U.esc(codes.hs6) + "</td></tr>" : "");
      // Alone or inside an assembly that crosses the border as one unit
      var parents = it.kind === "component" ? fd.parentsOf(it.id) : [], o1 = (it.origins && it.origins[0]) || "CN";
      var inside = parents.length ? App.more("Bought alone or inside an assembly", "<p class=\"muted small\">Bought on its own, the part takes its own code. Built into an assembly that crosses the border as one unit, it takes the assembly's code and rate. Both from " + U.esc(App.the(eng.countryName(o1))) + " into " + U.esc(App.the(plants[0].name)) + ".</p>" +
        '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Assembly</th><th class=num>Part alone</th><th class=num>Inside it</th><th></th></tr></thead><tbody>' + parents.map(function (p) {
          var alone = fd.rates({ hs: it.hs, origins: [o1] }, plants[0].code, o1, opts)[0], unit = fd.rates({ hs: p.lib.hs_code, origins: [o1] }, plants[0].code, o1, opts)[0];
          return "<tr><td>" + U.esc(p.lib.name) + '<div class="muted tiny"><span class="mono">' + U.esc(p.lib.hs_code) + "</span>" + (p.share ? ", this part is about " + U.pct(p.share, 1) + " of its value" : "") + "</div></td><td class=num>" + (alone ? U.rateChip(alone.rate, alone.domestic) : "–") + "</td><td class=num>" + (unit ? U.rateChip(unit.rate, unit.domestic) : "–") + "</td>" +
            '<td><button class="btn sm ghost" data-fx="' + U.esc(p.lib.id) + '">Its parts</button></td></tr>';
        }).join("") + "</tbody></table></div>") : "";
      App.openDrawer('<h2 id="drawer-title">' + U.esc(it.name) + '</h2><p class="muted">' + (it.kind === "line" ? "Tariff line" : U.esc(place(App, it))) + "</p>" +
        '<div class="row-actions">' + (have ? '<button class="btn" id="fd-mine">Open it in your parts list</button>' : '<button class="btn primary" id="fd-add">' + U.icon("plus", 16) + " Add to your parts list</button>") + "</div>" +
        "<h3>Tariff by supplier country</h3><div class=\"tbl-wrap\"><table class=\"tbl compact\"><thead><tr><th>Bought from</th>" + plants.map(function (pl) { return "<th class=num>Into " + U.esc(App.the(pl.name)) + "</th>"; }).join("") + "</tr></thead><tbody>" + originRows + "</tbody></table></div>" +
        '<p class="muted small">' + (it.origins && it.origins.length ? "The countries that usually supply this part. " : "") + "Rates assume the supplier certifies origin where a trade agreement applies.</p>" +
        "<h3>Tariff codes</h3><div class=\"tbl-wrap\"><table class=\"tbl kv codes\"><tbody>" + codeRows + "</tbody></table></div>" +
        '<p class="small muted">' + U.esc(it.desc || "") + ' <button class="link" id="fd-code">Every country for this code</button></p>' + (it.note ? '<p class="note">' + U.esc(it.note) + "</p>" : "") +
        names + inside + '<div id="fd-explode"></div>', function (root) {
        function showExplode(libId) {
          var box = U.$("#fd-explode", root), lib = eng.libById[libId];
          var origin = (App.state.bom.filter(function (l) { return l.lib === libId; })[0] || {}).origin || (lib.origin[Object.keys(lib.origin)[0]]);
          origin = eng.resolveOrigin(origin, plants[0].code);
          var parts = plants.map(function (pl) { return fd.explode(libId, pl.code, origin, opts); }), ex = parts[0];
          if (!ex) { box.innerHTML = '<p class="muted small">No component split recorded for ' + U.esc(lib.name) + ".</p>"; return; }
          box.innerHTML = "<h3>" + U.esc(lib.name) + ": bought whole or as its parts</h3>" +
            '<p class="muted small">Everything from ' + U.esc(App.the(eng.countryName(origin))) + ". Bought as parts, the factory does the assembly (" + U.pct(ex.assemblyShare, 0) + " of the value in this split), which carries no import duty. The shares are a typical teardown, not a quote.</p>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th></th>' + plants.map(function (pl) { return "<th class=num>Into " + U.esc(App.the(pl.name)) + "</th>"; }).join("") + "</tr></thead><tbody>" +
              '<tr><th>Bought whole <span class="mono muted">' + U.esc(lib.hs_code) + "</span></th>" + parts.map(function (p) { return "<td class=num>" + U.rateChip(p.unitRate) + "</td>"; }).join("") + "</tr>" +
              "<tr><th>Bought as parts, % of the whole value</th>" + parts.map(function (p) { return "<td class=num>" + U.rateChip(p.componentsRate) + '<div class="muted tiny">parts average ' + U.pct(p.componentsAvg) + "</div></td>"; }).join("") + "</tr>" +
            "</tbody></table></div>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Part</th><th>Code</th><th class=num>Share</th>' + plants.map(function (pl) { return "<th class=num>" + U.esc(pl.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
              ex.parts.map(function (c) {
                return "<tr><td>" + U.esc(c.name) + '</td><td class="mono small">' + U.esc(c.hs) + "</td><td class=num>" + U.pct(c.share, 1) + "</td>" +
                  parts.map(function (p) { var x = p.parts.filter(function (y) { return y.id === c.id; })[0]; return "<td class=num>" + (x ? U.pct(x.rate) : "–") + "</td>"; }).join("") + "</tr>";
              }).join("") + "</tbody></table></div>" +
            '<p class="note small">Parts shipped together as a kit for the unit are classified as the unit (General Rule 2(a)), so these rates apply only when they are bought separately and really assembled in the factory. Rules of origin for the finished vehicle also change.</p>';
        }
        if (it.kind === "library") showExplode(it.id);
        U.$all("[data-fx]", root).forEach(function (b) { b.onclick = function () { showExplode(b.getAttribute("data-fx")); U.$("#fd-explode", root).scrollIntoView({ block: "start" }); }; });
        U.$("#fd-code", root).onclick = function () { App.closeDrawer(); App.ui.ex = Object.assign(App.ui.ex || {}, { hs: it.hs, q: "" }); App.go("explorer"); };
        var add = U.$("#fd-add", root), open = U.$("#fd-mine", root);
        if (add) add.onclick = function () { App.closeDrawer(); EVTN.views.finder.add(App, key); };
        if (open) open.onclick = function () { App.openPart(have); };
      });
    }
  };
})();
