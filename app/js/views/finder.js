/* Part finder – look up any part by name, by something similar or by tariff code: its tariff code, its tariff into
   each plant from its usual supplier countries, how it is classified alone and inside its subassembly, and a
   subassembly bought whole vs. bought as its components. Rates only (% of customs value). */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;
  var EXAMPLES = ["bolt", "transistor", "choke", "connector", "capacitor", "magnet", "bearing", "seat foam", "radar", "8541.29"];
  var KIND = { component: "Component", library: "Subassembly", line: "Tariff line" };

  function plantsOf(App) {
    var N = App.network, P = App.state.program, out = [{ no: 1, code: P.assembly, name: App.eng.countryName(P.assembly) }];
    if (N && N.two) out.push({ no: 2, code: N.plants[1].country, name: N.plants[1].name });
    return out;
  }
  function bestOf(list) { return list.filter(function (r) { return !r.domestic; })[0] || list[0] || null; }
  function rateCell(list, plant) {
    if (!list.length) return '<span class="muted small">no usual supplier listed</span>';
    var b = bestOf(list), cn = list.filter(function (r) { return r.origin === "CN"; })[0];
    return U.rateChip(b.rate, b.domestic) + ' <span class="small">from ' + U.esc(b.name) + (b.pref ? " (" + U.esc(b.pref) + ")" : "") + "</span>" +
      (cn && cn !== b ? '<div class="muted tiny">China ' + U.pct(cn.rate) + "</div>" : "") + '<div class="muted tiny">into ' + U.esc(plant.name) + "</div>";
  }

  EVTN.views.finder = {
    render: function (el, App) {
      var eng = App.eng, fd = App.finder, ui = App.ui.finder || (App.ui.finder = { q: "", kinds: "all", open: null, family: null });
      var plants = plantsOf(App), opts = App.state.program.options;
      var kinds = ui.kinds === "all" ? null : [ui.kinds];
      var res = ui.q ? fd.search(ui.q, { limit: 40, kinds: kinds || undefined }) : [];
      var fam = ui.family ? fd.families.filter(function (f) { return f.id === ui.family; })[0] : null;
      var list = fam ? fd.family(fam.id).filter(function (it) { return !kinds || kinds.indexOf(it.kind) >= 0; })
        .map(function (it) { return { item: it, score: 0, why: "family: " + fam.name }; }) : res;
      var rows = list.map(function (m) {
        var it = m.item, code = App.src.importCode(it.hs, eng.territoryOf(plants[0].code));
        var cells = plants.map(function (pl) {
          var list = it.kind === "line" ? fd.rates({ hs: it.hs, origins: ["CN", "MX", "DE", "JP", "KR", "IN"] }, pl.code, null, opts) : fd.rates(it, pl.code, null, opts);
          return "<td>" + rateCell(list, pl) + "</td>";
        }).join("");
        return '<tr><td><button class="linkish" data-fopen="' + U.esc(it.key) + '">' + U.esc(it.name) + '</button><div class="muted tiny"><span class="tag">' + KIND[it.kind] + "</span> " +
          (it.kind === "line" ? "" : U.esc((eng.SYSTEM_LABELS[it.system] || it.system) + " · " + it.subsystem) + " · ") + U.esc(/^(also called|family)/.test(m.why) ? m.why : "matched on " + m.why) + "</div></td>" +
          '<td><span class="mono">' + U.esc(it.hs) + '</span><div class="muted tiny">' + U.esc(U.cut(it.desc, 110)) + "</div></td>" + cells +
          '<td class="acts"><button class="btn sm" data-fadd="' + U.esc(it.key) + '">Add</button></td></tr>';
      }).join("");
      el.innerHTML =
        '<section class="card' + (ui.q ? " has-q" : "") + '"><div class="card-head"><div><h2>Part finder</h2><p class="muted intro">Look up any part, down to bolts, transistors, chokes and connectors: type its name, another name for it, an abbreviation or a tariff code. A misspelled or unknown name still brings up the closest parts. ' +
          eng.components.length + " components, " + eng.library.length + " subassemblies and " + Object.keys(eng.catalog).filter(function (k) { return eng.catalog[k].code === k; }).length + " tariff lines are searchable.</p></div></div>" +
          '<div class="finder-bar"><input type="search" id="fd-q" placeholder="e.g. choke, M8 bolt, SiC MOSFET, seat foam, 8536.69" value="' + U.esc(ui.q) + '" aria-label="Find a part">' +
            '<select id="fd-kind" aria-label="What to search">' + [["all", "Everything"], ["component", "Components"], ["library", "Subassemblies"], ["line", "Tariff lines"]].map(function (k) { return '<option value="' + k[0] + '"' + (ui.kinds === k[0] ? " selected" : "") + ">" + k[1] + "</option>"; }).join("") + "</select></div>" +
          (ui.q ? "" : '<div class="chips-row">' + EXAMPLES.map(function (x) { return '<button class="chip-btn ex" data-fex="' + U.esc(x) + '">' + U.esc(x) + "</button>"; }).join("") + "</div>") +
          (ui.q && (res.suggestion || res.families.length || res.closest) ? '<div class="finder-hints">' +
            (res.closest && !fam ? '<p class="note small" id="fd-closest"><b>No exact match for "' + U.esc(ui.q) + '".</b> These are the closest parts by name, spelling and part family. Check the tariff code before you rely on one.</p>' : "") +
            (res.suggestion ? '<p class="small">Did you mean <button class="linkish" id="fd-dym" data-fex="' + U.esc(res.suggestion) + '">' + U.esc(res.suggestion) + "</button>?</p>" : "") +
            (res.families.length ? '<div class="chips-row fam-row"><span class="muted small">Part families:</span> ' + res.families.map(function (f) {
              return '<button class="chip-btn fam' + (ui.family === f.id ? " on" : "") + '" data-ffam="' + U.esc(f.id) + '" aria-pressed="' + (ui.family === f.id) + '">' + U.esc(f.name) + ' <span class="muted tiny">' + f.count + "</span></button>";
            }).join("") + (fam ? '<button class="chip-btn" data-ffam="">Back to search results</button>' : "") + "</div>" : "") +
          "</div>" : "") +
          (fam ? '<p class="small"><b>' + U.esc(fam.name) + "</b>: every part in this family (" + list.length + ").</p>" : "") +
          (ui.q ? (rows ? '<div class="tbl-wrap"><table class="tbl compact finder"><thead><tr><th>Part</th><th>US HTS code</th>' + plants.map(function (pl) { return "<th>Lowest tariff into " + U.esc(pl.name) + "</th>"; }).join("") + "<th></th></tr></thead><tbody>" + rows + "</tbody></table></div>" +
              '<p class="muted small">Each rate is the lowest from the part\'s usual supplier countries (China shown too where it differs). Click a part for every country, how it is classified alone and inside its subassembly, and the subassembly bought as components.</p>'
            : '<p class="muted">Nothing close to "' + U.esc(ui.q) + '". Try another name, a broader word (for example "sensor" or "seal"), or the first digits of a tariff code.</p>') : "") +
        "</section>";

      var q = U.$("#fd-q", el);
      q.oninput = U.debounce(function () { ui.q = q.value; ui.family = null; App.render(); var n = U.$("#fd-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250);
      U.$("#fd-kind", el).onchange = function (e) { ui.kinds = e.target.value; App.render(); };
      U.$all("[data-fex]", el).forEach(function (b) { b.onclick = function () { ui.q = b.getAttribute("data-fex"); ui.family = null; App.render(); }; });
      U.$all("[data-ffam]", el).forEach(function (b) { b.onclick = function () { ui.family = b.getAttribute("data-ffam") || null; App.render(); }; });
      U.$all("[data-fopen]", el).forEach(function (b) { b.onclick = function () { EVTN.views.finder.open(App, b.getAttribute("data-fopen")); }; });
      U.$all("[data-fadd]", el).forEach(function (b) { b.onclick = function () { EVTN.views.finder.add(App, b.getAttribute("data-fadd")); }; });
    },

    add: function (App, key) {
      var it = App.finder.items.filter(function (x) { return x.key === key; })[0];
      if (!it) return;
      App.update(function (s) {
        var n = 0, line = App.finder.lineFor(it, s.program.assembly, s.program.vehicle, 0);
        while (s.bom.some(function (l) { return l.id === line.id; })) { n++; line = App.finder.lineFor(it, s.program.assembly, s.program.vehicle, n); }
        s.bom.push(line);
      });
      U.toast(it.name + " added to the parts list (Parts & sourcing)");
    },

    /* Drawer: codes, every usual supplier country into each plant, the part inside its subassembly, explode view. */
    open: function (App, key) {
      var eng = App.eng, fd = App.finder, it = fd.items.filter(function (x) { return x.key === key; })[0];
      if (!it) return;
      var plants = plantsOf(App), opts = App.state.program.options, codes = App.src.allCodes(it.hs);
      var origins = it.origins && it.origins.length ? it.origins : ["CN", "MX", "DE", "JP", "KR", "IN", "US", "SA"];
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
      // Inside a subassembly
      var inside = "";
      if (it.kind === "component") {
        var parents = fd.parentsOf(it.id);
        if (parents.length) {
          inside = "<h3>Alone and inside its subassembly</h3><p class=\"muted small\">Bought on its own, the part takes its own code. Built into a subassembly that crosses the border as a unit, it takes the subassembly's code and rate instead. Same supplier country for both, into " + U.esc(plants[0].name) + ".</p>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Goes into</th><th>Share of it</th><th>Unit\'s code</th><th class=num>Part alone</th><th class=num>Inside the unit</th><th></th></tr></thead><tbody>' +
            parents.map(function (p) {
              var o = it.origins[0] || "CN";
              var alone = fd.rates({ hs: it.hs, origins: [o] }, plants[0].code, o, opts)[0], unit = fd.rates({ hs: p.lib.hs_code, origins: [o] }, plants[0].code, o, opts)[0];
              return "<tr><td>" + U.esc(p.lib.name) + '<div class="muted tiny">from ' + U.esc(eng.countryName(o)) + "</div></td><td class=num>" + (p.share ? U.pct(p.share, 1) : "–") + '</td><td class="mono small">' + U.esc(p.lib.hs_code) +
                "</td><td class=num>" + (alone ? U.rateChip(alone.rate, alone.domestic) : "–") + "</td><td class=num>" + (unit ? U.rateChip(unit.rate, unit.domestic) : "–") + "</td>" +
                '<td><button class="btn sm ghost" data-fx="' + U.esc(p.lib.id) + '">Whole unit</button></td></tr>';
            }).join("") + "</tbody></table></div>";
        }
      }
      var explodeLib = it.kind === "library" ? it.id : null;
      var html = '<h2 id="drawer-title">' + U.esc(it.name) + '</h2><p class="muted">' + U.esc(KIND[it.kind]) + (it.kind !== "line" ? " · " + U.esc((eng.SYSTEM_LABELS[it.system] || it.system) + " · " + it.subsystem) : "") + "</p>" +
        (it.aka && it.aka.length ? '<p class="small">Also called: ' + U.esc(it.aka.join(", ")) + "</p>" : "") +
        "<h3>Tariff codes</h3><div class=\"tbl-wrap\"><table class=\"tbl kv codes\"><tbody>" + codeRows + "</tbody></table></div>" +
        '<p class="small muted">' + U.esc(it.desc || "") + "</p>" + (it.note ? '<p class="note">' + U.esc(it.note) + "</p>" : "") +
        "<h3>Tariff by supplier country</h3><div class=\"tbl-wrap\"><table class=\"tbl compact\"><thead><tr><th>Bought from</th>" + plants.map(function (pl) { return "<th class=num>Into " + U.esc(pl.name) + "</th>"; }).join("") + "</tr></thead><tbody>" + originRows + "</tbody></table></div>" +
        (it.origins && it.origins.length ? '<p class="muted small">Usual supplier countries for this part (curated). Rates assume the supplier certifies origin where an agreement applies.</p>' : "") +
        inside + '<div id="fd-explode"></div>' +
        '<div class="row-actions"><button class="btn primary" id="fd-add">Add to my parts list</button></div>';
      App.openDrawer(html, function (root) {
        function showExplode(libId) {
          var box = U.$("#fd-explode", root), lib = eng.libById[libId];
          var origin = (App.state.bom.filter(function (l) { return l.lib === libId; })[0] || {}).origin || (lib.origin[Object.keys(lib.origin)[0]]);
          origin = eng.resolveOrigin(origin, plants[0].code);
          var parts = plants.map(function (pl) { return fd.explode(libId, pl.code, origin, opts); });
          if (!parts[0]) { box.innerHTML = '<p class="muted small">No component split recorded for ' + U.esc(lib.name) + ".</p>"; return; }
          var ex = parts[0];
          box.innerHTML = "<h3>" + U.esc(lib.name) + ": bought whole or as its components</h3>" +
            '<p class="muted small">All parts from ' + U.esc(eng.countryName(origin)) + ". Bought as components, the plant does the assembly (" + U.pct(ex.assemblyShare, 0) + " of the unit's value in this split), which carries no import duty. Shares are a typical teardown, not a quote.</p>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th></th>' + plants.map(function (pl) { return "<th class=num>Into " + U.esc(pl.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
              "<tr><th>Bought whole (" + U.esc(lib.hs_code) + ")</th>" + parts.map(function (p) { return "<td class=num>" + U.rateChip(p.unitRate) + "</td>"; }).join("") + "</tr>" +
              "<tr><th>Bought as components, % of the unit's value</th>" + parts.map(function (p) { return "<td class=num>" + U.rateChip(p.componentsRate) + '<div class="muted tiny">components average ' + U.pct(p.componentsAvg) + "</div></td>"; }).join("") + "</tr>" +
            "</tbody></table></div>" +
            '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Component</th><th>Code</th><th class=num>Share</th>' + plants.map(function (pl) { return "<th class=num>" + U.esc(pl.name) + "</th>"; }).join("") + "</tr></thead><tbody>" +
              ex.parts.map(function (c, i) {
                return "<tr><td>" + U.esc(c.name) + '</td><td class="mono small">' + U.esc(c.hs) + "</td><td class=num>" + U.pct(c.share, 1) + "</td>" +
                  parts.map(function (p) { var x = p.parts.filter(function (y) { return y.id === c.id; })[0]; return "<td class=num>" + (x ? U.pct(x.rate) : "–") + "</td>"; }).join("") + "</tr>";
              }).join("") + "</tbody></table></div>" +
            '<p class="note small">Components shipped together as a kit for the unit are classified as the unit (General Rule 2(a)), so the component rates apply only when they are bought separately and really assembled in the plant. Rules of origin for the finished vehicle also change.</p>';
        }
        if (explodeLib) showExplode(explodeLib);
        U.$all("[data-fx]", root).forEach(function (b) { b.onclick = function () { showExplode(b.getAttribute("data-fx")); }; });
        U.$("#fd-add", root).onclick = function () { EVTN.views.finder.add(App, key); App.closeDrawer(); };
      });
    }
  };
})();
