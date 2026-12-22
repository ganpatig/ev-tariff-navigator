/* Parts & sourcing: per EV system and subsystem, each part's tariff code, today's tariff and the
   lowest-tariff countries to source it from. Rates only (% of customs value); no money amounts. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  var SYSTEMS = ["battery", "powertrain", "charging", "thermal", "body", "adas", "upstream", "other"];

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  function originOptions(eng, sel) {
    var h = opt("LOCAL", "Local (" + eng.countryName(EVTN.app.state.program.assembly) + ")", sel);
    Object.keys(eng.regionNames).forEach(function (rg) {
      var cs = eng.originCountries().filter(function (c) { return c.region === rg; });
      if (cs.length) h += '<optgroup label="' + U.esc(eng.regionNames[rg]) + '">' + cs.map(function (c) { return opt(c.code, c.name, sel); }).join("") + "</optgroup>";
    });
    return h;
  }

  function pts(x) { return (x > 0 ? "−" : "") + U.pct(Math.abs(x)).replace("%", "") + " pts"; }
  function optChip(o) {
    return '<span class="oc' + (o.known ? "" : " unk") + '"' + (o.known ? "" : ' title="Not a usual source for this part in the parts library: check that suppliers there make it"') + ">" +
      U.rateChip(o.rate, o.domestic) + " " + U.esc(o.name) + (o.pref ? ' <span class="muted tiny">' + U.esc(o.pref) + "</span>" : "") + (o.known ? "" : ' <span class="muted tiny">check capability</span>') + "</span>";
  }

  // Plant 2's rate for a part, with its supplier country when it differs from plant 1's and its tariff code there.
  function plant2Cell(lv2, lv) {
    if (!lv2) return "<td>–</td>";
    var d = lv2.rate - lv.rate;
    return '<td class="p2"><button class="chip-btn" data-open="' + U.esc(lv.id) + '" aria-label="Open ' + U.esc(lv.name) + '">' + U.rateChip(lv2.rate, lv2.domestic) + "</button>" +
      '<div class="muted tiny">' + (lv2.origin !== lv.origin ? "from " + U.esc(lv2.originName) + " · " : "") + '<span class="mono">' + U.esc(lv2.code.code) + "</span></div>" +
      (Math.abs(d) >= 0.05 ? '<div class="muted tiny">' + (d > 0 ? "+" : "−") + Math.abs(Math.round(d * 10) / 10) + " pts</div>" : "") + "</td>";
  }

  EVTN.views.bom = {
    render: function (el, App) {
      var eng = App.eng, st = App.state, A = App.analysis, N = App.network, two = !!(N && N.two);
      var CS = two ? 8 : 7, lv2Of = {};
      if (two) N.plants[1].analysis.lines.forEach(function (x) { lv2Of[x.id] = x; });
      var ui = App.ui.bom || (App.ui.bom = { system: "all", q: "", onlyGain: false });
      var libOpts = SYSTEMS.filter(function (s) { return s !== "other"; }).map(function (s) {
        return '<optgroup label="' + U.esc(eng.SYSTEM_LABELS[s]) + '">' + eng.library.filter(function (p) { return p.system === s; }).map(function (p) { return opt(p.id, p.name + " · " + p.hs_code, ""); }).join("") + "</optgroup>";
      }).join("");
      var byId = {};
      st.bom.forEach(function (l) { byId[l.id] = l; });
      var originOpts = {};
      function oo(sel) { return originOpts[sel] || (originOpts[sel] = originOptions(eng, sel)); }
      var q = ui.q.toLowerCase();

      var rows = "";
      A.systems.forEach(function (S) {
        if (ui.system !== "all" && ui.system !== S.id) return;
        var subsHtml = "", shown = 0;
        S.subsystems.forEach(function (sub) {
          var list = sub.lines.filter(function (lv) {
            if (ui.onlyGain && !(lv.gain > 0)) return false;
            if (q && (lv.name + " " + lv.hs + " " + lv.code.code + " " + lv.originName + " " + sub.name).toLowerCase().indexOf(q) < 0) return false;
            return true;
          });
          if (!list.length) return;
          shown += list.length;
          subsHtml += '<tr class="sub"><th colspan="' + CS + '"><span class="sub-n">' + U.esc(sub.name) + '</span> <span class="muted small">· ' + U.pct(sub.rate) +
            (sub.bestRate < sub.rate - 0.05 ? " today → " + U.pct(sub.bestRate) + " at lowest-tariff supplier countries" : "") + "</span></th></tr>";
          list.forEach(function (lv) {
            var l = byId[lv.id] || {};
            var alts = lv.options.filter(function (o) { return !o.current && !o.domestic && o.known; }).slice(0, 3);
            if (lv.otherOption) alts = alts.slice(0, 2).concat([lv.otherOption]);
            var risk = (l.tags || []).indexOf("adcvd_risk") >= 0;
            var scopeFlag = l.lib === "BAT-ENCL" ? "adcvd_alext" : l.lib === "CH-HVC" ? "adcvd_alwire" : risk ? "adcvd_alext" : null;
            subsHtml += '<tr data-id="' + U.esc(lv.id) + '">' +
              '<td class="pn"><button class="linkish" data-open="' + U.esc(lv.id) + '">' + U.esc(lv.name) + '</button><div class="muted small">' + U.esc(lv.desc || (eng.catalog[lv.hs] ? "" : "not in catalog")) + "</div></td>" +
              '<td class="code"><span class="mono">' + U.esc(lv.code.code) + '</span><div class="muted tiny" title="' + U.esc(lv.code.note || "") + '">' + U.esc(lv.code.scheme) + (lv.code.exact ? "" : " · confirm national digits") + "</div>" +
                [["code from name", "code taken from the part name: confirm"], ["near code", "nearest tariff line: confirm"], ["usual country", "usual source country: confirm"]].map(function (t) {
                  return (l.tags || []).indexOf(t[0]) >= 0 ? '<div class="tiny warn-t" title="' + U.esc(l.notes || "") + '">' + t[1] + "</div>" : ""; }).join("") + "</td>" +
              '<td><select data-f="origin" aria-label="Country of origin for ' + U.esc(lv.name) + '">' + oo(l.origin || lv.origin) + "</select>" +
                '<label class="check tiny"><input type="checkbox" data-f="claimPref"' + (l.claimPref !== false ? " checked" : "") + ' title="Supplier certifies origin; claim the trade-agreement rate"><span>claim FTA</span></label>' +
                (scopeFlag ? '<label class="check tiny adcvd-flag" title="Treat as within the AD/CVD order scope"><input type="checkbox" data-flag="' + scopeFlag + '"' + (l.flags && l.flags[scopeFlag] ? " checked" : "") + "><span>AD/CVD scope</span></label>" : "") + "</td>" +
              '<td><button class="chip-btn" data-open="' + U.esc(lv.id) + '" aria-label="Open the tariff breakdown for ' + U.esc(lv.name) + '">' + U.rateChip(lv.rate, lv.domestic) + "</button>" +
                (lv.pref ? '<div class="muted tiny">' + U.esc(lv.pref) + "</div>" : lv.layers.length ? '<div class="muted tiny">' + U.esc(lv.layers.filter(function (L) { return L.add > 0; }).map(App.layerShort).join(" + ")) + "</div>" : "") + "</td>" +
              (two ? plant2Cell(lv2Of[lv.id], lv) : "") +
              '<td class="alts">' + (lv.domestic ? '<span class="muted small">Sourced locally: no import duty</span>' : alts.length ? alts.map(optChip).join("") : '<span class="muted small">No other origin in the supply base</span>') + "</td>" +
              '<td class="num gain">' + (lv.gain > 0 ? '<b>' + pts(lv.gain) + '</b><div class="muted tiny">from ' + U.esc(lv.best.name) + "</div>" : '<span class="muted small">lowest</span>') + "</td>" +
              '<td class="acts">' + (lv.gain > 0 ? '<button class="btn sm" data-best="' + U.esc(lv.id) + '" data-o="' + U.esc(lv.best.origin) + '" title="Source from ' + U.esc(lv.best.name) + '">Use ' + U.esc(lv.best.origin) + "</button> " : "") +
                '<button class="icon-btn" data-del="' + U.esc(lv.id) + '" aria-label="Remove ' + U.esc(lv.name) + '">' + U.icon("trash", 16) + "</button></td></tr>";
          });
        });
        if (!shown) return;
        rows += '<tr class="grp"><th colspan="' + CS + '">' + U.esc(S.name) + ' <span class="grp-r">' + U.rateChip(S.rate || 0) +
          (S.bestRate < S.rate - 0.05 ? ' <span class="muted small">→ ' + U.pct(S.bestRate) + " at lowest-tariff supplier countries</span>" : "") + '</span> <span class="muted small">· ' + S.count + (S.count === 1 ? " part" : " parts") + "</span></th></tr>" + subsHtml;
      });

      el.innerHTML =
        '<section class="card">' +
          '<div class="card-head"><div><h2>Every part: tariff today and the lowest-tariff countries</h2><p class="muted">For every part: the tariff code used in <b>' + U.esc(App.the(A.assemblyName)) + "</b>, today's tariff from its origin, and the countries that would carry the lowest tariff. " +
            (two ? "The " + U.esc(N.plants[1].name) + " column shows the same part into the comparison factory (its supplier country there, if different, and its code). " : "") +
            "Rates are % of the customs value and include every duty layer that applies. Click a part for its full breakdown and every country.</p>" +
            "</div></div>" +
          '<div class="own-list"><div>' + (App.state.program.own_bom ? "<b>Your own parts list is loaded.</b> It stays in this browser." + (ui.report ? " " + U.esc(ui.report) : "") :
              "<b>Use your own parts list.</b> This one is a typical EV. Download the template, fill in part names, countries and any tariff codes you know, and import it. It stays in this browser.") + '</div><div class="own-btns">' +
            '<button class="btn sm ghost" id="b-tpl">' + U.icon("download", 15) + " Template</button>" +
            '<label class="btn sm file" id="b-import" tabindex="0">' + U.icon("upload", 15) + ' Import CSV<input type="file" id="b-file" accept=".csv,text/csv" hidden></label>' +
            '<button class="btn sm ghost" id="b-export">' + U.icon("download", 15) + " Export CSV</button></div></div>" +
          '<div class="toolbar">' +
            '<label class="fld inline"><span>Start from</span><select id="b-preset"><option value="">Preset…</option>' + opt("full", "Full BEV (all systems)", "") + opt("phase1", "Phase 1: Battery + E-Powertrain", "") + opt("battery", "Battery & BMS only", "") + opt("cellplant", "Cell plant (upstream materials)", "") + opt("granular", "Most granular: split into components (bolts, chips…)", "") + "</select></label>" +
            '<label class="fld inline"><span>Find a part</span><input type="search" id="b-find" placeholder="name or code, e.g. choke" aria-label="Find a part to add"></label>' +
            '<label class="fld inline"><span>Add a part</span><select id="b-add"><option value="">Choose from the EV system library…</option>' + libOpts + "</select></label>" +
          "</div>" +
          '<div class="filters"><div class="seg" role="group" aria-label="Filter by system"><button data-sys="all" class="' + (ui.system === "all" ? "on" : "") + '">All</button>' +
            A.systems.map(function (s) { return '<button data-sys="' + s.id + '" class="' + (ui.system === s.id ? "on" : "") + '">' + U.esc(s.name.split(" ")[0].replace(",", "")) + "</button>"; }).join("") + "</div>" +
            '<input type="search" id="b-q" placeholder="Search part, code or country" value="' + U.esc(ui.q) + '" aria-label="Search parts">' +
            '<label class="check"><input type="checkbox" id="b-only"' + (ui.onlyGain ? " checked" : "") + "><span>Only parts with a lower-tariff country</span></label></div>" +
          '<div class="tbl-wrap bom-wrap"><table class="tbl bom src"><thead><tr><th>Part</th><th>Tariff code</th><th>Origin today</th><th>Tariff today' + (two ? ' <span class="muted small">(' + U.esc(A.assemblyName) + ")</span>" : "") + "</th>" + (two ? "<th>Into " + U.esc(N.plants[1].name) + "</th>" : "") + "<th>Lowest-tariff alternatives</th><th class=num>Saving</th><th></th></tr></thead><tbody>" +
            (rows || '<tr><td colspan="' + CS + '" class="muted">No parts match. Add parts from the library or load a preset.</td></tr>') +
          "</tbody></table></div>" +
          '<p class="muted small">"Claim FTA" assumes the supplier certifies origin under the trade agreement. Alternatives are countries that already make the part (the parts library\'s regional sources); a cheaper country that does not is marked "check capability" and is never the recommendation. The part drawer lists every country. Averages are weighted by typical part value. ' +
            "A tariff code marked \"confirm national digits\" is the international 6-digit subheading: the importing country adds its own digits.</p>" +
        "</section>" +
        '<section class="card"><h2>Tariff by EV system and duty layer</h2><p class="muted">Average tariff on each system\'s parts at the plant, split by the layer that causes it (weighted by part value).</p><div id="b-sys" class="chart-box"></div></section>';

      // Layer split per system, in percentage points of the system's value.
      var sysRows = A.systems.map(function (S) {
        var w = 0, cat = {};
        S.lines.forEach(function (lv) {
          var wt = lv.weight > 0 ? lv.weight : 1;
          w += wt;
          cat.MFN = (cat.MFN || 0) + (lv.base && !lv.domestic ? lv.base.rate : 0) * wt;
          lv.layers.forEach(function (L) { cat[L.category] = (cat[L.category] || 0) + L.add * wt; });
        });
        Object.keys(cat).forEach(function (k) { cat[k] = w > 0 ? cat[k] / w : 0; });
        return { label: S.name, values: App.segValues(cat), total: S.rate || 0 };
      });
      C.stackedBars(U.$("#b-sys", el), sysRows, App.SEGS, { fmt: function (v) { return U.pct(v); }, aria: "Average tariff by EV system and duty layer", labelW: 210 });

      // events
      U.$("#b-preset", el).onchange = function (e) {
        var v = e.target.value;
        if (!v) return;
        e.target.value = "";
        App.confirm("Replace the parts list?", "The current parts are replaced by this preset. Export the list first if you want to keep it.", "Replace parts", function () {
          App.update(function (s) { delete s.program.own_bom; s.bom = v === "granular" ? App.finder.granular(s) : eng.presetBOM(v, s.program.assembly, s.program.vehicle); });
          U.toast("Preset loaded");
        });
      };
      U.$("#b-find", el).onkeydown = function (e) {
        if (e.key !== "Enter" || !e.target.value.trim()) return;
        App.ui.finder = Object.assign(App.ui.finder || { kinds: "all" }, { q: e.target.value.trim() });
        location.hash = "finder"; App.ui.route = "finder"; App.render();
      };
      U.$("#b-add", el).onchange = function (e) {
        var lib = eng.libById[e.target.value];
        if (!lib) return;
        App.update(function (s) {
          var n = 0;
          while (s.bom.some(function (l) { return l.id === lib.id + (n ? "-" + n : ""); })) n++;
          s.bom.push(eng.lineFromLibrary(lib, s.program.assembly, s.program.vehicle, n));
        });
        U.toast("Added " + lib.name);
      };
      U.$("#b-export", el).onclick = App.exportBOM;
      U.$("#b-tpl", el).onclick = function () {
        U.download("parts-template.csv", "Part name,Tariff code (if you know it),Supplier country,Quantity,Value per piece (optional: only weights the averages)\nTraction inverter,8504.40.9578,Germany,1,\nHex bolt M8,,China,120,\nBrake caliper,,Mexico,4,\n", "text/csv");
      };
      U.$("#b-file", el).onchange = function (e) {
        var f = e.target.files && e.target.files[0];
        if (!f) return;
        var rd = new FileReader(), ansi = false;
        rd.onload = function () {
          // Excel's plain "CSV" is not UTF-8: letters such as ü come out broken, so read it again in the Windows character set.
          if (!ansi && /\ufffd/.test(String(rd.result))) { ansi = true; rd.readAsText(f, "windows-1252"); return; }
          var rows = U.parseCSV(String(rd.result || ""));
          var got = App.finder.importRows(rows, App.state.program.assembly, App.state.program.vehicle);
          if (!got.lines.length) { U.toast(rows.length ? "No part in that file could be placed. Compare it with the template." : "No rows found in that file", "warn"); return; }
          var n = function (k, one, many) { return k + " " + (k === 1 ? one : many); }, say = [];
          if (got.fromName) say.push(n(got.fromName, "tariff code", "tariff codes") + " taken from the part name");
          if (got.nearCode) say.push(n(got.nearCode, "code", "codes") + " matched to the nearest line");
          if (got.usual) say.push(n(got.usual, "blank country", "blank countries") + " filled with the usual source");
          ui.report = n(got.lines.length, "part", "parts") + " imported." + (say.length ? " " + say.join("; ") + ": marked in the list, please confirm." : "") +
            (got.skipped.length ? " Left out: " + got.skipped.slice(0, 6).map(function (x) { return x.name + " (" + x.why + ")"; }).join("; ") + (got.skipped.length > 6 ? " and " + (got.skipped.length - 6) + " more" : "") + "." : "");
          ui.system = "all"; ui.q = ""; ui.onlyGain = false;
          App.update(function (s) { s.bom = got.lines; s.program.own_bom = true; });
          U.toast(n(got.lines.length, "part", "parts") + " imported" + (got.skipped.length ? ", " + got.skipped.length + " left out" : ""), got.skipped.length ? "warn" : undefined);
        };
        rd.readAsText(f);
      };
      U.$all("[data-sys]", el).forEach(function (b) { b.onclick = function () { ui.system = b.getAttribute("data-sys"); App.render(); }; });
      var qEl = U.$("#b-q", el);
      qEl.oninput = U.debounce(function () { ui.q = qEl.value; App.render(); var n = U.$("#b-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250);
      U.$("#b-only", el).onchange = function (e) { ui.onlyGain = e.target.checked; App.render(); };
      U.$all("[data-open]", el).forEach(function (b) { b.onclick = function () { App.openPart(b.getAttribute("data-open")); }; });
      U.$all("[data-del]", el).forEach(function (b) {
        b.onclick = function () { var id = b.getAttribute("data-del"); App.update(function (s) { s.bom = s.bom.filter(function (l) { return l.id !== id; }); }); };
      });
      U.$all("[data-best]", el).forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute("data-best"), o = b.getAttribute("data-o");
          App.update(function (s) { s.bom.forEach(function (l) { if (l.id === id) { l.origin = o; l.mode = eng.defaultMode(o, s.program.assembly, l.mode); } }); });
          U.toast("Now sourced from " + eng.countryName(o));
        };
      });
      U.$all("tbody tr[data-id]", el).forEach(function (tr) {
        var id = tr.getAttribute("data-id");
        U.$all("[data-f]", tr).forEach(function (inp) {
          inp.onchange = function () {
            var f = inp.getAttribute("data-f");
            App.update(function (s) {
              s.bom.forEach(function (l) {
                if (l.id !== id) return;
                if (f === "claimPref") l.claimPref = inp.checked;
                else if (f === "origin") { l.origin = inp.value; l.mode = App.eng.defaultMode(inp.value, s.program.assembly, l.mode); }
              });
            });
          };
        });
        U.$all("[data-flag]", tr).forEach(function (inp) {
          inp.onchange = function () {
            var k = inp.getAttribute("data-flag");
            App.update(function (s) { s.bom.forEach(function (l) { if (l.id === id) { l.flags = l.flags || {}; l.flags[k] = inp.checked; } }); });
          };
        });
      });
    }
  };
})();
