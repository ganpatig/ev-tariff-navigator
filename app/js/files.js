/*
 * Dependency-free file writers for the decision-brief exports.
 *   EVTN.files.zip(entries)          stored (uncompressed) ZIP container
 *   EVTN.files.xlsx(sheets, props)   Office Open XML workbook (.xlsx): styles, frozen header, autofilter
 *   EVTN.files.PdfDoc                small PDF 1.4 layout engine: Helvetica, wrapped text, tables,
 *                                    KPI boxes, link annotations, per-page header/footer
 * No DOM access, so the same code runs in the browser and in Node tests.
 * Fonts are the PDF base-14 Helvetica pair (not embedded), so text is limited to
 * Windows-1252 (WinAnsi); winAnsi() maps or substitutes everything else.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else { root.EVTN = root.EVTN || {}; root.EVTN.files = api; }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* ------------------------------------------------------------ bytes */
  var te = new TextEncoder();
  function utf8(s) { return te.encode(String(s)); }
  function concat(arrs) {
    var n = 0, o = 0;
    arrs.forEach(function (a) { n += a.length; });
    var out = new Uint8Array(n);
    arrs.forEach(function (a) { out.set(a, o); o += a.length; });
    return out;
  }
  var CRC = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
    return t;
  })();
  function crc32(b) { var c = 0xFFFFFFFF; for (var i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

  /* ------------------------------------------------------------ ZIP (method 0 = stored) */
  function zip(entries, date) {
    var d = date instanceof Date && !isNaN(date) ? date : new Date();
    var time = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF;
    var day = (((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
    var parts = [], central = [], offset = 0;
    entries.forEach(function (e) {
      var name = utf8(e.name), data = typeof e.data === "string" ? utf8(e.data) : e.data, crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint16(10, time, true); h.setUint16(12, day, true); h.setUint32(14, crc, true);
      h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
      parts.push(new Uint8Array(h.buffer), name, data);
      var c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
      c.setUint16(12, time, true); c.setUint16(14, day, true); c.setUint32(16, crc, true);
      c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint16(30, 0, true); c.setUint16(32, 0, true); c.setUint16(34, 0, true); c.setUint16(36, 0, true); c.setUint32(38, 0, true);
      c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    });
    var size = central.reduce(function (a, b) { return a + b.length; }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(4, 0, true); end.setUint16(6, 0, true);
    end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true); end.setUint16(20, 0, true);
    return concat(parts.concat(central, [new Uint8Array(end.buffer)]));
  }

  /* ------------------------------------------------------------ XLSX */
  var XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  var NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  var RNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  function xmlEsc(s) {
    return String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "")
      .replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; });
  }
  function colName(i) { var s = ""; i += 1; while (i > 0) { var m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; }
  function sheetName(n, used) {
    var base = String(n || "Sheet").replace(/[\[\]:*?\/\\]/g, " ").replace(/^'+|'+$/g, "").trim().slice(0, 31) || "Sheet";
    var name = base, k = 2;
    while (used[name.toLowerCase()]) { var suf = " (" + k++ + ")"; name = base.slice(0, 31 - suf.length) + suf; }
    used[name.toLowerCase()] = true;
    return name;
  }
  // Cell styles (index into cellXfs below). Percent cells take fractions (0.25 = 25%).
  var STYLE = { def: 0, head: 1, money: 2, money2: 3, pct: 4, int: 5, wrap: 6, bold: 7, title: 8, note: 9, boldMoney: 10, boldPct: 11, num: 12 };
  var STYLES_XML = XML +
    '<styleSheet xmlns="' + NS + '">' +
    '<numFmts count="4"><numFmt numFmtId="164" formatCode="&quot;$&quot;#,##0"/><numFmt numFmtId="165" formatCode="&quot;$&quot;#,##0.00"/>' +
    '<numFmt numFmtId="166" formatCode="0.0%"/><numFmt numFmtId="167" formatCode="#,##0.00"/></numFmts>' +
    '<fonts count="4"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>' +
    '<font><b/><sz val="15"/><color rgb="FF10223A"/><name val="Calibri"/><family val="2"/></font><font><i/><sz val="10"/><color rgb="FF5A6B7D"/><name val="Calibri"/><family val="2"/></font></fonts>' +
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE3F1FA"/><bgColor indexed="64"/></patternFill></fill></fills>' +
    '<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF10223A"/></bottom><diagonal/></border></borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="13">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>' +
    '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
    '<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
    '<xf numFmtId="166" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>' +
    '<xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  function cellXml(ref, c) {
    if (c === null || c === undefined || c === "") return "";
    var v = c, s = 0;
    if (typeof c === "object") { v = c.v; s = STYLE[c.s] || 0; }
    var sa = s ? ' s="' + s + '"' : "";
    if (v === null || v === undefined || v === "") return s ? '<c r="' + ref + '"' + sa + "/>" : "";
    if (typeof v === "number") return isFinite(v) ? '<c r="' + ref + '"' + sa + "><v>" + v + "</v></c>" : "";
    if (typeof v === "boolean") return '<c r="' + ref + '" t="b"' + sa + "><v>" + (v ? 1 : 0) + "</v></c>";
    var str = String(v);
    if (str.length > 32000) str = str.slice(0, 32000);
    return '<c r="' + ref + '" t="inlineStr"' + sa + '><is><t xml:space="preserve">' + xmlEsc(str) + "</t></is></c>";
  }

  /*
   * sheets: [{ name, cols: [width, ...], rows: [[cell, ...], ...], freeze: n (rows), filter: { row: 0-based header row } }]
   * cell: string | number | boolean | null | { v, s: one of STYLE }
   */
  function xlsx(sheets, props) {
    props = props || {};
    var used = {}, files = [], defined = [];
    var names = sheets.map(function (sh) { return sheetName(sh.name, used); });
    sheets.forEach(function (sh, i) {
      var rows = sh.rows || [], ncol = 0;
      rows.forEach(function (r) { ncol = Math.max(ncol, (r || []).length); });
      var x = XML + '<worksheet xmlns="' + NS + '" xmlns:r="' + RNS + '">';
      if (rows.length && ncol) x += '<dimension ref="A1:' + colName(ncol - 1) + rows.length + '"/>';
      x += '<sheetViews><sheetView workbookViewId="0"' + (i === 0 ? ' tabSelected="1"' : "") + ">";
      if (sh.freeze) x += '<pane ySplit="' + sh.freeze + '" topLeftCell="A' + (sh.freeze + 1) + '" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A' + (sh.freeze + 1) + '" sqref="A' + (sh.freeze + 1) + '"/>';
      x += "</sheetView></sheetViews><sheetFormatPr defaultRowHeight=\"15\"/>";
      if (sh.cols && sh.cols.length) {
        x += "<cols>" + sh.cols.map(function (w, j) { return '<col min="' + (j + 1) + '" max="' + (j + 1) + '" width="' + (Number(w) || 12) + '" customWidth="1"/>'; }).join("") + "</cols>";
      }
      x += "<sheetData>";
      rows.forEach(function (r, ri) {
        var cells = (r || []).map(function (c, ci) { return cellXml(colName(ci) + (ri + 1), c); }).join("");
        x += '<row r="' + (ri + 1) + '">' + cells + "</row>";
      });
      x += "</sheetData>";
      if (sh.filter && rows.length > sh.filter.row + 1 && ncol) {
        var ref = "A" + (sh.filter.row + 1) + ":" + colName(ncol - 1) + rows.length;
        x += '<autoFilter ref="' + ref + '"/>';
        defined.push('<definedName name="_xlnm._FilterDatabase" localSheetId="' + i + '" hidden="1">\'' + xmlEsc(names[i].replace(/'/g, "''")) + "'!" + ref.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2") + "</definedName>");
      }
      x += '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>';
      x += '<pageSetup orientation="landscape"/>';
      x += "</worksheet>";
      files.push({ name: "xl/worksheets/sheet" + (i + 1) + ".xml", data: x });
    });
    var wb = XML + '<workbook xmlns="' + NS + '" xmlns:r="' + RNS + '"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="28800" windowHeight="16000" activeTab="0"/></bookViews><sheets>' +
      names.map(function (n, i) { return '<sheet name="' + xmlEsc(n) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>'; }).join("") + "</sheets>" +
      (defined.length ? "<definedNames>" + defined.join("") + "</definedNames>" : "") + "</workbook>";
    var wbRels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      names.map(function (n, i) { return '<Relationship Id="rId' + (i + 1) + '" Type="' + RNS + '/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>'; }).join("") +
      '<Relationship Id="rId' + (names.length + 1) + '" Type="' + RNS + '/styles" Target="styles.xml"/></Relationships>';
    var ct = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
      names.map(function (n, i) { return '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'; }).join("") +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
    var rels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="' + RNS + '/officeDocument" Target="xl/workbook.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '<Relationship Id="rId3" Type="' + RNS + '/extended-properties" Target="docProps/app.xml"/></Relationships>';
    var when = (props.created instanceof Date && !isNaN(props.created) ? props.created : new Date()).toISOString().replace(/\.\d+Z$/, "Z");
    var core = XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      "<dc:title>" + xmlEsc(props.title || "Workbook") + "</dc:title>" + (props.subject ? "<dc:subject>" + xmlEsc(props.subject) + "</dc:subject>" : "") +
      "<dc:creator>EV Tariff Navigator</dc:creator>" +
      '<dcterms:created xsi:type="dcterms:W3CDTF">' + when + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + when + "</dcterms:modified></cp:coreProperties>";
    var app = XML + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>EV Tariff Navigator</Application></Properties>';
    return zip([
      { name: "[Content_Types].xml", data: ct }, { name: "_rels/.rels", data: rels },
      { name: "docProps/core.xml", data: core }, { name: "docProps/app.xml", data: app },
      { name: "xl/workbook.xml", data: wb }, { name: "xl/_rels/workbook.xml.rels", data: wbRels },
      { name: "xl/styles.xml", data: STYLES_XML }
    ].concat(files), props.created);
  }

  /* ------------------------------------------------------------ PDF */
  // Advance widths (1/1000 em) for WinAnsi codes 32..255, from the Adobe core-14 AFM files.
  var HELV = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,0,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
  var HELV_B = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,0,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];
  var HI = { 0x20AC: 128, 0x201A: 130, 0x0192: 131, 0x201E: 132, 0x2026: 133, 0x2020: 134, 0x2021: 135, 0x02C6: 136, 0x2030: 137, 0x0160: 138,
    0x2039: 139, 0x0152: 140, 0x017D: 142, 0x2018: 145, 0x2019: 146, 0x201C: 147, 0x201D: 148, 0x2022: 149, 0x2013: 150, 0x2014: 151,
    0x02DC: 152, 0x2122: 153, 0x0161: 154, 0x203A: 155, 0x0153: 156, 0x017E: 158, 0x0178: 159 };
  var SUB = { "\u2265": ">=", "\u2264": "<=", "\u2192": "->", "\u2190": "<-", "\u2194": "<->", "\u2191": "^", "\u2193": "v", "\u2248": "~", "\u2212": "-",
    "\u2011": "-", "\u2010": "-", "\u2009": " ", "\u202F": " ", "\u200B": "", "\u2032": "'", "\u2033": "\"", "\u2713": "v", "\u2717": "x", "\u0131": "i", "\u015F": "s", "\u015E": "S", "\u011F": "g", "\u011E": "G" };
  // Unicode -> string of WinAnsi code units (each char < 256).
  function winAnsi(s) {
    var out = "";
    s = String(s === null || s === undefined ? "" : s).replace(/\r\n?|\n|\t/g, " ");
    for (var i = 0; i < s.length; i++) {
      var ch = s[i], cp = s.charCodeAt(i);
      if (cp >= 32 && cp < 127) { out += ch; continue; }
      if (cp >= 160 && cp <= 255) { out += ch; continue; }
      if (HI[cp]) { out += String.fromCharCode(HI[cp]); continue; }
      if (SUB[ch] !== undefined) { out += SUB[ch]; continue; }
      if (cp >= 0xD800 && cp <= 0xDBFF) { i++; out += "?"; continue; }
      var base = ch.normalize ? ch.normalize("NFD").replace(/[\u0300-\u036f]/g, "") : "";
      out += base && base.charCodeAt(0) < 256 ? base : "?";
    }
    return out;
  }
  function strWidth(w, size, bold) {
    var t = bold ? HELV_B : HELV, n = 0;
    for (var i = 0; i < w.length; i++) { var c = w.charCodeAt(i); n += c >= 32 && c <= 255 ? t[c - 32] || 556 : 556; }
    return n * size / 1000;
  }
  function pdfStr(w) { return "(" + w.replace(/[\\()]/g, function (c) { return "\\" + c; }) + ")"; }
  function n2(v) { return (Math.round(v * 100) / 100).toString(); }
  function hexRgb(h) {
    h = String(h || "#000").replace("#", "");
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var v = parseInt(h, 16);
    return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255].map(function (x) { return n2(x); }).join(" ");
  }

  function PdfDoc(o) {
    o = o || {};
    this.W = o.width || 612; this.H = o.height || 792;              // US Letter in points
    this.m = Object.assign({ t: 66, r: 42, b: 52, l: 42 }, o.margin || {});
    this.title = o.title || "Document";
    this.created = o.created instanceof Date && !isNaN(o.created) ? o.created : new Date();
    this.ink = o.ink || "#10223a"; this.muted = o.muted || "#5a6b7d"; this.rule = o.rule || "#d5dde5";
    this.decorate = o.decorate || null;                                 // function (doc, pageIndex, pageCount) – header/footer
    this.pages = [];
    this.addPage();
  }
  PdfDoc.prototype.addPage = function () {
    this.page = { ops: [], links: [] };
    this.pages.push(this.page);
    this.y = this.H - this.m.t;
  };
  PdfDoc.prototype.contentWidth = function () { return this.W - this.m.l - this.m.r; };
  PdfDoc.prototype.ensure = function (h) { if (this.y - h < this.m.b) { this.addPage(); return true; } return false; };
  PdfDoc.prototype.space = function (h) { this.y -= h; if (this.y < this.m.b) this.addPage(); };
  PdfDoc.prototype.width = function (s, size, bold) { return strWidth(winAnsi(s), size, bold); };
  // Low-level drawing (y = baseline, from the bottom of the page)
  PdfDoc.prototype.text = function (x, y, s, o) {
    o = o || {};
    var size = o.size || 10, w = winAnsi(s);
    if (o.align === "right") x -= strWidth(w, size, o.bold);
    else if (o.align === "center") x -= strWidth(w, size, o.bold) / 2;
    this.page.ops.push("BT /" + (o.bold ? "F2" : "F1") + " " + n2(size) + " Tf " + hexRgb(o.color || this.ink) + " rg " + n2(x) + " " + n2(y) + " Td " + pdfStr(w) + " Tj ET");
    return strWidth(w, size, o.bold);
  };
  PdfDoc.prototype.rect = function (x, y, w, h, fill, stroke) {
    var op = "";
    if (fill) op += hexRgb(fill) + " rg ";
    if (stroke) op += hexRgb(stroke) + " RG 0.6 w ";
    op += n2(x) + " " + n2(y) + " " + n2(w) + " " + n2(h) + " re " + (fill && stroke ? "B" : fill ? "f" : "S");
    this.page.ops.push(op);
  };
  PdfDoc.prototype.line = function (x1, y1, x2, y2, color, width) {
    this.page.ops.push(hexRgb(color || this.rule) + " RG " + n2(width || 0.6) + " w " + n2(x1) + " " + n2(y1) + " m " + n2(x2) + " " + n2(y2) + " l S");
  };
  PdfDoc.prototype.link = function (x, y, w, h, uri) {
    if (/^https?:\/\//.test(uri || "")) this.page.links.push({ x: x, y: y, w: w, h: h, uri: uri });
  };
  // Word wrap into lines that fit maxW
  PdfDoc.prototype.wrap = function (s, maxW, size, bold) {
    var words = winAnsi(s).split(" "), lines = [], cur = "";
    for (var k = 0; k < words.length; k++) {
      var word = words[k], cand = cur ? cur + " " + word : word;
      if (strWidth(cand, size, bold) <= maxW) { cur = cand; continue; }
      if (cur) { lines.push(cur); cur = ""; }
      if (strWidth(word, size, bold) <= maxW) { cur = word; continue; }
      var piece = "";                                   // hard-break a token longer than the line
      for (var i = 0; i < word.length; i++) {
        if (piece && strWidth(piece + word[i], size, bold) > maxW) { lines.push(piece); piece = ""; }
        piece += word[i];
      }
      cur = piece;
    }
    if (cur || !lines.length) lines.push(cur);
    return lines;
  };
  // Flowing text blocks (all return nothing; they advance this.y)
  PdfDoc.prototype.para = function (s, o) {
    o = o || {};
    var size = o.size || 9.5, lead = o.lead || size * 1.38, x = this.m.l + (o.indent || 0), maxW = (o.width || this.contentWidth()) - (o.indent || 0);
    var lines = this.wrap(s, maxW, size, o.bold);
    var self = this;
    lines.forEach(function (ln) {
      self.ensure(lead);
      self.y -= lead;
      self.text(x, self.y + (lead - size) / 2 + 1.5, ln, { size: size, bold: o.bold, color: o.color });
      if (o.uri) self.link(x, self.y, strWidth(ln, size, o.bold), lead, o.uri);
    });
    if (o.after !== 0) this.y -= o.after || 3;
  };
  PdfDoc.prototype.heading = function (s, o) {
    o = o || {};
    var size = o.size || 12.5;
    var fresh = this.ensure((o.keep || 70) + size);
    if (!fresh) this.y -= o.before === undefined ? 12 : o.before;
    this.para(s, { size: size, bold: true, color: o.color || this.ink, after: 0 });
    if (o.rule !== false) { this.y -= 3; this.line(this.m.l, this.y, this.m.l + this.contentWidth(), this.y, o.ruleColor || this.ink, 0.8); }
    this.y -= 5;
  };
  PdfDoc.prototype.bullets = function (items, o) {
    o = o || {};
    var size = o.size || 9.5, lead = size * 1.38, self = this, ind = o.indent || 0;
    items.forEach(function (it) {
      var lines = self.wrap(it, self.contentWidth() - ind - 12, size, false);
      lines.forEach(function (ln, i) {
        self.ensure(lead);
        self.y -= lead;
        var by = self.y + (lead - size) / 2 + 1.5;
        if (i === 0) self.text(self.m.l + ind + 2, by, "\u2022", { size: size, color: o.bulletColor || self.muted });
        self.text(self.m.l + ind + 12, by, ln, { size: size });
      });
      self.y -= 2;
    });
    this.y -= o.after || 3;
  };
  /*
   * cols: [{ label, w (fraction of content width), align: "left"|"right" }]
   * rows: [[cell]] where cell = string | { t, bold, color, uri, sub }  (sub = second, muted line)
   */
  PdfDoc.prototype.table = function (cols, rows, o) {
    o = o || {};
    var self = this, size = o.size || 8.2, lead = size * 1.3, pad = 3.5, total = this.contentWidth();
    var ws = cols.map(function (c) { return (c.w || 1 / cols.length) * total; });
    function cellLines(c, j, bold) {
      var cell = typeof c === "object" && c !== null ? c : { t: c };
      var maxW = ws[j] - pad * 2;
      var main = self.wrap(cell.t === undefined || cell.t === null ? "" : String(cell.t), maxW, size, bold || cell.bold);
      var sub = cell.sub ? self.wrap(cell.sub, maxW, size - 1, false) : [];
      return { cell: cell, main: main, sub: sub, h: main.length * lead + sub.length * (lead - 1) };
    }
    function drawRow(cells, isHead, zebra) {
      var laid = cells.map(function (c, j) { return cellLines(c, j, isHead); });
      var h = Math.max.apply(null, laid.map(function (l) { return l.h; })) + pad * 2;
      var top = self.y;
      if (isHead) self.rect(self.m.l, top - h, total, h, o.headFill || "#e3f1fa");
      else if (zebra) self.rect(self.m.l, top - h, total, h, "#f6f8fa");
      var x = self.m.l;
      laid.forEach(function (l, j) {
        var col = cols[j], right = col.align === "right";
        var tx = right ? x + ws[j] - pad : x + pad, ty = top - pad - size;
        l.main.forEach(function (ln) {
          self.text(tx, ty, ln, { size: size, bold: isHead || l.cell.bold, color: l.cell.color || (isHead ? self.ink : null), align: right ? "right" : "left" });
          if (l.cell.uri) self.link(right ? tx - strWidth(ln, size, false) : tx, ty - 2, strWidth(ln, size, false), size + 2, l.cell.uri);
          ty -= lead;
        });
        l.sub.forEach(function (ln) {
          self.text(tx, ty + 1, ln, { size: size - 1, color: self.muted, align: right ? "right" : "left" });
          if (l.cell.subUri) self.link(right ? tx - strWidth(ln, size - 1, false) : tx, ty - 1, strWidth(ln, size - 1, false), size + 1, l.cell.subUri);
          ty -= lead - 1;
        });
        x += ws[j];
      });
      self.y = top - h;
      self.line(self.m.l, self.y, self.m.l + total, self.y, isHead ? self.ink : self.rule, isHead ? 0.8 : 0.4);
      return h;
    }
    function rowHeight(cells, isHead) {
      return Math.max.apply(null, cells.map(function (c, j) { return cellLines(c, j, isHead).h; })) + pad * 2;
    }
    var head = cols.map(function (c) { return c.label; });
    var hh = rowHeight(head, true);
    this.ensure(hh + (rows.length ? rowHeight(rows[0], false) : 0));
    drawRow(head, true);
    rows.forEach(function (r, i) {
      var rh = rowHeight(r, false);
      if (self.y - rh < self.m.b) { self.addPage(); drawRow(head, true); }
      drawRow(r, false, o.zebra !== false && i % 2 === 1);
    });
    this.y -= o.after === undefined ? 6 : o.after;
  };
  // A row of KPI boxes: [{ label, value, sub, color }]
  PdfDoc.prototype.kpis = function (items, o) {
    o = o || {};
    var gap = 8, n = items.length, w = (this.contentWidth() - gap * (n - 1)) / n, h = o.height || 58, self = this;
    this.ensure(h + 6);
    var top = this.y;
    items.forEach(function (k, i) {
      var x = self.m.l + i * (w + gap);
      self.rect(x, top - h, w, h, k.fill || "#f2f5f8");
      self.rect(x, top - h, 3, h, k.color || self.ink);
      self.text(x + 10, top - 15, k.label, { size: 7.8, color: self.muted });
      var vs = 16;
      while (vs > 9 && strWidth(winAnsi(k.value), vs, true) > w - 16) vs -= 1;
      self.text(x + 10, top - 35, k.value, { size: vs, bold: true, color: k.valueColor || self.ink });
      if (k.sub) self.wrap(k.sub, w - 16, 7.4, false).slice(0, 2).forEach(function (ln, j) { self.text(x + 10, top - 46 - j * 9, ln, { size: 7.4, color: self.muted }); });
    });
    this.y = top - h - (o.after === undefined ? 8 : o.after);
  };

  PdfDoc.prototype.build = function () {
    var self = this, total = this.pages.length;
    if (this.decorate) this.pages.forEach(function (p, i) { self.page = p; self.decorate(self, i, total); });
    var objs = [];                                   // index = object number - 1
    function add(s) { objs.push(s); return objs.length; }
    var catalog = add(null), pagesObj = add(null);
    var f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
    var f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
    var d = this.created;
    function p2(v) { return (v < 10 ? "0" : "") + v; }
    var stamp = "D:" + d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds()) + "Z";
    var info = add("<< /Title " + pdfStr(winAnsi(this.title).replace(/[^\x20-\x7e]/g, "-")) + " /Producer (EV Tariff Navigator) /Creator (EV Tariff Navigator) /CreationDate (" + stamp + ") >>");
    var kids = [];
    this.pages.forEach(function (p) {
      var stream = p.ops.join("\n");
      var content = add("<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream");
      var annots = p.links.length ? " /Annots [" + p.links.map(function (l) {
        return "<< /Type /Annot /Subtype /Link /Rect [" + [l.x, l.y, l.x + l.w, l.y + l.h].map(n2).join(" ") + "] /Border [0 0 0] /A << /S /URI /URI " + pdfStr(winAnsi(l.uri)) + " >> >>";
      }).join(" ") + "]" : "";
      kids.push(add("<< /Type /Page /Parent " + pagesObj + " 0 R /MediaBox [0 0 " + self.W + " " + self.H + "] /Resources << /Font << /F1 " + f1 + " 0 R /F2 " + f2 + " 0 R >> >> /Contents " + content + " 0 R" + annots + " >>"));
    });
    objs[catalog - 1] = "<< /Type /Catalog /Pages " + pagesObj + " 0 R >>";
    objs[pagesObj - 1] = "<< /Type /Pages /Kids [" + kids.map(function (k) { return k + " 0 R"; }).join(" ") + "] /Count " + kids.length + " >>";
    var out = "%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n", offsets = [];
    objs.forEach(function (o, i) { offsets.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
    var xref = out.length;
    out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offsets.map(function (off) { return ("0000000000" + off).slice(-10) + " 00000 n \n"; }).join("");
    out += "trailer\n<< /Size " + (objs.length + 1) + " /Root " + catalog + " 0 R /Info " + info + " 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
    var bytes = new Uint8Array(out.length);
    for (var i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xFF;
    return bytes;
  };

  return { zip: zip, crc32: crc32, xlsx: xlsx, STYLE: STYLE, PdfDoc: PdfDoc, winAnsi: winAnsi, colName: colName };
});
