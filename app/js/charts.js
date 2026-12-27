/* Small SVG chart kit: stacked bars, bars, supply-chain flow map, line chart. Hover tooltips via data-tip. */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  var U = EVTN.util;

  function width(el, fallback) { return Math.max(300, Math.floor((el && el.clientWidth) || fallback || 640)); }

  /* In a short chart the names go above the bars as soon as one of them would be cut off beside them. */
  function above(rows, labelW) { return rows.length <= 12 && rows.some(function (r) { return String(r.label).length > Math.floor(labelW / 7); }); }
  function label(r, up, labelW, y, barH) {
    return '<text class="lab' + (r.current ? " cur" : "") + (up ? '" x="2" y="' + (y - 5) + '">' + U.esc(r.label) : '" x="' + (labelW - 8) + '" y="' + (y + barH / 2 + 4) + '" text-anchor="end">' + U.esc(trunc(r.label, Math.floor(labelW / 7)))) + "</text>";
  }

  /* Horizontal stacked bars. rows: [{label, sub, values:{key:number}, note}], segs: [{key,label,cls}] */
  function stackedBars(el, rows, segs, o) {
    o = o || {};
    var W = width(el), labelW = Math.min(o.labelW || 170, Math.floor(W * 0.38)), valW = 74, barH = 18, gap = 14, top = 8, up = above(rows, labelW), lead = up ? 17 : 0;
    if (up) labelW = 2;
    var plotW = Math.max(60, W - labelW - valW - 8);
    var maxV = o.max || Math.max.apply(null, rows.map(function (r) { return segs.reduce(function (s, g) { return s + Math.max(0, r.values[g.key] || 0); }, 0); }).concat([1]));
    var H = top + rows.length * (lead + barH + gap) + 4;
    var svg = ['<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + U.esc(o.aria || "Stacked bar chart") + '">'];
    rows.forEach(function (r, i) {
      var y = top + i * (lead + barH + gap) + lead, x = labelW;
      var total = 0;
      svg.push(label(r, up, labelW, y, barH));
      var segsOn = segs.filter(function (g) { return (r.values[g.key] || 0) > 0; });
      segsOn.forEach(function (g, j) {
        var v = r.values[g.key], w = v / maxV * plotW;
        total += v;
        var last = j === segsOn.length - 1;
        var wDraw = Math.max(0.5, w - (last ? 0 : 2));
        var tip = "<b>" + U.esc(r.label) + "</b><br>" + U.esc(g.label) + ": " + (o.fmt ? o.fmt(v) : U.pct(v)) + (o.unit ? " " + U.esc(o.unit) : "");
        svg.push(last ? roundedEnd(x, y, wDraw, barH, g.cls, tip) : '<rect class="' + g.cls + '" x="' + x + '" y="' + y + '" width="' + wDraw + '" height="' + barH + '" data-tip="' + U.esc(tip) + '"/>');
        x += w;
      });
      if (r.blocked) svg.push('<text class="val crit" x="' + (labelW + 4) + '" y="' + (y + barH / 2 + 4) + '">Blocked – ' + U.esc(r.blocked) + "</text>");
      var tv = r.total !== undefined ? r.total : total;
      svg.push('<text class="val" x="' + (Math.min(x, labelW + plotW) + 6) + '" y="' + (y + barH / 2 + 4) + '">' + (o.fmt ? o.fmt(tv) : U.pct(tv)) + "</text>");
      if (r.current) svg.push('<rect class="curbox" x="1" y="' + (y - lead - 4) + '" width="' + (W - 2) + '" height="' + (lead + barH + 8) + '" rx="6"/>');
    });
    svg.push("</svg>");
    el.innerHTML = legend(segs.filter(function (g) { return rows.some(function (r) { return (r.values[g.key] || 0) > 0; }); })) + svg.join("");
  }
  function roundedEnd(x, y, w, h, cls, tip) {
    var r = Math.min(4, w / 2, h / 2);
    var d = "M" + x + "," + y + "h" + (w - r) + "a" + r + "," + r + " 0 0 1 " + r + "," + r + "v" + (h - 2 * r) + "a" + r + "," + r + " 0 0 1 -" + r + "," + r + "h-" + (w - r) + "z";
    return '<path class="' + cls + '" d="' + d + '" data-tip="' + U.esc(tip) + '"/>';
  }
  function legend(segs) {
    if (segs.length < 2) return "";
    return '<div class="legend">' + segs.map(function (g) { return '<span><i class="sw ' + g.cls + '"></i>' + U.esc(g.label) + "</span>"; }).join("") + "</div>";
  }
  function trunc(s, n) { s = String(s); return s.length > n ? s.slice(0, Math.max(3, n - 1)) + "…" : s; }

  /* Simple horizontal bars, one series. rows: [{label, value, current, tip, cls}] */
  function bars(el, rows, o) {
    o = o || {};
    var W = width(el), labelW = Math.min(o.labelW || 150, Math.floor(W * 0.36)), valW = 70, barH = 16, gap = 10, top = 4, up = above(rows, labelW), lead = up ? 17 : 0;
    if (up) labelW = 2;
    var plotW = Math.max(60, W - labelW - valW - 8);
    var vals = rows.map(function (r) { return r.value; });
    var maxV = Math.max.apply(null, vals.concat([o.minMax || 1e-9]));
    var H = top + rows.length * (lead + barH + gap);
    var s = ['<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + U.esc(o.aria || "Bar chart") + '">'];
    rows.forEach(function (r, i) {
      var y = top + i * (lead + barH + gap) + lead, w = Math.max(r.value > 0 ? 2 : 0, r.value / maxV * plotW);
      s.push(label(r, up, labelW, y, barH));
      if (w > 0) s.push(roundedEnd(labelW, y, w, barH, r.cls || "s1", r.tip || U.esc(r.label) + ": " + (o.fmt ? o.fmt(r.value) : r.value)));
      s.push('<text class="val" x="' + (labelW + w + 6) + '" y="' + (y + barH / 2 + 4) + '">' + U.esc(o.fmt ? o.fmt(r.value) : r.value) + (r.suffix ? " " + U.esc(r.suffix) : "") + "</text>");
      if (r.current) s.push('<rect class="curbox" x="1" y="' + (y - lead - 3) + '" width="' + (W - 2) + '" height="' + (lead + barH + 6) + '" rx="6"/>');
    });
    s.push("</svg>");
    el.innerHTML = s.join("");
  }

  /* Supply-chain flow: origins -> assembly -> markets, coloured by tariff rate. Widths are shares of part value
     (left) and equal per market (right); labels and tooltips show rates only. o.analysis = sourcing.analyse(). */
  function flowMap(el, res, eng, o) {
    o = o || {};
    var A = o.analysis;
    var W = width(el), narrow = W < 560;
    // Value-weighted average tariff per origin, from the analysed lines (the same rates the rest of the app shows).
    var byO = {};
    (A ? A.lines : []).forEach(function (lv) {
      var g = byO[lv.origin] || (byO[lv.origin] = { w: 0, s: 0, n: 0 });
      var wt = lv.weight > 0 ? lv.weight : 1;
      g.w += wt; g.s += lv.rate * wt; g.n++;
    });
    var groups = res.byOrigin.map(function (g) {
      var a = byO[g.key];
      return { key: g.key, material: g.material, lines: g.lines, rate: a && a.w > 0 ? a.s / a.w : g.rate };
    });
    var maxNodes = narrow ? 7 : 11;
    if (groups.length > maxNodes) {
      var rest = groups.slice(maxNodes - 1);
      var other = { key: "OTHER", material: 0, lines: 0, rate: 0 }, ws = 0;
      rest.forEach(function (g) { other.material += g.material; other.lines += g.lines; ws += g.rate * g.material; });
      other.rate = other.material ? ws / other.material : 0;
      groups = groups.slice(0, maxNodes - 1).concat([other]);
    }
    var markets = res.markets;
    var colL = narrow ? 92 : 150, colR = narrow ? 92 : 150, nodeW = 10;
    var xL = colL, xM = Math.round(W / 2) - nodeW / 2, xR = W - colR - nodeW;
    var rowH = narrow ? 30 : 34, H = Math.max(groups.length, markets.length, 3) * rowH + 40;
    var totalMat = groups.reduce(function (s, g) { return s + g.material; }, 0) || 1;
    var availH = H - 40, maxStroke = Math.min(availH * 0.55, 160);
    var s = ['<svg class="chart flow" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Supply chain flow from part origins to assembly to sales markets, with tariff rates">'];
    s.push('<text class="colhead" x="' + (xL + nodeW) + '" y="14" text-anchor="end">' + (narrow ? "Origins" : "Part origins") + '</text><text class="colhead" x="' + (xM + nodeW / 2) + '" y="14" text-anchor="middle">' + (narrow ? "Plant" : "Assembly") + '</text><text class="colhead" x="' + xR + '" y="14">Markets</text>');
    var mY = 30, mH = availH - 10;
    var asmName = eng.countryName(res.assembly);
    var inCursor = mY + (mH - maxStroke) / 2;
    groups.forEach(function (g, i) {
      var yc = 30 + i * rowH + rowH / 2;
      var share = g.material / totalMat;
      var sw = Math.max(1.5, share * maxStroke);
      var local = g.key === res.assembly || eng.territoryOf(g.key) === res.assemblyTerr;
      var st = local ? "local" : U.rateStatus(g.rate);
      var ty = inCursor + sw / 2;
      inCursor += sw;
      var name = g.key === "OTHER" ? "Other origins" : eng.countryName(g.key);
      var tip = "<b>" + U.esc(name) + " → " + U.esc(asmName) + "</b><br>" + g.lines + " part" + (g.lines === 1 ? "" : "s") + " · " + U.pct(share * 100, 0) + " of part value<br>" +
        (local ? "Local: no import duty" : "Average tariff " + U.pct(g.rate));
      s.push('<path class="link st-' + st + '" d="M' + (xL + nodeW) + "," + yc + " C" + ((xL + xM) / 2) + "," + yc + " " + ((xL + xM) / 2) + "," + ty + " " + xM + "," + ty + '" stroke-width="' + sw.toFixed(1) + '" data-tip="' + U.esc(tip) + '"/>');
      s.push('<rect class="node st-' + st + '" x="' + xL + '" y="' + (yc - 9) + '" width="' + nodeW + '" height="18" rx="3" data-tip="' + U.esc(tip) + '"/>');
      s.push('<text class="lab" x="' + (xL - 6) + '" y="' + (yc - 1) + '" text-anchor="end">' + U.esc(trunc(name, narrow ? 14 : 20)) + "</text>");
      s.push('<text class="sub" x="' + (xL - 6) + '" y="' + (yc + 11) + '" text-anchor="end">' + (local ? "local" : U.pct(g.rate)) + " · " + g.lines + " part" + (g.lines === 1 ? "" : "s") + "</text>");
    });
    var aTop = mY + (mH - maxStroke) / 2;
    s.push('<rect class="node asm" x="' + xM + '" y="' + aTop + '" width="' + nodeW + '" height="' + maxStroke + '" rx="3"/>');
    s.push('<text class="lab strong" x="' + (xM + nodeW / 2) + '" y="' + (aTop + maxStroke + 16) + '" text-anchor="middle">' + U.esc(asmName) + "</text>");
    if (A) s.push('<text class="sub" x="' + (xM + nodeW / 2) + '" y="' + (aTop + maxStroke + 29) + '" text-anchor="middle">parts tariff ' + U.pct(A.overall.rate) + "</text>");
    var outCursor = aTop, each = markets.length ? maxStroke / markets.length : 0;
    markets.forEach(function (m, i) {
      var yc = 30 + i * rowH + rowH / 2 + (H - 40 - markets.length * rowH) / 2;
      var sw = Math.max(1.5, each);
      var st = m.blocked ? "critical" : m.vehicle.domestic ? "local" : U.rateStatus(m.vehicle.totalRate);
      var sy = outCursor + sw / 2;
      outCursor += sw;
      var tip = "<b>" + U.esc(asmName) + " → " + U.esc(m.name) + "</b><br>" +
        (m.vehicle.domestic ? "Domestic sale: no vehicle import duty" : "Vehicle duty " + U.pct(m.vehicle.totalRate) + (m.vehicle.pref ? "<br>Preference: " + U.esc(m.vehicle.pref) : "<br>No trade-agreement preference (MFN)")) +
        (m.blocked ? "<br><b>Blocked: " + U.esc(m.blockReason) + "</b>" : "");
      s.push('<path class="link click st-' + st + '" data-veh="' + m.code + '" d="M' + (xM + nodeW) + "," + sy + " C" + ((xM + xR) / 2) + "," + sy + " " + ((xM + xR) / 2) + "," + yc + " " + xR + "," + yc + '" stroke-width="' + sw.toFixed(1) + '" data-tip="' + U.esc(tip) + '"/>');
      s.push('<rect class="node click st-' + st + '" data-veh="' + m.code + '" x="' + xR + '" y="' + (yc - 9) + '" width="' + nodeW + '" height="18" rx="3" data-tip="' + U.esc(tip) + '"/>');
      s.push('<text class="lab" x="' + (xR + nodeW + 6) + '" y="' + (yc - 1) + '">' + U.esc(trunc(m.name, narrow ? 14 : 20)) + "</text>");
      s.push('<text class="sub" x="' + (xR + nodeW + 6) + '" y="' + (yc + 11) + '">' + (m.blocked ? "blocked" : m.vehicle.domestic ? "domestic" : U.pct(m.vehicle.totalRate) + (m.vehicle.pref ? " · " + m.vehicle.pref : "")) + "</text>");
    });
    s.push("</svg>");
    el.innerHTML = s.join("") + '<div class="legend">' + ["local", "good", "warning", "serious", "critical"].map(function (k) {
      return '<span><i class="sw st-' + k + '"></i>' + { local: "Local / same territory", good: "Under 3%", warning: "3–10%", serious: "10–25%", critical: "25%+ or blocked" }[k] + "</span>";
    }).join("") + "</div>";
  }

  /* Line chart with crosshair tooltip. points [{x, y}], o: {fmtX, fmtY, mark:{x,label}} */
  function line(el, points, o) {
    o = o || {};
    var W = width(el), H = o.height || 180, padL = 64, padR = 14, padT = 12, padB = 28;
    var xs = points.map(function (p) { return p.x; }), ys = points.map(function (p) { return p.y; });
    var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
    var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
    if (o.refY !== undefined) { y0 = Math.min(y0, o.refY); y1 = Math.max(y1, o.refY); }
    var pad = (y1 - y0) * 0.1 || Math.abs(y1) * 0.05 || 1; y0 -= pad; y1 += pad;
    function X(v) { return padL + (v - x0) / ((x1 - x0) || 1) * (W - padL - padR); }
    function Y(v) { return padT + (1 - (v - y0) / ((y1 - y0) || 1)) * (H - padT - padB); }
    var s = ['<svg class="chart" width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + U.esc(o.aria || "Line chart") + '">'];
    [0, 0.5, 1].forEach(function (t) {
      var v = y0 + t * (y1 - y0), y = Y(v);
      s.push('<line class="grid" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + y + '" y2="' + y + '"/><text class="tick" x="' + (padL - 6) + '" y="' + (y + 4) + '" text-anchor="end">' + U.esc(o.fmtY ? o.fmtY(v) : Math.round(v)) + "</text>");
    });
    points.forEach(function (p) { s.push('<text class="tick" x="' + X(p.x) + '" y="' + (H - 8) + '" text-anchor="middle">' + U.esc(o.fmtX ? o.fmtX(p.x) : p.x) + "</text>"); });
    if (o.refY !== undefined) s.push('<line class="ref" x1="' + padL + '" x2="' + (W - padR) + '" y1="' + Y(o.refY) + '" y2="' + Y(o.refY) + '"/><text class="tick" x="' + (W - padR) + '" y="' + (Y(o.refY) - 4) + '" text-anchor="end">' + U.esc(o.refLabel || "") + "</text>");
    s.push('<polyline class="line s1" points="' + points.map(function (p) { return X(p.x) + "," + Y(p.y); }).join(" ") + '"/>');
    points.forEach(function (p) {
      var tip = U.esc(o.fmtX ? o.fmtX(p.x) : p.x) + ": <b>" + U.esc(o.fmtY ? o.fmtY(p.y) : p.y) + "</b>";
      s.push('<circle class="dot s1" cx="' + X(p.x) + '" cy="' + Y(p.y) + '" r="4"/><rect class="hit" x="' + (X(p.x) - 18) + '" y="' + padT + '" width="36" height="' + (H - padT - padB) + '" data-tip="' + tip + '"/>');
    });
    s.push("</svg>");
    el.innerHTML = s.join("");
  }

  EVTN.charts = { stackedBars: stackedBars, bars: bars, flowMap: flowMap, line: line, legend: legend };
})();
