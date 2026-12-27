/* What-if scenarios side by side, in tariff percentages: the plant, where whole systems come from, tariff shocks. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  var SYS = ["battery", "powertrain", "charging", "thermal", "body", "adas"];

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  /* The names stand on their own: they also head the columns of the comparison and appear in the report. */
  var GROUPS = ["you bought elsewhere", "you built elsewhere", "the tariffs changed"];
  var TEMPLATES = [
    { g: 0, name: "Buy from South Korea instead of China", sc: { originSwap: { CN: "KR" } } },
    { g: 0, name: "Buy from Mexico instead of China", sc: { originSwap: { CN: "MX" } } },
    { g: 0, name: "Battery parts from the United States", sc: { systemOrigin: { battery: "US" } } },
    { g: 1, name: "Build in Mexico, same suppliers", sc: { assembly: "MX" } },
    { g: 1, name: "Build in Canada, same suppliers", sc: { assembly: "CA" } },
    { g: 1, name: "Build in Hungary, suppliers in Europe", sc: { assembly: "HU", remap: true } },
    { g: 1, name: "Build in South Korea, local suppliers", sc: { assembly: "KR", remap: true } },
    { g: 1, name: "Build in Japan, local suppliers", sc: { assembly: "JP", remap: true } },
    { g: 1, name: "Build in Thailand, suppliers nearby", sc: { assembly: "TH", remap: true } },
    { g: 1, name: "Build in Saudi Arabia, suppliers nearby", sc: { assembly: "SA", remap: true } },
    { g: 2, name: "25% more on all parts from China", sc: { shocks: [{ id: "cn25", label: "+25% on parts from China", dest: "*", origins: ["CN"], scope: "part", rate: 25 }] } },
    { g: 2, name: "25% more on every part into the US (Section 232 covers all parts)", sc: { shocks: [{ id: "232x", label: "+25% on every part into the United States", dest: "US", origins: ["*"], scope: "part", rate: 25 }] } },
    { g: 2, name: "The US forced-labor tariff is struck down", sc: { disabled: ["US-FL301"] } }
  ];

  /* A scenario that only changes tariffs has nothing to take over into the plan. */
  function moves(sc) { return Object.keys(sc).some(function (k) { return ["id", "name", "shocks", "disabled"].indexOf(k) < 0; }); }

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
      var cols = [{ sc: { id: "base", name: "Your plan now" }, r: base }].concat(results);
      var countryOpts = eng.originCountries().map(function (c) { return opt(c.code, c.name, ""); }).join("");
      // Only factory countries whose part tariffs are in the data, and not the one the plan already uses.
      var build = eng.assemblyCountries().map(function (c) { return c.code; });
      function chosen(t) { return st.scenarios.filter(function (sc) { return sc.name === t.name; })[0]; }
      function usable(t) { var a = t.sc.assembly; return !a || a !== st.program.assembly && build.indexOf(a) >= 0; }
      var asmOpts = opt("", "No change (" + eng.countryName(st.program.assembly) + ")", draft.assembly) + eng.assemblyCountries().map(function (c) { return opt(c.code, c.name, draft.assembly); }).join("");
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
      row("Built in", function (r) { return U.esc(eng.countryName(r.assembly)); });
      row("Parts tariff (average)", function (r) { return "<b>" + U.pct(rateOf(r) || 0) + "</b>"; }, "hl");
      row("Change from your plan", function (r) { return r === base ? "–" : delta((rateOf(r) || 0) - baseRate); });
      SYS.forEach(function (s) {
        if (!base.lines.some(function (x) { return x.line.system === s; })) return;
        row("&nbsp;&nbsp;" + U.esc(eng.SYSTEM_LABELS[s]), function (r) { var v = rateOf(r, s); return v === null ? "–" : U.rateChip(v); });
      });
      markets.forEach(function (code) {
        row("Car duty into " + U.esc(App.the(eng.countryName(code))), function (r) {
          var m = r.markets.filter(function (x) { return x.code === code; })[0];
          if (!m) return "–";
          if (m.blocked) return U.chip("critical", "Blocked");
          if (m.vehicle.domestic) return U.chip("local", "Domestic");
          return U.rateChip(m.vehicle.totalRate) + (m.vehicle.pref ? '<div class="muted tiny">' + U.esc(m.vehicle.pref) + "</div>" : "");
        });
      });
      row("Alerts", function (r) {
        var c = r.flags.filter(function (f) { return f.severity === "critical"; }).length, s = r.flags.filter(function (f) { return f.severity === "serious"; }).length;
        return (c ? U.chip("critical", c + " blocker") + " " : "") + (s ? U.chip("serious", s + " high") : c ? "" : U.chip("good", "None"));
      });
      trs += "<tr><th></th>" + cols.map(function (c) {
        return c.sc.id === "base" ? "<td></td>" : '<td class="num">' + (moves(c.sc) ? '<button class="btn sm" data-apply="' + c.sc.id + '">Use as my plan</button> ' : "") + '<button class="icon-btn" data-rm="' + c.sc.id + '" aria-label="Delete scenario">' + U.icon("trash", 16) + "</button></td>";
      }).join("") + "</tr>";

      el.innerHTML =
        '<section class="card">' +
          '<h2>What if…</h2>' + GROUPS.map(function (g, n) {
            return '<div class="tpl-g"><h3 id="tpl-' + n + '">' + g + '</h3><div class="tpl" role="group" aria-labelledby="tpl-' + n + '">' + TEMPLATES.map(function (t, i) {
              if (t.g !== n || !usable(t)) return "";
              var on = !!chosen(t);
              return '<button class="btn sm ghost' + (on ? " on" : "") + '" aria-pressed="' + on + '" data-tpl="' + i + '" data-keep="tpl:' + i + '">' + (on ? U.icon("check", 14) + " " : "") + U.esc(t.name) + "</button>";
            }).join("") + "</div></div>";
          }).join("") +
          '<details class="opts" id="d-own"' + (App.ui.ownScenario ? " open" : "") + '><summary>Build your own</summary><div class="own-grid"><div>' +
          '<label class="fld"><span>Name</span><input id="d-name" value="' + U.esc(draft.name) + '" placeholder="e.g. Cells from Korea, assembly in Saudi Arabia"></label>' +
          '<label class="fld"><span>Built in</span><select id="d-asm">' + asmOpts + "</select></label>" +
          '<label class="check"><input type="checkbox" id="d-remap"' + (draft.remap ? " checked" : "") + "><span>Buy the parts from that region's usual supplier countries</span></label></div>" +
          '<div class="fld"><span>Move whole systems to one country</span>' + sysRows + "</div>" +
          '<div class="fld"><span>Add a tariff that does not exist yet</span><div class="shock">' +
            '<select id="s-dest" aria-label="Importing territory">' + opt("*", "Any importer", "") + Object.keys(eng.territories).map(function (t) { return opt(t, eng.territories[t].name, ""); }).join("") + "</select>" +
            '<select id="s-orig" aria-label="Origin">' + opt("*", "All origins", "") + countryOpts + "</select>" +
            '<select id="s-scope" aria-label="Applies to">' + opt("part", "Parts", "") + opt("vehicle", "Cars", "") + opt("both", "Parts and cars", "") + "</select>" +
            '<input id="s-rate" type="number" step="0.5" placeholder="+ %" aria-label="Rate %"><button class="btn sm" id="s-add">' + U.icon("plus", 14) + " Add</button></div>" +
            (shocks ? '<ul class="plain">' + shocks + "</ul>" : "") + "</div></div>" +
          '<div class="row-actions"><button class="btn primary" id="d-save">Add this scenario</button><button class="btn ghost" id="d-clear">Clear</button></div></details>' +
        "</section>" +
        '<section class="card"><h2>Side by side</h2>' + (!st.scenarios.length ? '<p class="muted">Pick a question above. The answer appears here next to your plan, with every duty and rule of origin worked out again.</p>' :
          '<div class="tbl-wrap"><table class="tbl compare"><thead><tr><th></th>' + cols.map(function (c) { return "<th>" + U.esc(c.sc.name) + "</th>"; }).join("") + "</tr></thead><tbody>" + trs + "</tbody></table></div>" +
          '<p class="muted small">Parts tariff is the average over all parts, weighted by typical part value; vehicle duty is the rate on the finished vehicle in each market.</p>' +
          '<h3>Which duties cause the parts tariff</h3><div id="sc-chart" class="chart-box"></div>') +
        "</section>";

      if (st.scenarios.length) C.stackedBars(U.$("#sc-chart", el), cols.map(function (c) {
        return { label: c.sc.name, values: App.segValues(layerSplit(c.r)), total: rateOf(c.r) || 0 };
      }), App.SEGS, { labelW: 280, fmt: function (v) { return U.pct(v); }, aria: "Average parts tariff by scenario and duty layer" });

      // events
      function saveDraft() { App.ui.draft = draft; }
      U.$("#d-own", el).addEventListener("toggle", function (e) { App.ui.ownScenario = e.target.open; });
      U.$("#d-name", el).onchange = function (e) { draft.name = e.target.value; saveDraft(); };
      U.$("#d-asm", el).onchange = function (e) { draft.assembly = e.target.value; saveDraft(); };
      U.$("#d-remap", el).onchange = function (e) { draft.remap = e.target.checked; saveDraft(); };
      U.$all("[data-so]", el).forEach(function (s) { s.onchange = function () { var k = s.getAttribute("data-so"); if (s.value) draft.systemOrigin[k] = s.value; else delete draft.systemOrigin[k]; saveDraft(); }; });
      U.$("#s-add", el).onclick = function () {
        var rate = Number(U.$("#s-rate", el).value);
        if (!rate) { U.toast("Enter the extra tariff in %", "warn"); return; }
        var dest = U.$("#s-dest", el).value, o = U.$("#s-orig", el).value, scope = U.$("#s-scope", el).value;
        draft.shocks.push({ id: "u" + Date.now(), label: "+" + rate + "% on " + { part: "parts", vehicle: "cars", both: "parts and cars" }[scope] + (o === "*" ? "" : " from " + App.the(eng.countryName(o))) + (dest === "*" ? "" : " into " + App.the(eng.territories[dest].name)), dest: dest, origins: [o], scope: scope, rate: rate });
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
          var t = TEMPLATES[Number(b.getAttribute("data-tpl"))], had = chosen(t);
          var sc = JSON.parse(JSON.stringify(t.sc));
          sc.id = "sc" + Date.now(); sc.name = t.name;
          App.update(function (s) { if (had) s.scenarios = s.scenarios.filter(function (x) { return x.id !== had.id; }); else s.scenarios.push(sc); });
        };
      });
      U.$all("[data-rm]", el).forEach(function (b) { b.onclick = function () { var id = b.getAttribute("data-rm"); App.update(function (s) { s.scenarios = s.scenarios.filter(function (x) { return x.id !== id; }); }); }; });
      U.$all("[data-apply]", el).forEach(function (b) {
        b.onclick = function () {
          var id = b.getAttribute("data-apply"), sc = st.scenarios.filter(function (x) { return x.id === id; })[0];
          if (!sc) return;
          App.confirm("Use this scenario as your plan?", "“" + sc.name + "” replaces your factories and parts list." + (sc.shocks || sc.disabled ? " A tariff that does not exist yet, and a duty that was switched off, are not carried over." : ""), "Use as my plan", function () {
            var applied = eng.applyScenario(st, expand(st, sc));
            App.update(function (s) { s.program = applied.program; s.bom = applied.bom; s.scenarios = s.scenarios.filter(function (x) { return x.id !== id; }); });
            U.toast("“" + sc.name + "” is your plan now");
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
