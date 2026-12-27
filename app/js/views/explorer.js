/* Tariff codes: one tariff line, its parts, its rate in each country, and every origin into any factory country. */
(function () {
  "use strict";
  // How a rate was obtained (row.basis per territory): the label under the rate, and its tooltip.
  var BASIS = {
    "official-live": ["official", "Read from the official tariff service for this data version"],
    "official-live-enduse": ["official · car assembly", "The duty under authorised use, which car makers pay on this line"],
    "official-national": ["official", "Read from the country's official tariff schedule"],
    "derived-live-avg": ["average of its lines", "The tariff lines under this code carry different rates; their average is used (estimate)"],
    "derived-national-avg": ["average of its lines", "The national lines under this code carry different rates; their average is used (estimate)"],
    "derived-standard": ["standard rate", "The country's standard rate, used for every part because its full tariff is not published as open data (estimate)"],
    "derived-cet": ["EU rate", "Customs union: Türkiye applies the EU rate"],
    "derived-ukgt": ["from EU", "Estimated from the EU rate with the UK rounding rule"]
  };
  // Only in a private full edition: applied rates reported to the WTO, e.g. official-wits-2023, derived-wits-max-2023.
  var WITS_HOW = { max: " · highest line", avg: " · average of its lines", sws: " · with 10% surcharge", hs2017: " · HS 2017 line" };
  function basisText(b) {
    var w = /^(?:official|derived)-wits(?:-(max|avg|sws|hs2017))?-(\d{4})$/.exec(b || "");
    if (w) return ["WTO " + w[2] + (WITS_HOW[w[1]] || ""), "Applied rate as reported to the WTO for " + w[2] + (w[1] ? " (estimate)" : "")];
    return BASIS[b] || [String(b).replace("derived-", "from "), b];
  }
  function basisLabel(b) { return basisText(b)[0]; }
  /* The tooltip also names the national line, or how far the lines under the code spread. */
  function basisTitle(b, ln) {
    return basisText(b)[1] + (ln && ln.code ? ". National line " + ln.code : ln && ln.range ? ". " + ln.n + " lines, " + U.pct(ln.range[0], 1) + " to " + U.pct(ln.range[1], 1) : "");
  }
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util, C = EVTN.charts;
  var COLS = ["US", "EU", "UK", "CA", "MX", "JP", "KR", "CN", "TR", "MA", "TH", "IN", "SA"];

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  /* The extra US duties this line is listed for, in plain words. */
  var CN_LIST = { "1": "List 1", "2": "List 2", "3": "List 3", "4A": "List 4A", "2024": "2024 review" };
  var METAL = { metal: "50%", deriv: "25%", temp: "15% in total" };
  function usDuties(row) {
    var t = [];
    if (row.us_301) t.push("China: Section 301 +" + U.pct(row.us_301) + (CN_LIST[row.us_301_list] ? " (" + CN_LIST[row.us_301_list] + ")" : ""));
    if (row.us_232_auto === "Y") t.push("Car-parts duty: 25%, 15% in total from the EU, Japan, Korea and Taiwan");
    else if (row.us_232_auto === "?") t.push("Car-parts duty: depends on the 10-digit line");
    if (row.us_232_metal && row.us_232_auto !== "Y") t.push("Metals duty: " + (METAL[row.us_232_metal] || row.us_232_metal) + (row.us_cert === "Y" ? ", or the car-parts duty if you certify the part for US vehicle production" : ""));
    if (row.us_338_ca === "Y") t.push("Canada: Section 338 +50%, also with USMCA origin");
    if (row.us_fl301_ex === "Y") t.push("Free of the forced-labor duty");
    return '<p class="small"><b>Extra US duties on this line:</b> ' + (t.length ? "" : '<span class="muted">none listed</span>') + "</p>" +
      (t.length ? '<ul class="small tight">' + t.map(function (x) { return "<li>" + U.esc(x) + "</li>"; }).join("") + "</ul>" : "");
  }

  EVTN.views.explorer = {
    render: function (el, App) {
      var eng = App.eng;
      // The address of the page can already have named the code.
      var ui = App.ui.ex = Object.assign({ q: "", hs: "8507.60.0010", dest: App.state.program.assembly, claim: true, mode: "ocean" }, App.ui.ex || {});
      ui.hs = eng.currentCode(ui.hs);
      var hits = eng.searchHS(ui.q, 80);
      var row = eng.catalog[ui.hs] || hits[0];
      if (row) ui.hs = row.code;
      var cols = COLS.filter(function (c) { return row && typeof row.rates[c] === "number"; });
      var matrix = row ? eng.rateMatrix(row.code, ui.dest, { claimPref: ui.claim, mode: ui.mode, evalDate: App.state.program.eval_date, year: App.state.program.sop_year, options: App.state.program.options }) : [];
      var parts = row ? App.finder.items.filter(function (it) { return it.kind !== "line" && it.hs === row.code; }) : [];
      el.innerHTML =
        '<div class="grid-2 wide-right">' +
        '<section class="card"><h2>Pick a tariff code</h2><p class="muted">Search by code or by the words of the tariff. To look a part up by its name, use <button class="link" data-parts>Parts</button>.</p>' +
          '<input type="search" id="ex-q" placeholder="e.g. 8507, inverter, magnet, wheel" value="' + U.esc(ui.q) + '" aria-label="Search HS catalog">' +
          '<ul class="hs-list" role="listbox" aria-label="Tariff lines">' + hits.map(function (h) {
            return '<li><button class="hs-item' + (row && h.code === row.code ? " on" : "") + '" data-hs="' + U.esc(h.code) + '" role="option" aria-selected="' + (row && h.code === row.code) + '"><b>' + U.esc(h.code) + "</b> " + U.esc(h.desc) + "</button></li>";
          }).join("") + "</ul></section>" +
        '<section class="card">' + (row ?
          "<h2>" + U.esc(row.code) + "</h2><p>" + U.esc(row.desc) + '</p><p class="muted small">EU CN ' + U.esc(row.eu_cn) + "</p>" + usDuties(row) +
          (row.note ? '<p class="note">' + U.esc(row.note) + "</p>" : "") +
          eng.retiredCodes(row.code).map(function (c) { return '<p class="muted small">Replaces ' + U.esc(c.old) + " (corrected " + U.esc(U.fmtDate(c.date)) + "): " + U.esc(c.reason) + "</p>"; }).join("") +
          (parts.length ? '<p class="small"><b>Parts with this code:</b> ' + parts.map(function (it, i) { return (i === 10 ? '<span class="more" hidden>' : "") + (i ? ", " : "") + '<button class="link" data-xpart="' + U.esc(it.key) + '">' + U.esc(it.name) + "</button>"; }).join("") + (parts.length > 10 ? '</span> <button class="link" data-more>and ' + (parts.length - 10) + " more</button>" : "") + "</p>" : "") +
          '<h3>Normal rate (MFN) by importing country</h3><div class="tbl-wrap"><table class="tbl compact rates"><thead><tr>' + cols.map(function (c) { return "<th>" + c + "</th>"; }).join("") + "</tr></thead><tbody><tr>" +
            cols.map(function (c) { var v = row.rates[c], b = row.basis[c]; return '<td class="num"' + (b && b !== "curated" ? ' title="' + U.esc(basisTitle(b, (row.lines || {})[c])) + '"' : "") + ">" + (v === null || v === undefined ? "–" : U.pct(v, 1)) + (b && b !== "curated" ? '<div class="muted tiny">' + U.esc(basisLabel(b)) + "</div>" : "") + "</td>"; }).join("") +
          "</tr></tbody></table></div>" +
          (cols.length < COLS.length ? '<p class="muted small">Not in this data version: ' + U.esc(App.and(COLS.filter(function (c) { return cols.indexOf(c) < 0; }).map(function (c) { return (eng.territories[c] || {}).name || c; }).sort())) + " (no open tariff file). They can still be supplier countries and markets.</p>" : "") +
          '<div class="form-grid"><label class="fld"><span>Imported into (assembly country)</span><select id="ex-dest">' + eng.assemblyCountries().map(function (c) { return opt(c.code, c.name, ui.dest); }).join("") + "</select></label>" +
          '<label class="fld"><span>Transport mode</span><select id="ex-mode">' + ["ocean", "land", "air"].map(function (m) { return opt(m, m, ui.mode); }).join("") + "</select></label>" +
          '<label class="check"><input type="checkbox" id="ex-claim"' + (ui.claim ? " checked" : "") + "><span>Claim FTA preference where available</span></label></div>" +
          "<h3>Every origin into " + U.esc(App.the(eng.countryName(ui.dest))) + '</h3><p class="muted small">Total duty as % of customs value, split by the duty that causes it. Click a country for the breakdown and its sources.</p><div id="ex-chart" class="chart-box"></div>' +
          '<div class="tbl-wrap"><table class="tbl compact"><thead><tr><th>Origin</th><th class=num>Total</th><th>Base</th><th>Additional layers</th></tr></thead><tbody>' +
            matrix.map(function (m) {
              return '<tr><td><button class="linkish" data-o="' + m.origin + '">' + U.esc(m.name) + "</button></td><td class=num>" + U.rateChip(m.totalRate) + "</td><td>" + U.esc(m.base.id === "PREF" ? m.pref : "MFN " + U.pct(m.base.rate, 1)) + "</td><td>" +
                (m.layers.map(function (L) { return '<span class="tag">' + U.esc(App.layerShort(L)) + " +" + U.pct(L.additional, 1) + "</span>"; }).join(" ") || '<span class="muted">none</span>') + "</td></tr>";
            }).join("") + "</tbody></table></div>"
          : "<p>No tariff line found.</p>") + "</section></div>";

      if (row) {
        C.stackedBars(U.$("#ex-chart", el), matrix.slice(0, 24).map(function (m) {
          var cat = { MFN: m.base.rate };
          m.layers.forEach(function (L) { cat[L.category] = (cat[L.category] || 0) + L.additional; });
          return { label: m.name, values: App.segValues(cat), total: m.totalRate };
        }), App.SEGS, { aria: "Duty rate by origin", fmt: function (v) { return U.pct(v, 1); } });
      }
      var q = U.$("#ex-q", el);
      q.oninput = U.debounce(function () { ui.q = q.value; App.render(); var n = U.$("#ex-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250);
      U.$("[data-parts]", el).onclick = function () { App.go("finder"); };
      U.$all("[data-xpart]", el).forEach(function (b) { b.onclick = function () { EVTN.views.finder.open(App, b.getAttribute("data-xpart")); }; });
      U.$all("[data-hs]", el).forEach(function (b) { b.onclick = function () { ui.hs = b.getAttribute("data-hs"); App.render(); }; });
      if (row) {
        U.$("#ex-dest", el).onchange = function (e) { ui.dest = e.target.value; App.render(); };
        U.$("#ex-mode", el).onchange = function (e) { ui.mode = e.target.value; App.render(); };
        U.$("#ex-claim", el).onchange = function (e) { ui.claim = e.target.checked; App.render(); };
        U.$all("[data-o]", el).forEach(function (b) {
          b.onclick = function () {
            var m = matrix.filter(function (x) { return x.origin === b.getAttribute("data-o"); })[0];
            App.openImp(m.imp, row.code + " from " + App.the(m.name) + " into " + App.the(eng.countryName(ui.dest)));
          };
        });
      }
    }
  };
})();
