// The US tariff schedule compared with the data (app/js/hts.js). Run: npm test
// The schedules used here are made from the newest snapshot, in the layout of the official export (hts.usitc.gov, Export,
// JSON), and then changed the way a new revision would. EVTN_LATEST=<folder> tests another snapshot.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../app/js/hts.js");
const TE = require("../app/js/engine.js");

const root = path.join(__dirname, "..", "data", "snapshots");
const latest = process.env.EVTN_LATEST || JSON.parse(fs.readFileSync(path.join(root, "index.json"), "utf8")).latest;
const SNAP = JSON.parse(fs.readFileSync(path.join(root, latest, "snapshot.json"), "utf8"));
const SAME = "The duty provided in the applicable subheading";
const clone = (x) => JSON.parse(JSON.stringify(x));
const text = (c) => (c === "=" ? SAME : /^\+[\d.]+$/.test(c) ? SAME + " " + c.replace("+", "+ ") + "%" : /^[\d.]+$/.test(c) ? c + "%" : / content$/.test(c) ? SAME + " + a duty of " + c.slice(1, -8) + "% upon the value of the non-U.S. content" : c);
const row = (htsno, general, description) => ({ htsno, indent: "2", description: description || "", superior: null, units: [], general, special: "", other: "", footnotes: [], quotaQuantity: null, additionalDuties: null, addiitionalDuties: null });

/* A schedule that says exactly what the data says. */
function schedule(snap) {
  const rows = [], seen = new Set(), rec = snap.hts_reviewed;
  for (const r of snap.hs_catalog) {
    const four = r.code.slice(0, 4), eight = r.code.slice(0, 10);
    if (!seen.has(four)) { seen.add(four); rows.push(row(four, "", "Heading " + four + ":"), { ...row("", ""), footnotes: null }); }
    if (!seen.has(eight)) { seen.add(eight); rows.push(row(eight, (rec.text || {})[r.code] || (r.rates.US ? r.rates.US + "%" : "Free"), "Line " + eight)); }
    rows.push(row(eight + "." + r.code.slice(10), "", r.desc));
  }
  for (const c of Object.keys(rec.rates)) for (const h of rec.rates[c]) rows.push(row("9903." + h, text(c), "Articles as provided for in " + h));
  return { release: "2026 HTS Revision 99", read_at: "2026-12-30T05:23:00Z", rows };
}
/* The newest snapshot with the wording of that schedule on record. */
function base() {
  const snap = clone(SNAP), sched = schedule(snap);
  snap.hts_reviewed.scope = H.reviewed(sched, snap).scope;
  return { snap, sched, set: (htsno, general, description) => { const r = sched.rows.find((x) => x.htsno === htsno); r.general = general; if (description) r.description = description; } };
}

test("every rate wording of the official schedule is read for what it says", () => {
  const read = (t) => { const r = H.rate(t); return [r.kind, r.pct]; };
  assert.deepEqual(read(SAME + " + 25%"), ["add", 25]);
  assert.deepEqual(read(SAME + " +25%"), ["add", 25]);
  assert.deepEqual(read("The duty provided inthe applicable subheading+ 25%"), ["add", 25]);
  assert.deepEqual(read(SAME + " plus 25%"), ["add", 25]);
  assert.deepEqual(read(SAME + " + a duty of 25%"), ["add", 25]);
  assert.deepEqual(read(SAME + " + 12.5%"), ["add", 12.5]);
  assert.deepEqual(read("15%"), ["total", 15]);
  assert.deepEqual(read("Free"), ["total", 0]);
  for (const t of ["No change", "No change.", "no change", SAME, SAME + "."]) assert.deepEqual(read(t), ["none", 0], t);
  assert.deepEqual(read(SAME + " + a duty of 25% upon the value of the non-U.S. content"), ["content", 25]);
  assert.deepEqual(read(""), ["", null]);
  // Not a plain percentage on this line: a person has to read it.
  for (const t of [SAME + " + $21/kg", "The duty provided in subheadings 8716.39.00, 8716.90.30 or 8716.90.50 + 100%", "$0.10/kg + 5%"]) assert.deepEqual(read(t), ["text", null], t);
  assert.deepEqual(["Free", "2.5%", "Free (A,AU)", "14.8¢/kg on magnesium content + 3.5%", "84¢/bbl", "", null].map(H.generalRate), [0, 2.5, 0, 3.5, null, null, null]);
});

test("the duty data agrees with Chapter 99 as it was last read", () => {
  const at = {}, rec = SNAP.hts_reviewed;
  for (const c of Object.keys(rec.rates)) for (const h of rec.rates[c]) at["9903." + h] = c;
  const slots = H.slots(SNAP);
  assert.ok(slots.length >= 45, slots.length + " figures have a heading");
  for (const s of slots) assert.equal((s.mode === "add" ? "+" : "") + s.pct, at[s.heading], s.measure.id + " " + s.key + ", heading " + s.heading);
  // Every line of a China list is covered by one heading.
  const cn = SNAP.measures.measures.find((m) => m.id === "US-301-CN"), listed = SNAP.hs_catalog.filter((r) => cn.headings[r.us_301_list]).length;
  assert.equal(slots.filter((s) => s.group === "list").reduce((n, s) => n + s.lines.length, 0), listed);
});

test("a schedule that says the same changes nothing", () => {
  const { snap, sched } = base(), r = H.check(snap, H.read(JSON.stringify(sched)));
  assert.deepEqual(r.changes, []);
  assert.deepEqual(r.review, []);
  assert.equal(r.lines, snap.hs_catalog.length);
  assert.equal(r.headings, H.slots(snap).length);
  assert.equal(r.snapshot.meta.pulled_at, "2026-12-30");
  assert.equal(snap.meta.pulled_at, SNAP.meta.pulled_at, "the data passed in is not touched");
});

test("plain figures are taken over and reach the calculation", () => {
  const { snap, sched, set } = base();
  set("9903.94.05", SAME + " + 20%");        // car parts, any origin
  set("9903.94.43", "12.5%");                // car parts from Japan, in total
  set("9903.82.09", "17%");                  // metal derivatives: a total instead of an add-on
  set("9903.88.03", SAME + " + 10%");        // China list 3
  set("9903.94.31", SAME + " + 5%");         // UK cars inside the quota
  set("9903.91.03", SAME + " + 60%");        // electric cars from China
  set("8544.30.00", "4.5%");                 // normal rate of a line
  const r = H.check(snap, sched), of = (id) => r.snapshot.measures.measures.find((m) => m.id === id);
  assert.equal(r.review.length, 0, JSON.stringify(r.review[0]));
  assert.deepEqual(r.changes.map((c) => (c.code || c.heading) + " " + c.from + " > " + c.to).sort(),
    ["8544.30.0000 5 > 4.5", "9903.82.09 +25% > 17% in total", "9903.88.03 +25% > +10%", "9903.91.03 +100% > +60%", "9903.94.05 +25% > +20%", "9903.94.31 +7.5% > +5%", "9903.94.43 15% in total > 12.5% in total"]);
  assert.equal(of("US-232-AUTO-PARTS").rate, 20);
  assert.equal(of("US-232-AUTO-PARTS").by_origin.JP.rate, 12.5);
  assert.deepEqual(of("US-232-METALS").metal_rates.deriv, { mode: "cap_inclusive", rate: 17 });
  assert.equal(of("US-232-AUTO-VEH").by_origin.UK.in_rate, 5);
  assert.equal(of("US-301-CN").vehicle_rate.passenger, 60);
  assert.match(of("US-232-AUTO-PARTS").by_origin.JP.note, /9903\.94\.43.*not yet reviewed by a person/);
  // The engine works with the new figures: a wiring harness from China, bought in the US.
  const add = (s, id) => TE.create(s).partImport({ hs: "8544.30.0000", origin: "CN", assembly: "US", options: {} }).layers.find((L) => L.id === id);
  const a = add(snap, "US-232-AUTO-PARTS"), b = add(r.snapshot, "US-232-AUTO-PARTS");
  assert.deepEqual([a.additional, b.additional], [25, 20]);
  assert.equal(b.heading, "9903.94.05");
});

test("what a person has to read is listed and changes nothing", () => {
  const { snap, sched, set } = base();
  sched.rows.push(row("9903.94.90", SAME + " + 30%", "Traction batteries of electric vehicles, products of any country"), row("9903.98.01", SAME + " + 30%", "Beef of any country"), row("9903.99", "", "A title"));
  set("9903.94.32", "12%");                                                         // a heading the data does not use
  set("9903.94.53", "Rate to be set by notice");                                    // a heading in use, but no plain figure
  set("9903.94.63", "15%", "Parts of passenger vehicles of Korea, now worded differently");
  set("9903.94.01", "25%");                                                         // a total where the data can only hold an add-on
  sched.rows = sched.rows.filter((r) => r.htsno !== "9903.94.67" && r.htsno !== "9903.94.06" && r.htsno !== "8507.60.00.10");
  sched.rows.push(row("8507.60.00.15", "", "For electric vehicles, over 400 V"));
  const r = H.check(snap, sched), got = r.review.map((x) => x.type + " " + (x.heading || x.code)).sort();
  assert.deepEqual(got, ["changed 9903.94.32", "code 8507.60.0010", "ended 9903.94.06", "gone 9903.94.67", "new 9903.94.90", "new 9903.98.01", "scope 9903.94.63", "unclear 9903.94.01", "unclear 9903.94.53"]);
  assert.deepEqual(r.changes, []);
  const strip = (s) => ({ ...s, meta: 0, hs_catalog: s.hs_catalog.map((x) => ({ ...x, basis: 0, conf_us: 0 })) });
  assert.deepEqual(strip(r.snapshot), strip(snap), "no figure moved");
  const find = (h) => r.review.find((x) => x.heading === h || x.code === h);
  assert.equal(find("9903.94.32").from + " > " + find("9903.94.32").to, "10% in total > 12% in total");
  assert.deepEqual([find("9903.94.90").minor, find("9903.98.01").minor], [false, true]);
  assert.ok(find("8507.60.0010").near.some((n) => n.code === "8507.60.00.15"));
});

test("a missing or odd rate is never read as free", () => {
  const { snap, sched, set } = base();
  set("8544.30.00", "");
  set("8507.60.00", "See note 3");
  const r = H.check(snap, sched), at = (c) => r.snapshot.hs_catalog.find((x) => x.code === c).rates.US;
  assert.equal(at("8544.30.0000"), 5);
  assert.equal(at("8507.60.0010"), 3.4);
  assert.equal(r.lines, snap.hs_catalog.length - 1, "a line without a rate is not counted as checked");
  assert.deepEqual(r.review.map((x) => x.type + " " + x.code), ["text 8507.60.0010", "text 8507.60.0090"]);
});

test("part of the schedule only answers for its own lines", () => {
  const { snap, sched, set } = base();
  set("8544.30.00", "4%");
  sched.rows = sched.rows.filter((r) => /^85/.test(r.htsno));
  const r = H.check(snap, sched);
  assert.deepEqual(r.changes.map((c) => c.code), ["8544.30.0000"]);
  assert.deepEqual(r.review, []);
  assert.equal(r.headings, 0);
  assert.ok(r.lines > 50 && r.lines < 200, r.lines + " lines");
});

test("the short copy of the schedule gives the same answer as the whole", () => {
  const { snap, sched, set } = base();
  set("9903.94.05", SAME + " + 20%");
  set("8544.30.00", "4%");
  sched.rows.push(row("0101.21.00", "Free", "Purebred breeding animals"), row("9901.00.50", "14.27¢/liter", "Ethyl alcohol"));
  const cut = H.trim(sched, snap), a = H.check(snap, sched), b = H.check(snap, H.read(JSON.stringify(cut)));
  assert.ok(cut.rows.length < sched.rows.length && !cut.rows.some((r) => /^0101|^9901/.test(r.htsno)));
  assert.deepEqual([b.changes, b.review, b.lines, b.headings], [a.changes, a.review, a.lines, a.headings]);
});

test("the record says whether every normal rate agreed", () => {
  const { snap, sched, set } = base();
  assert.equal(H.reviewed(sched, snap).same, snap.hs_catalog.length);
  set("8507.60.00", "4.4%");
  assert.equal(H.reviewed(sched, snap).same, 0);
});

test("only the JSON export is accepted", () => {
  for (const bad of ["", "hello", "{}", "[]", "[1,2]", '[{"a":1}]', "HTS Number,Indent,Description\n0101,0,Live horses", "<html></html>"]) assert.throws(() => H.read(bad), /not the JSON export/, bad);
  const list = [row("8507.60.00", "3.4%", "Lithium-ion batteries")];
  assert.equal(H.read("\ufeff" + JSON.stringify(list)).rows.length, 1);
  assert.deepEqual(H.read(JSON.stringify({ release: "R", read_at: "2026-12-30", rows: list })).release, "R");
});
