// Writers behind the PDF and Excel exports (app/js/files.js). Run: npm test
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const F = require(path.join(__dirname, "..", "app", "js", "files.js"));

const latin1 = (u8) => Buffer.from(u8).toString("latin1");

test("crc32 matches the reference value", () => {
  assert.equal(F.crc32(new TextEncoder().encode("123456789")), 0xcbf43926);
});

test("zip: local headers, central directory and end record agree", () => {
  const z = F.zip([{ name: "a.txt", data: "hello" }, { name: "dir/b.txt", data: "world!" }], new Date(2026, 11, 19, 12, 0, 0));
  const b = Buffer.from(z);
  assert.equal(b.readUInt32LE(0), 0x04034b50);
  const eocd = b.length - 22;
  assert.equal(b.readUInt32LE(eocd), 0x06054b50);
  assert.equal(b.readUInt16LE(eocd + 10), 2);
  const cdOffset = b.readUInt32LE(eocd + 16);
  assert.equal(b.readUInt32LE(cdOffset), 0x02014b50);
  // second local header sits where the central directory says
  const second = b.readUInt32LE(cdOffset + 46 + 5 + 42);
  assert.equal(b.readUInt32LE(second), 0x04034b50);
  assert.equal(b.toString("utf8", second + 30, second + 30 + 9), "dir/b.txt");
});

test("xlsx: package parts, escaped strings, styles and autofilter", () => {
  const u8 = F.xlsx([
    { name: "Data/Sheet [1]", cols: [10, 20], rows: [[{ v: "Name", s: "head" }, { v: "Rate", s: "head" }], ["A & <B>", { v: 0.125, s: "pct" }], ["=1+1", 3]], freeze: 1, filter: { row: 0 } },
    { name: "Data/Sheet [1]", rows: [["dup"]] }
  ], { title: "T", created: new Date(Date.UTC(2026, 11, 19)) });
  const s = latin1(u8);
  ["[Content_Types].xml", "_rels/.rels", "xl/workbook.xml", "xl/styles.xml", "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"].forEach((n) => assert.ok(s.includes(n), n));
  assert.ok(s.includes("A &amp; &lt;B&gt;"));
  assert.ok(s.includes('<c r="B2" s="4"><v>0.125</v></c>'));
  assert.ok(s.includes('<c r="A3" t="inlineStr"><is><t xml:space="preserve">=1+1</t></is></c>'), "strings are never formulas");
  assert.ok(s.includes('<sheet name="Data Sheet  1 "') || s.includes('<sheet name="Data Sheet  1'), "illegal sheet-name characters replaced");
  assert.ok(/<sheet name="[^"]*\(2\)"/.test(s), "duplicate sheet names made unique");
  assert.ok(s.includes('<autoFilter ref="A1:B3"/>'));
  assert.ok(s.includes("!$A$1:$B$3</definedName>"));
  assert.ok(s.includes('<pane ySplit="1" topLeftCell="A2"'));
});

test("winAnsi maps typographic characters and substitutes the rest", () => {
  assert.equal(F.winAnsi("A–B—C"), "A\x96B\x97C");
  assert.equal(F.winAnsi("≥ 75% → ok"), ">= 75% -> ok");
  assert.equal(F.winAnsi("Türkiye €"), "T\xfcrkiye \x80");
  assert.equal(F.winAnsi("Āę中"), "Ae?");   // accents stripped where they decompose, else "?"
});

test("pdf: valid structure, correct xref offsets, wrapped tables and links", () => {
  const doc = new F.PdfDoc({ title: "Test – brief", created: new Date(Date.UTC(2026, 11, 19)) });
  doc.decorate = (d, i, n) => d.text(d.W - d.m.r, 20, "Page " + (i + 1) + " of " + n, { size: 7, align: "right" });
  doc.heading("Heading (with parens) and \\ backslash");
  doc.para("Lorem ipsum ".repeat(80));
  doc.table([{ label: "A", w: 0.3 }, { label: "B", w: 0.7, align: "right" }],
    Array.from({ length: 80 }, (_, i) => ["Row " + i, { t: "https://example.invalid/very/long/path/" + "x".repeat(60), uri: "https://example.invalid/" }]));
  const u8 = doc.build();
  const s = latin1(u8);
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(s.trimEnd().endsWith("%%EOF"));
  const pages = (s.match(/\/Type \/Page /g) || []).length;
  assert.ok(pages >= 3, "table flowed onto several pages");
  assert.ok(s.includes("(Page " + pages + " of " + pages + ") Tj"));
  assert.ok(s.includes("\\(with parens\\)") && s.includes("\\\\ backslash"));
  assert.ok(s.includes("/S /URI /URI (https://example.invalid/)"));
  // xref: every object offset points at "<n> 0 obj"
  const startxref = Number(s.slice(s.lastIndexOf("startxref") + 10).trim().split(/\s/)[0]);
  assert.equal(s.slice(startxref, startxref + 4), "xref");
  const lines = s.slice(startxref).split("\n");
  const count = Number(lines[1].split(" ")[1]);
  for (let i = 1; i < count; i++) {
    const off = Number(lines[2 + i].slice(0, 10));
    assert.equal(s.slice(off, off + String(i).length + 6), i + " 0 obj", "object " + i);
    assert.equal(lines[2 + i].length + 1, 20, "xref entries are 20 bytes");
  }
  // stream lengths are exact
  const re = /<< \/Length (\d+) >>\nstream\n/g;
  let m;
  while ((m = re.exec(s))) {
    const start = m.index + m[0].length;
    assert.equal(s.slice(start + Number(m[1]), start + Number(m[1]) + 10), "\nendstream");
  }
});
