/* Company & factories – the company, its main factory and one to compare, the markets and which factory supplies each,
   and locations side by side. Folded: the company's public plant list, and every assembly country. Tariff percentages only. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }
  var EV_TXT = { yes: "Builds EVs", planned: "EVs planned", no: "No EVs now", "": "" };
  // One link per publisher: "General Motors, Electrek".
  function srcLinks(eng, ids) {
    var seen = {};
    return ids.map(function (sid) { return eng.sources[sid]; }).filter(function (s) {
      if (!s || seen[s.agency]) return false;
      seen[s.agency] = 1;
      return true;
    }).map(function (s) {
      var name = s.verification === "curated" ? "compiled from public sources" : s.agency;
      return s.url ? '<a href="' + U.esc(s.url) + '" target="_blank" rel="noopener" title="' + U.esc(s.title) + '">' + U.esc(name) + "</a>" : '<span title="' + U.esc(s.title) + '">' + U.esc(name) + "</span>";
    }).join(", ");
  }
  var STATUS_CHIP = { operating: "good", ramping: "info", retooling: "warning", under_construction: "warning", idle: "local" };

  EVTN.views.factories = {
    render: function (el, App) {
      var eng = App.eng, co = App.companies, st = App.state, P = st.program, N = App.network, two = N && N.two;
      var c = co.get(P.company);
      var ui = App.ui.fac || (App.ui.fac = { extra: [], all: false, remap: false, sort: "parts" });
      var f1 = co.factoryOf(st, 1), f2 = co.factoryOf(st, 2);

      // Countries to compare: where the company builds vehicles, any added by the user, and both current factories.
      var cands = [P.assembly];
      if (P.plant2) cands.push(P.plant2);
      if (c) c.vehiclePlants.forEach(function (p) { if (co.canAssemble(p)) cands.push(p.country); });
      ui.extra.forEach(function (x) { cands.push(x); });
      cands = cands.filter(function (x, i) { return cands.indexOf(x) === i; });
      var rows = App.cached("fac-cmp-" + cands.join(","), function () { return co.compare(st, cands); });
      var byCountry = {};
      rows.forEach(function (r) { byCountry[r.country] = r; });

      // ---- company and its plants
      var plantsHtml = "";
      if (c) {
        plantsHtml = c.countries.map(function (cc) {
          var ps = c.plants.filter(function (p) { return p.country === cc; });
          var r = byCountry[cc];
          return '<tr class="grp"><th colspan="4">' + U.esc(eng.countryName(cc)) + ' <span class="muted small">' + ps.length + (ps.length === 1 ? " site" : " sites") +
            (r ? " · parts tariff " + U.pct(r.partsRate) + " today, " + U.pct(r.bestRate) + " from the lowest-tariff supplier countries" : co.canAssemble({ type: "vehicle", country: cc }) ? "" : " · part tariffs of this country are not in this data version") + "</span></th></tr>" +
            ps.map(function (p) {
              var role = "";
              if (p.type === "vehicle" && co.canAssemble(p)) {
                var isMain = f1 && f1.id === p.id, isCmp = f2 && f2.id === p.id;
                role = '<div class="role-btns">' +
                  '<button class="btn sm' + (isMain ? " primary" : "") + '" data-f1="' + U.esc(p.id) + '" aria-pressed="' + isMain + '">' + (isMain ? "Main factory" : "Make main") + "</button>" +
                  (cc === P.assembly && !isCmp ? "" : '<button class="btn sm' + (isCmp ? " primary" : " ghost") + '" data-f2="' + U.esc(isCmp ? "" : p.id) + '" aria-pressed="' + isCmp + '">' + (isCmp ? "Comparing ✓" : "Compare") + "</button>") + "</div>";
              } else if (p.type === "battery") {
                role = '<button class="btn sm ghost" data-cells="' + U.esc(p.id) + '" title="Source the battery cells in the parts list from this plant">Use for cells</button>';
              } else role = '<span class="muted small">' + U.esc(co.TYPE_LABEL[p.type]) + "</span>";
              return "<tr><td><b>" + U.esc(p.name) + '</b><div class="muted small">' + U.esc(p.place) + "</div></td>" +
                '<td class="small">' + U.esc(p.builds) + '<div class="muted tiny">' + U.esc(co.TYPE_LABEL[p.type]) + (EV_TXT[p.ev] ? " · " + EV_TXT[p.ev] : "") + "</div></td>" +
                "<td>" + U.chip(STATUS_CHIP[p.status] || "info", co.STATUS_LABEL[p.status]) + '<div class="muted tiny">' + srcLinks(eng, p.sources) + "</div></td>" +
                '<td class="acts">' + role + "</td></tr>";
            }).join("");
        }).join("");
      }

      // ---- compare locations
      var mk = P.markets.map(function (m) { return m.code; });
      var lowParts = Math.min.apply(null, rows.map(function (r) { return r.partsRate; }));
      var lowMk = mk.map(function (code) {
        return Math.min.apply(null, rows.map(function (r) { var x = r.markets.filter(function (y) { return y.code === code; })[0]; return x && !x.blocked ? x.total : 1e9; }));
      });
      var cmpRows = rows.map(function (r) {
        var names = c ? c.vehiclePlants.filter(function (p) { return p.country === r.country; }).map(function (p) { return p.name; }) : [];
        var tag = r.current === 1 ? '<span class="tag on">Main</span>' : r.current === 2 ? '<span class="tag on">Comparing</span>' : "";
        return '<tr class="' + (r.current ? "cur" : "") + '"><td><b>' + U.esc(r.name) + "</b> " + tag + '<div class="muted tiny">' + U.esc(names.length ? names.slice(0, 3).join(", ") + (names.length > 3 ? " +" + (names.length - 3) : "") : "no " + (c ? c.name + " " : "") + "factory listed") + "</div></td>" +
          '<td class="num' + (r.partsRate === lowParts ? " lo" : "") + '">' + U.rateChip(r.partsRate) + '<div class="muted tiny">' + U.pct(r.bestRate) + " at best</div></td>" +
          mk.map(function (code, i) {
            var x = r.markets.filter(function (y) { return y.code === code; })[0];
            if (!x) return "<td>–</td>";
            return '<td class="num' + (!x.blocked && x.total === lowMk[i] ? " lo" : "") + '">' + (x.blocked ? U.chip("critical", "Blocked") : U.rateChip(x.total)) +
              '<div class="muted tiny">' + (x.domestic ? "built where sold" : "car duty " + U.pct(x.carRate) + (x.pref ? " " + U.esc(x.pref) : "")) + "</div>" + App.missNote(x.miss) + "</td>";
          }).join("") +
          '<td class="acts">' + (r.current === 1 ? "" : '<button class="btn sm" data-f1="country:' + r.country + '">Make main</button>') +
          (r.current ? "" : ' <button class="btn sm ghost" data-f2="country:' + r.country + '">Compare</button>') +
          (ui.extra.indexOf(r.country) >= 0 ? ' <button class="icon-btn" data-unextra="' + r.country + '" aria-label="Remove ' + U.esc(r.name) + ' from the comparison">' + U.icon("close", 16) + "</button>" : "") + "</td></tr>";
      }).join("");
      var addable = eng.assemblyCountries().filter(function (x) { return cands.indexOf(x.code) < 0; }).sort(function (a, b) { return a.name < b.name ? -1 : 1; });

      // ---- markets
      var mkRows = P.markets.map(function (m, i) {
        var rt = N && N.routes[i] && N.routes[i].market === m.code ? N.routes[i] : null, res = rt ? rt.chosen : null;
        var plantSel = two ? '<select class="mk-plant" data-mkp="' + i + '" aria-label="Factory that supplies ' + U.esc(eng.countryName(m.code)) + '">' +
          opt(1, N.plants[0].name, rt ? rt.built : 1) + opt(2, N.plants[1].name, rt ? rt.built : 1) + "</select>" : "";
        return '<div class="mk-row' + (two ? "" : " one") + '"><select data-mk="' + i + '" aria-label="Sales market">' + eng.marketList().map(function (x) { return opt(x.code, x.name, m.code); }).join("") + "</select>" + plantSel +
          (res ? '<button class="chip-btn" data-veh="' + m.code + '" data-vehp="' + res.plant + '" title="Open the vehicle duty breakdown">' + (res.blocked ? U.chip("critical", "Blocked") : res.domestic ? U.chip("local", "Domestic") : U.rateChip(res.vehicleRate)) +
            (res.pref ? ' <span class="muted small">' + U.esc(res.pref) + "</span>" : !res.domestic && !res.blocked ? ' <span class="muted small">MFN</span>' : "") + "</button>" : "") +
          '<button class="icon-btn" data-mkd="' + i + '" aria-label="Remove market">' + U.icon("trash", 16) + "</button></div>";
      }).join("");
      var used = P.markets.map(function (m) { return m.code; });
      var addMk = eng.marketList().filter(function (x) { return used.indexOf(x.code) < 0; });

      el.innerHTML =
        '<section class="card"><h2>Company and factories</h2><p class="muted">Tariffs depend on the country, not the company: any site in the same country gives the same rates, and you can test a country where the company has no plant.</p>' +
          '<div class="co-pick"><label class="fld"><span>Company</span><select id="fc-co">' + App.companyOptions(P.company) + "</select></label>" +
            '<label class="fld"><span>Main factory</span><select id="fc-f1">' + App.factoryOptions(1) + "</select></label>" +
            '<label class="fld"><span>Compare with</span><select id="fc-f2">' + App.factoryOptions(2) + "</select></label></div>" +
          (c ? '<p class="muted small">' + U.esc(c.name) + (c.group && c.group !== c.name ? " (" + U.esc(c.group) + ")" : "") + ": " + c.plants.length + " sites in " + c.countries.length + (c.countries.length === 1 ? " country" : " countries") +
            ", from public sources as of " + U.esc(U.fmtDate(co.asOf)) + ". Plans change often: check the company's latest announcements. This tool is not endorsed by any automaker.</p>" :
            '<p class="muted small">No company chosen: the factories are countries. <button class="link" id="fc-pick">Pick a company</button> to load its plant list.</p>') +
        "</section>" +
        '<section class="card"><h2>Markets and the factory that supplies each</h2>' +
          '<p class="muted small">Duty on the finished car shipped from ' + (two ? "the factory that supplies it" : "the main factory") + '; click a rate for its breakdown and rules of origin.</p>' + mkRows +
          (addMk.length ? '<div class="mk-add"><select id="mk-new" aria-label="Add a market"><option value="">Add a market…</option>' + addMk.map(function (x) { return opt(x.code, x.name, ""); }).join("") + "</select></div>" : "") +
          (P.plant2 ? '<div class="form-grid"><label class="fld wide"><span>The comparison factory buys its parts from</span><select id="f-p2src">' + opt("same", "The main factory's supplier countries (parts made near the main factory are shipped over)", P.plant2_sourcing || "same") +
              opt("regional", "Its own region's usual supplier countries", P.plant2_sourcing || "same") + "</select></label></div>" : "") +
          '<div class="row-actions"><button class="btn ghost" id="f-remap">' + U.icon("swap", 16) + " Use the usual supplier countries of the " + U.esc(eng.regionNames[eng.regionOf(P.assembly)] || "") + " region for every part</button></div>" +
        "</section>" +
        '<section class="card"><h2>Compare locations</h2>' +
          '<p class="muted small">Same parts and suppliers (parts made next to the main factory ship from there). Parts tariff: value-weighted, % of the parts\' customs value, today and if every part came from its lowest-tariff supplier country. Car columns: total tariff on a car sold in that market, parts duty kept plus car duty, % of the car\'s value. Lowest in each column is highlighted.</p>' +
          '<div class="tbl-wrap"><table class="tbl compact cmp-tbl"><thead><tr><th>Location</th><th class="num">Parts tariff</th>' + mk.map(function (code) { return '<th class="num">Car sold in ' + U.esc(eng.countryName(code)) + "</th>"; }).join("") + "<th></th></tr></thead><tbody>" + cmpRows + "</tbody></table></div>" +
          (addable.length ? '<div class="mk-add"><select id="fc-add" aria-label="Add a country to compare"><option value="">Add a country to compare…</option>' + addable.map(function (x) { return opt(x.code, x.name, ""); }).join("") + "</select></div>" : "") +
        "</section>" +
        (c ? App.fold("fac-sites", "Every site of " + U.esc(c.name), c.plants.length + " in " + c.countries.length + (c.countries.length === 1 ? " country" : " countries"),
          '<p class="muted small">Make one the main factory and pick another to compare; battery plants can supply the cells in the parts list. The parts tariff under each country uses the same supplier countries as the main factory.</p>' +
          '<div class="tbl-wrap"><table class="tbl compact plants-tbl"><thead><tr><th>Site</th><th>What it makes</th><th>Status and source</th><th></th></tr></thead><tbody>' + plantsHtml + "</tbody></table></div>") : "") +
        App.fold("fac-asm", "Every assembly country", eng.assemblyCountries().length + " countries, lowest parts tariff first",
          '<p class="muted small">The same parts list assembled in each of the ' + eng.assemblyCountries().length + ' countries in the data, with the same supplier countries (or each region\'s usual ones): average parts tariff and the car duty into each market.</p>' +
          '<div class="filters"><label class="check"><input type="checkbox" id="asm-remap"' + (ui.remap ? " checked" : "") + "><span>Re-source to each region's usual supplier countries</span></label>" +
            '<label class="fld inline"><span>Sort by</span><select id="asm-sort">' + opt("parts", "Parts tariff", ui.sort) + P.markets.map(function (m) { return opt("mk:" + m.code, "Car duty into " + eng.countryName(m.code), ui.sort); }).join("") + "</select></label></div>" +
          '<div id="asm-rank" class="chart-box"></div><div id="asm-table"></div>');

      // ---- every assembly country (worked out when the card is opened)
      // Same supplier countries as "Compare locations" (parts made next to the main factory ship from there), or each
      // region's usual supplier countries.
      App.whenOpen(el, "fac-asm", function () {
        var rank = App.cached("fac-asm-" + (ui.remap ? 1 : 0), function () {
          var fixed = JSON.parse(JSON.stringify(st));
          fixed.bom.forEach(function (l) { if (!l.origin || l.origin === "LOCAL") l.origin = P.assembly; });
          return App.src.compareAssembly(fixed, { remap: !!ui.remap });
        }).slice();
        var mkOf = function (r, code) { return r.markets.filter(function (m) { return m.code === code; })[0]; };
        if (ui.sort.indexOf("mk:") === 0) {
          var code = ui.sort.slice(3);
          rank.sort(function (a, b) {
            var x = mkOf(a, code), y = mkOf(b, code);
            var vx = !x ? 1e9 : x.blocked ? 1e8 : x.rate, vy = !y ? 1e9 : y.blocked ? 1e8 : y.rate;
            return (vx - vy) || (a.partsRate - b.partsRate);
          });
        }
        C.bars(U.$("#asm-rank", el), rank.slice(0, 10).map(function (r) {
          return { label: r.name, value: r.partsRate, current: r.current, cls: "s1",
            tip: "<b>" + U.esc(r.name) + "</b><br>Parts tariff " + U.pct(r.partsRate) + "<br>" + r.markets.map(function (m) { return U.esc(m.name) + ": " + (m.blocked ? "blocked" : m.domestic ? "domestic" : U.pct(m.rate) + (m.pref ? " " + U.esc(m.pref) : "")); }).join("<br>") };
        }), { fmt: function (v) { return U.pct(v); }, aria: "Average parts tariff by assembly country", minMax: 1 });
        var shown = ui.all ? rank : rank.slice(0, 12);
        U.$("#asm-table", el).innerHTML = '<div class="tbl-wrap"><table class="tbl compact wide-tbl"><thead><tr><th>Assembly</th><th class=num>Parts tariff</th><th>Car duty by market</th><th></th></tr></thead><tbody>' +
          shown.map(function (r) {
            var m = r.markets.map(function (x) {
              var t = x.blocked ? "blocked" : x.domestic ? "domestic" : U.pct(x.rate) + (x.pref ? " " + x.pref : "");
              return '<span class="mk-duty" title="' + U.esc(eng.countryName(x.code) + ": " + t) + '"><b>' + U.esc(x.code) + "</b> " + U.esc(t) + "</span>";
            }).join("");
            return "<tr" + (r.current ? ' class="cur"' : "") + "><td>" + U.esc(r.name) + (r.blocked ? " " + U.chip("critical", "Blocked") : "") + "</td><td class=num>" + U.rateChip(r.partsRate) +
              '</td><td class="mk-cell">' + m + "</td><td>" + (r.current ? '<span class="tag">main</span>' : '<button class="btn sm" data-asm="' + r.assembly + '">Make main</button>') + "</td></tr>";
          }).join("") + "</tbody></table></div>" +
          (rank.length > 12 ? '<p><button class="btn sm ghost" id="asm-all">' + (ui.all ? "Show top 12 only" : "Show all " + rank.length + " assembly countries") + "</button></p>" : "");
        App.stackTables(U.$("#asm-table", el));
        U.$all("[data-asm]", el).forEach(function (b) {
          b.onclick = function () {
            var a = b.getAttribute("data-asm");
            if (!ui.remap) { App.setFactory(1, "country:" + a); return; }
            var st2 = co.setFactory(App.state, 1, "country:" + a);
            st2.bom = eng.remapOrigins(st2.bom, a);
            App.setState(st2, "Main factory: " + eng.countryName(a) + ", with the region's usual supplier countries");
          };
        });
        var allBtn = U.$("#asm-all", el);
        if (allBtn) allBtn.onclick = function () { ui.all = !ui.all; App.render(); };
      });

      // ---- events
      function upd(fn) { App.update(fn); }
      U.$("#fc-co", el).onchange = function (e) { App.setCompany(e.target.value); };
      U.$("#fc-f1", el).onchange = function (e) { App.setFactory(1, e.target.value); };
      U.$("#fc-f2", el).onchange = function (e) { App.setFactory(2, e.target.value); };
      var pick = U.$("#fc-pick", el);
      if (pick) pick.onclick = function () { EVTN.onboard.open(App); };
      U.$all("[data-f1]", el).forEach(function (b) { b.onclick = function () { App.setFactory(1, b.getAttribute("data-f1")); }; });
      U.$all("[data-f2]", el).forEach(function (b) { b.onclick = function () { App.setFactory(2, b.getAttribute("data-f2")); }; });
      U.$all("[data-cells]", el).forEach(function (b) {
        b.onclick = function () {
          var st2 = co.useCellPlant(App.state, b.getAttribute("data-cells")), n = st2._changed || 0, hit = co.plant(b.getAttribute("data-cells"));
          if (!n) { U.toast("The parts list has no battery cells", "warn"); return; }
          App.setState(st2, "Battery cells now come from " + hit.plant.name + " (" + eng.countryName(hit.plant.country) + ")");
        };
      });
      U.$all("[data-unextra]", el).forEach(function (b) { b.onclick = function () { var x = b.getAttribute("data-unextra"); ui.extra = ui.extra.filter(function (y) { return y !== x; }); App.render(); }; });
      var add = U.$("#fc-add", el);
      if (add) add.onchange = function () { if (add.value && ui.extra.indexOf(add.value) < 0) { ui.extra.push(add.value); App.render(); } };
      U.$all("[data-mkp]", el).forEach(function (s) { s.onchange = function () { var i = Number(s.getAttribute("data-mkp")); upd(function (x) { x.program.markets[i].plant = Number(s.value); }); }; });
      U.$all("[data-mk]", el).forEach(function (s) { s.onchange = function () { var i = Number(s.getAttribute("data-mk")); upd(function (x) { x.program.markets[i].code = s.value; }); }; });
      U.$all("[data-mkd]", el).forEach(function (b) { b.onclick = function () { var i = Number(b.getAttribute("data-mkd")); upd(function (x) { x.program.markets.splice(i, 1); if (!x.program.markets.length) x.program.markets.push({ code: "US", units: 10000, plant: 1 }); }); }; });
      U.$all("[data-veh]", el).forEach(function (b) { b.onclick = function () { App.openVehicle(b.getAttribute("data-veh"), Number(b.getAttribute("data-vehp")) || 1); }; });
      var mkNew = U.$("#mk-new", el);
      // Volumes are not asked for: every market weighs the same where an average across markets is needed.
      if (mkNew) mkNew.onchange = function () {
        if (mkNew.value) upd(function (x) {
          var p2 = x.program.plant2 && eng.territoryOf(x.program.plant2) === mkNew.value ? 2 : 1;
          x.program.markets.push({ code: mkNew.value, units: 10000, plant: p2 });
        });
      };
      var p2src = U.$("#f-p2src", el);
      if (p2src) p2src.onchange = function () { upd(function (s) { s.program.plant2_sourcing = p2src.value; }); };
      U.$("#f-remap", el).onclick = function () { upd(function (s) { s.bom = eng.remapOrigins(s.bom, s.program.assembly); }); U.toast("Every part now comes from the region's usual supplier countries"); };
      U.$("#asm-remap", el).onchange = function (e) { ui.remap = e.target.checked; App.render(); };
      U.$("#asm-sort", el).onchange = function (e) { ui.sort = e.target.value; App.render(); };
    }
  };
})();
