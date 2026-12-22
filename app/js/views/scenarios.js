/* What-if scenarios side by side, in tariff percentages: the plant, where whole systems come from, tariff shocks. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  var SYS = ["battery", "powertrain", "charging", "thermal", "body", "adas"];

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  var TEMPLATES = [
    { name: "Battery from North America (USMCA)", sc: { systemOrigin: { battery: "US" } } },
    { name: "China-free supply base (CN → KR)", sc: { originSwap: { CN: "KR" } } },
    { name: "China-free supply base (CN → MX)", sc: { originSwap: { CN: "MX" } } },
    { name: "Assemble in Mexico (keep suppliers)", sc: { assembly: "MX" } },
    { name: "Assemble in Canada (keep suppliers)", sc: { assembly: "CA" } },
    { name: "Assemble in Hungary (EU supply base)", sc: { assembly: "HU", remap: true } },
    { name: "Assemble in Korea (Korean supply base)", sc: { assembly: "KR", remap: true } },
    { name: "Assemble in Japan (Japanese supply base)", sc: { assembly: "JP", remap: true } },
    { name: "Assemble in Thailand (regional supply base)", sc: { assembly: "TH", remap: true } },
    { name: "Assemble in Saudi Arabia (regional supply base)", sc: { assembly: "SA", remap: true } },
    { name: "Stress: +25% on all China-origin parts", sc: { shocks: [{ id: "cn25", label: "+25% on China-origin parts", dest: "*", origins: ["CN"], scope: "part", rate: 25 }] } },
    { name: "Stress: Section 232 list expands to all imported parts", sc: { shocks: [{ id: "232x", label: "232 expansion: +25% all imported parts into the US", dest: "US", origins: ["*"], scope: "part", rate: 25 }] } },
    { name: "Upside: forced-labor 301 struck down", sc: { disabled: ["US-FL301"] } }
  ];

  function expand(state, sc) {
    // originSwap is a UI convenience: turn it into per-line origins against the current parts list.
    if (!sc.originSwap) return sc;
    var out = JSON.parse(JSON.stringify(sc));
    out.lineOrigin = out.lineOrigin || {};
    state.bom.forEach(function (l) {
      var o = EVTN.app.eng.resolveOrigin(l.origin, state.program.assembly);
      if (sc.originSwap[o]) out.lineOrigin[l.id] = sc.originSwap[o];
    });
    delete out.originSwap;
    return out;
  }

  // Value-weighted tariff rate of a program result, overall or for one system, and its split by duty layer.
  function weight(x) { var f = x.imp.perVehicle.fob || 0; return f > 0 ? f : 0; }
  function rateOf(r, sys) {
    var w = 0, s = 0, n = 0, plain = 0;
    r.lines.forEach(function (x) { if (sys && x.line.system !== sys) return; n++; plain += x.imp.totalRate; w += weight(x); s += x.imp.totalRate * weight(x); });
    return !n ? null : w > 0 ? s / w : plain / n;
  }
  function layerSplit(r) {
    var w = 0, cat = {};
    r.lines.forEach(function (x) {
      var wt = weight(x) || 1;
      w += wt;
      if (!x.imp.domestic && x.imp.base) cat.MFN = (cat.MFN || 0) + (x.imp.base.rate || 0) * wt;
      (x.imp.layers || []).forEach(function (L) { cat[L.category] = (cat[L.category] || 0) + (L.additional || 0) * wt; });
    });
    Object.keys(cat).forEach(function (k) { cat[k] = w > 0 ? cat[k] / w : 0; });
    return cat;
  }

  EVTN.views.scenarios = {
    render: function (el, App) {
      var eng = App.eng, st = App.state, base = App.result;
      var draft = App.ui.draft || (App.ui.draft = { name: "", assembly: "", remap: false, systemOrigin: {}, shocks: [], disabled: [] });
      var results = st.scenarios.map(function (sc) {
        return { sc: sc, r: App.cached("sc-" + sc.id, function () { return eng.runProgram(st, expand(st, sc)); }) };
      });
      var cols = [{ sc: { id: "base", name: "Base program" }, r: base }].concat(results);
      var countryOpts = eng.originCountries().map(function (c) { return opt(c.code, c.name, ""); }).join("");
      // Only factory countries whose part tariffs are in the data, and not the one the plan already uses.
      var build = eng.assemblyCountries().map(function (c) { return c.code; });
      function usable(t) { var a = t.sc.assembly; return !a || a !== st.program.assembly && build.indexOf(a) >= 0; }
      var asmOpts = opt("", "Same as base (" + eng.countryName(st.program.assembly) + ")", draft.assembly) + eng.assemblyCountries().map(function (c) { return opt(c.code, c.name, draft.assembly); }).join("");
      var sysRows = SYS.map(function (s) {
        return '<div class="sys-row"><span>' + U.esc(eng.SYSTEM_LABELS[s]) + '</span><select data-so="' + s + '" aria-label="Where ' + U.esc(eng.SYSTEM_LABELS[s]) + ' comes from">' + opt("", "No change", draft.systemOrigin[s] || "") + opt("LOCAL", "Local", draft.systemOrigin[s] || "") +
          eng.originCountries().map(function (c) { return opt(c.code, c.name, draft.systemOrigin[s] || ""); }).join("") + "</select></div>";
      }).join("");
      var shocks = draft.shocks.map(function (s, i) {
        return "<li>" + U.esc(s.label) + ' <button class="link" data-shx="' + i + '">remove</button></li>';
      }).join("");
      var markets = base.markets.map(function (m) { return m.code; });
      var baseRate = rateOf(base) || 0;

      // comparison table
      var trs = "";
      function row(label, f, cls) { trs += '<tr class="' + (cls || "") + '"><th>' + label + "</th>" + cols.map(function (c) { return "<td class=num>" + f(c.r) + "</td>"; }).join("") + "</tr>"; }
      row("Assembly", function (r) { return U.esc(eng.countryName(r.assembly)); });
      row("Parts tariff (average)", function (r) { return "<b>" + U.pct(rateOf(r) || 0) + "</b>"; }, "hl");
      row("Change vs base", function (r) { return r === base ? "–" : delta((rateOf(r) || 0) - baseRate); });
      SYS.forEach(function (s) {
        if (!base.lines.some(function (x) { return x.line.system === s; })) return;
        row("&nbsp;&nbsp;" + U.esc(eng.SYSTEM_LABELS[s]), function (r) { var v = rateOf(r, s); return v === null ? "–" : U.rateChip(v); });
      });
      markets.forEach(function (code) {
        row("Vehicle duty → " + U.esc(eng.countryName(code)), function (r) {
          var m = r.markets.filter(function (x) { return x.code === code; })[0];
          if (!m) return "–";
          if (m.blocked) return U.chip("critical", "Blocked");
          if (m.vehicle.domestic) return U.chip("local", "Domestic");
          return U.rateChip(m.vehicle.totalRate) + (m.vehicle.pref ? '<div class="muted tiny">' + U.esc(m.vehicle.pref) + "</div>" : "");
        });
      });
      row("Blockers / high alerts", function (r) {
        var c = r.flags.filter(function (f) { return f.severity === "critical"; }).length, s = r.flags.filter(function (f) { return f.severity === "serious"; }).length;
        return (c ? U.chip("critical", c + " blocker") + " " : "") + (s ? U.chip("serious", s + " high") : c ? "" : U.chip("good", "None"));
      });
      trs += "<tr><th></th>" + cols.map(function (c) {
        return c.sc.id === "base" ? "<td></td>" : '<td class="num"><button class="btn sm" data-apply="' + c.sc.id + '">Make base</button> <button class="icon-btn" data-rm="' + c.sc.id + '" aria-label="Delete scenario">' + U.icon("trash", 16) + "</button></td>";
      }).join("") + "</tr>";

      el.innerHTML =
        '<div class="grid-2 wide-right">' +
        '<section class="card">' +
          '<h2>What-if scenarios</h2><p class="muted">Change the plant, move whole systems to another country, or add a tariff shock. Each scenario re-runs every duty layer and rule of origin; results are tariff rates, compared side by side.</p>' +
          '<h3>Quick scenarios</h3><div class="tpl">' + TEMPLATES.map(function (t, i) { return usable(t) ? '<button class="btn sm ghost" data-tpl="' + i + '">' + U.esc(t.name) + "</button>" : ""; }).join("") + "</div>" +
          "<h3>Build your own</h3>" +
          '<label class="fld"><span>Scenario name</span><input id="d-name" value="' + U.esc(draft.name) + '" placeholder="e.g. Cells from Korea, assembly in Saudi Arabia"></label>' +
          '<label class="fld"><span>Assembly country</span><select id="d-asm">' + asmOpts + "</select></label>" +
          '<label class="check"><input type="checkbox" id="d-remap"' + (draft.remap ? " checked" : "") + "><span>Re-source to that region's default supply base</span></label>" +
          '<div class="fld"><span>Move whole systems to one country</span>' + sysRows + "</div>" +
          '<div class="fld"><span>Tariff shock (hypothetical layer)</span><div class="shock">' +
            '<select id="s-dest" aria-label="Importing territory">' + opt("*", "Any importer", "") + Object.keys(eng.territories).map(function (t) { return opt(t, t, ""); }).join("") + "</select>" +
            '<select id="s-orig" aria-label="Origin">' + opt("*", "All origins", "") + countryOpts + "</select>" +
            '<select id="s-scope" aria-label="Applies to">' + opt("part", "Parts", "") + opt("vehicle", "Vehicles", "") + opt("both", "Both", "") + "</select>" +
            '<input id="s-rate" type="number" step="0.5" placeholder="+ %" aria-label="Rate %"><button class="btn sm" id="s-add">' + U.icon("plus", 14) + " Add</button></div>" +
            (shocks ? '<ul class="plain">' + shocks + "</ul>" : "") + "</div>" +
          '<div class="row-actions"><button class="btn primary" id="d-save">Run scenario</button><button class="btn ghost" id="d-clear">Clear</button></div>' +
        "</section>" +
        '<section class="card"><h2>Side by side</h2>' +
          (st.scenarios.length ? "" : '<p class="note">No scenarios yet. Start with a quick scenario on the left.</p>') +
          '<div class="tbl-wrap"><table class="tbl compare"><thead><tr><th></th>' + cols.map(function (c) { return "<th>" + U.esc(c.sc.name) + "</th>"; }).join("") + "</tr></thead><tbody>" + trs + "</tbody></table></div>" +
          '<p class="muted small">Parts tariff is the average over all parts, weighted by typical part value; vehicle duty is the rate on the finished vehicle in each market.</p>' +
          '<h3>Parts tariff by duty layer</h3><div id="sc-chart" class="chart-box"></div>' +
        "</section></div>";

      C.stackedBars(U.$("#sc-chart", el), cols.map(function (c) {
        return { label: c.sc.name, values: App.segValues(layerSplit(c.r)), total: rateOf(c.r) || 0 };
      }), App.SEGS, { fmt: function (v) { return U.pct(v); }, aria: "Average parts tariff by scenario and duty layer" });

      // events
      function saveDraft() { App.ui.draft = draft; }
      U.$("#d-name", el).onchange = function (e) { draft.name = e.target.value; saveDraft(); };
      U.$("#d-asm", el).onchange = function (e) { draft.assembly = e.target.value; saveDraft(); };
      U.$("#d-remap", el).onchange = function (e) { draft.remap = e.target.checked; saveDraft(); };
      U.$all("[data-so]", el).forEach(function (s) { s.onchange = function () { var k = s.getAttribute("data-so"); if (s.value) draft.systemOrigin[k] = s.value; else delete draft.systemOrigin[k]; saveDraft(); }; });
      U.$("#s-add", el).onclick = function () {
        var rate = Number(U.$("#s-rate", el).value);
        if (!rate) { U.toast("Enter a rate for the shock", "warn"); return; }
        var dest = U.$("#s-dest", el).value, o = U.$("#s-orig", el).value, scope = U.$("#s-scope", el).value;
        draft.shocks.push({ id: "u" + Date.now(), label: "+" + rate + "% on " + (o === "*" ? "all origins" : eng.countryName(o)) + " " + scope + "s into " + (dest === "*" ? "any importer" : dest), dest: dest, origins: [o], scope: scope, rate: rate });
        saveDraft(); App.render();
      };
      U.$all("[data-shx]", el).forEach(function (b) { b.onclick = function () { draft.shocks.splice(Number(b.getAttribute("data-shx")), 1); App.render(); }; });
      U.$("#d-clear", el).onclick = function () { App.ui.draft = null; App.render(); };
      U.$("#d-save", el).onclick = function () {
        var sc = { id: "sc" + Date.now(), name: draft.name || autoName(draft, eng) };
        if (draft.assembly) { sc.assembly = draft.assembly; sc.remap = draft.remap; }
        if (Object.keys(draft.systemOrigin).length) sc.systemOrigin = draft.systemOrigin;
        if (draft.shocks.length) sc.shocks = draft.shocks;
        App.update(function (s) { s.scenarios.push(sc); });
        App.ui.draft = null; App.render();
        U.toast("Scenario added");
      };
      U.$all("[data-tpl]", el).forEach(function (b) {
        b.onclick = function () {
          var t = TEMPLATES[Number(b.getAttribute("data-tpl"))];
          var sc = JSON.parse(JSON.stringify(t.sc));
          sc.id = "sc" + Date.now(); sc.name = t.name;
          App.update(function (s) { s.scenarios.push(sc); });
          U.toast("Scenario added: " + t.name);
        };
      });
      U.$all("[data-rm]", el).forEach(function (b) { b.onclick = function () { var id = b.getAttribute("data-rm"); App.update(function (s) { s.scenarios = s.scenarios.filter(function (x) { return x.id !== id; }); }); }; });
      U.$all("[data-apply]", el).forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute("data-apply"), sc = st.scenarios.filter(function (x) { return x.id === id; })[0];
          if (!sc) return;
          App.confirm("Make this scenario the base?", "'" + sc.name + "' replaces the current base program and parts list. Tariff shocks and switched-off measures are not carried over.", "Make base", function () {
            var applied = eng.applyScenario(st, expand(st, sc));
            App.update(function (s) { s.program = applied.program; s.bom = applied.bom; s.scenarios = s.scenarios.filter(function (x) { return x.id !== id; }); });
            U.toast("Base program updated");
          });
        };
      });
    }
  };
  /* A change in percentage points; lower is better. */
  function delta(x) {
    var cls = x < -0.05 ? "good-txt" : x > 0.05 ? "bad-txt" : "";
    return '<span class="' + cls + '">' + (Math.abs(x) < 0.05 ? "±0 pts" : (x > 0 ? "+" : "−") + (Math.round(Math.abs(x) * 10) / 10).toLocaleString("en-US") + " pts") + "</span>";
  }
  function autoName(d, eng) {
    var parts = [];
    if (d.assembly) parts.push("Assemble in " + eng.countryName(d.assembly));
    Object.keys(d.systemOrigin).forEach(function (s) { parts.push(s + " from " + eng.countryName(d.systemOrigin[s])); });
    if (d.shocks.length) parts.push(d.shocks.length + " shock" + (d.shocks.length > 1 ? "s" : ""));
    return parts.join(", ") || "Scenario";
  }
  EVTN.views.scenarios.expand = expand;
  EVTN.views.scenarios.rateOf = rateOf;
})();
