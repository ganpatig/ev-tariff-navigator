/* Data & sources: snapshot version, source registry with verification levels, measures, agreements, method. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  EVTN.views = EVTN.views || {};
  var U = EVTN.util;

  function opt(v, label, sel) { return '<option value="' + U.esc(v) + '"' + (String(v) === String(sel) ? " selected" : "") + ">" + U.esc(label) + "</option>"; }

  EVTN.views.sources = {
    render: function (el, App) {
      var eng = App.eng, S = eng.snapshot, m = eng.meta;
      var ui = App.ui.src || (App.ui.src = { jur: "all", ver: "all", q: "", tab: "sources" });
      var jurs = [];
      S.sources.forEach(function (s) { if (jurs.indexOf(s.jurisdiction) < 0) jurs.push(s.jurisdiction); });
      jurs.sort();
      var q = ui.q.toLowerCase();
      var src = S.sources.filter(function (s) {
        return (ui.jur === "all" || s.jurisdiction === ui.jur) && (ui.ver === "all" || s.verification === ui.ver) &&
          (!q || (s.id + " " + s.title + " " + s.agency + " " + (s.notes || "")).toLowerCase().indexOf(q) >= 0);
      });
      var tabs = [["sources", "Sources (" + S.sources.length + ")"], ["measures", "Duty measures (" + eng.measures.length + ")"], ["agreements", "Agreements (" + eng.agreements.length + ")"], ["method", "Method & limits"]];
      var body = "";
      if (ui.tab === "sources") {
        body = '<div class="filters"><select id="s-jur" aria-label="Jurisdiction">' + opt("all", "All jurisdictions", ui.jur) + jurs.map(function (j) { return opt(j, j, ui.jur); }).join("") + "</select>" +
          '<select id="s-ver" aria-label="Verification">' + opt("all", "All verification levels", ui.ver) + ["official", "secondary", "curated"].map(function (v) { return opt(v, v, ui.ver); }).join("") + "</select>" +
          '<input type="search" id="s-q" placeholder="Search sources" value="' + U.esc(ui.q) + '" aria-label="Search sources"></div>' +
          '<div class="tbl-wrap"><table class="tbl compact src-tbl"><thead><tr><th>Source</th><th>Jurisdiction</th><th>Published / effective</th><th>Retrieved</th><th>Verification</th></tr></thead><tbody>' +
          src.slice(0, ui.all ? src.length : 25).map(function (s) {
            return "<tr><td><b>" + U.esc(s.agency) + "</b><br>" + (s.url ? '<a href="' + U.esc(s.url) + '" target="_blank" rel="noopener">' + U.esc(s.title) + "</a>" : U.esc(s.title)) + '<div class="muted tiny">' + U.esc(s.id) + (s.notes ? " · " + U.esc(s.notes) : "") + "</div></td><td>" + U.esc(s.jurisdiction) +
              "</td><td>" + U.esc(U.fmtDate(s.published) || "–") + (s.effective ? '<div class="muted tiny">eff. ' + U.esc(U.fmtDate(s.effective)) + "</div>" : "") + "</td><td>" + U.esc(U.fmtDate(s.retrieved)) + "</td><td>" + U.confBadge(s.verification) + "</td></tr>";
          }).join("") + "</tbody></table></div>" + (src.length > 25 ? '<p><button class="btn sm ghost" id="s-all">' + (ui.all ? "Show the first 25 only" : "Show all " + src.length + " sources") + "</button></p>" : src.length ? "" : '<p class="muted">No source matches.</p>');
      } else if (ui.tab === "measures") {
        body = '<div class="tbl-wrap"><table class="tbl compact wide-tbl"><thead><tr><th>Measure</th><th>Into</th><th>Origins</th><th>Rate</th><th>Status</th><th>Effective</th><th>Sources</th></tr></thead><tbody>' +
          eng.measures.map(function (x) {
            var rate = x.metal_rates ? "50% / 25%" : x.oem_rates ? "by OEM 0–35.3%" : x.rate_col ? "per HS line" : x.year_rates ? "by year (indicative)" : x.rate === null ? "company-specific" : x.rate !== undefined ? x.rate + "%" : "by origin";
            return "<tr><td><b>" + U.esc(x.label) + '</b><div class="muted tiny">' + U.esc(x.id) + " · " + U.esc(x.stacking || "") + "</div>" + (x.note ? '<div class="muted tiny">' + U.esc(x.note) + "</div>" : "") + "</td><td>" + U.esc(x.dest) + "</td><td>" + U.esc((x.origins || []).join(", ")) +
              (x.by_origin ? '<div class="muted tiny">overrides: ' + U.esc(Object.keys(x.by_origin).join(", ")) + "</div>" : "") + "</td><td>" + U.esc(rate) + "</td><td>" + U.esc(x.status) + " " + U.confBadge(x.conf) + "</td><td>" + U.esc(U.fmtDate(x.effective)) + "</td><td>" + App.srcPills(x.sources) + "</td></tr>";
          }).join("") + "</tbody></table></div>";
      } else if (ui.tab === "agreements") {
        body = '<div class="tbl-wrap"><table class="tbl compact wide-tbl"><thead><tr><th>Agreement</th><th>Parties</th><th>Vehicle rule (simplified)</th><th>Status</th><th>Sources</th></tr></thead><tbody>' +
          eng.agreements.map(function (a) {
            var r = a.vehicle_roo || {}, rule = r.type === "USMCA" ? "RVC " + r.rvc_nc + "% NC; core parts " + r.core_rvc + "%; LVC " + r.lvc.passenger + "/" + r.lvc.light_truck + "%; steel/al " + r.steel_al + "%" :
              r.type === "MAXNOM" ? "MaxNOM " + r.maxnom + "%" + (r.battery_maxnom !== undefined ? "; battery ≤ " + r.battery_maxnom + "% non-originating" : "") : r.type === "RVC" ? [r.rvc_nc ? "RVC " + r.rvc_nc + "% net cost" : "", r.rvc_bd ? "RVC " + r.rvc_bd + "% build-down" : ""].filter(Boolean).join(" or ") :
              r.type === "CU" ? "Free circulation" : r.type === "NONPREF" ? "Non-preferential origin" : "–";
            return "<tr><td><b>" + U.esc(a.name) + '</b><div class="muted tiny">' + U.esc(a.note || "") + "</div></td><td>" + U.esc(a.parties.join(", ")) + (a.grants ? '<div class="muted tiny">one-way</div>' : "") + "</td><td>" + U.esc(rule) + "</td><td>" + U.esc(a.status) + " " + U.confBadge(a.conf) + "</td><td>" + App.srcPills(a.sources) + "</td></tr>";
          }).join("") + "</tbody></table></div>";
      } else {
        body = '<div class="prose">' +
          "<h3>How a rate is built</h3><ol><li><b>Base rate.</b> MFN / general rate of the importing territory for the 10-digit (US) or CN (EU) line. A preferential rate replaces it when the origin and destination share an agreement and the line claims it.</li>" +
          "<li><b>Additional layers.</b> Each measure (Section 232, Section 301, forced-labor 301, AD/CVD, surtaxes, counter-tariffs, CBAM, import taxes) is matched by destination, origin, HS line and date, then stacked. Caps (e.g. EU 15% all-in) top up to the cap; quotas use the in/out-of-quota option.</li>" +
          "<li><b>Stacking rules.</b> Section 232 autos excludes Section 232 metals and the forced-labor 301; Section 232 metals excludes the forced-labor 301; USMCA-qualifying goods are exempt from both 232 parts and forced-labor 301. Dropped layers are listed with the reason.</li>" +
          "<li><b>Valuation.</b> Prices are normalised from the incoterm to an FCA/FOB value; customs value is FOB for the US, Canada and Australia and CIF elsewhere. Fees (MPF, HMF, DTA) follow.</li>" +
          "<li><b>Vehicles.</b> Vehicle duty is the rate on the finished vehicle in each market. Rules of origin are tested per agreement (USMCA RVC, core parts, LVC and steel; MaxNOM; RVC build-down/net cost). A part counts as originating when its country of origin is inside the agreement's cumulation zone.</li>" +
          "<li><b>Averages and recommendations.</b> System, subsystem and program rates weight each part's rate by its typical value; no prices are shown. A recommended country must already make the part (the parts library's regional sources); a cheaper country that does not is shown as \"check capability\".</li></ol>" +
          "<h3>Limits you should know</h3><ul><li>Part rates for the US, UK, EU, Canada, Mexico, Japan and China are read from their official tariffs; Türkiye applies the EU rate. Outside the US they are matched at the 6-digit code: where the national lines under it differ and none is clearly right, their average is used and marked as an estimate.</li>" +
          "<li>" + U.esc(App.gapText()) + "</li>" +
          "<li>Licensed plants in Saudi Arabia, and car makers in Canada, can import parts duty-free under conditions (options on Vehicle &amp; assumptions).</li>" +
          "<li>Rules of origin are simplified (no tracing of sub-component content, no super-core averaging, no tolerance rules).</li>" +
          "<li>AD/CVD rates are country-wide indicative rates; exporter-specific cash-deposit rates differ.</li>" +
          "<li>Forced-labor 301 rates for some origins (marked estimate) and several 2026 measures (marked secondary or verify) should be checked against the Federal Register and CBP CSMS messages.</li>" +
          "<li>Not legal advice. Confirm classification and origin with a licensed customs broker or binding ruling.</li></ul></div>";
      }
      el.innerHTML =
        '<section class="card"><h2>Data & sources</h2>' +
          '<div class="audit-grid">' +
            '<div class="akv"><div class="muted small">Data version</div><div><b>' + U.esc(m.label) + '</b></div></div><div class="akv"><div class="muted small">Pulled from sources</div><div>' + U.esc(U.fmtDate(m.pulled_at)) + "</div></div>" +
            '<div class="akv"><div class="muted small">Snapshot</div><div>' + U.esc(m.snapshot_id) + '</div></div><div class="akv"><div class="muted small">Fingerprint' + (App.later ? " of the reviewed data" : "") + '</div><div><code class="hash">' + U.esc(App.own.meta.snapshot_hash.slice(0, 16)) + "…</code></div></div>" +
            '<div class="akv"><div class="muted small">Sources</div><div>' + Object.keys(m.source_verification).map(function (k) { return U.confBadge(k) + " " + m.source_verification[k]; }).join(" ") + "</div></div>" +
            '<div class="akv"><div class="muted small">Coverage</div><div>' + m.counts.hs_lines + " HS lines · " + m.counts.measures + " measures · " + m.counts.agreements + " agreements · " + m.counts.vehicle_markets + " vehicle markets</div></div>" +
            (m.refresh ? '<div class="akv akv-wide"><div class="muted small">Read from official tariffs</div><div>' + App.liveSummary(m) + "</div></div>" : "") +
          '</div><p><button class="btn ghost" id="s-audit">Open full audit trail</button></p>' +
          '<div class="seg tabsub" role="tablist">' + tabs.map(function (t) { return '<button role="tab" data-tab="' + t[0] + '" class="' + (ui.tab === t[0] ? "on" : "") + '" aria-selected="' + (ui.tab === t[0]) + '">' + U.esc(t[1]) + "</button>"; }).join("") + "</div>" + body + "</section>";

      U.$("#s-audit", el).onclick = App.openAudit;
      U.$all("[data-tab]", el).forEach(function (b) { b.onclick = function () { ui.tab = b.getAttribute("data-tab"); App.render(); }; });
      var j = U.$("#s-jur", el), v = U.$("#s-ver", el), qq = U.$("#s-q", el);
      if (j) j.onchange = function () { ui.jur = j.value; App.render(); };
      if (v) v.onchange = function () { ui.ver = v.value; App.render(); };
      var all = U.$("#s-all", el);
      if (all) all.onclick = function () { ui.all = !ui.all; App.render(); };
      if (qq) qq.oninput = U.debounce(function () { ui.q = qq.value; App.render(); var n = U.$("#s-q"); if (n) { n.focus(); n.setSelectionRange(n.value.length, n.value.length); } }, 250);
    }
  };
})();
