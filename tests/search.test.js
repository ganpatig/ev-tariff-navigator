// Part finder search (app/js/finder.js) with the search vocabulary (data/curated/search_terms.json). Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const TE = require("../app/js/engine.js");
const FD = require("../app/js/finder.js");

const snap = require("./pin.js");
const eng = TE.create(snap), fd = FD.create(eng);
const top = (q, n) => fd.search(q).slice(0, n || 1);
const ids = (q, n) => top(q, n).map((m) => m.item.id);

test("every part is found by its own name, and by each of its other names", () => {
  const parts = eng.components.map((c) => ["component", c.id, c.name]).concat(eng.library.map((p) => ["library", p.id, p.name]));
  assert.ok(parts.length >= 700, "catalog size " + parts.length);
  parts.forEach(([kind, id, name]) => {
    const pos = fd.search(name).findIndex((m) => m.item.kind === kind && m.item.id === id);
    assert.ok(pos >= 0 && pos <= 2, `${id} "${name}" at ${pos}`);
  });
  Object.entries(snap.search_terms.also_called).forEach(([id, names]) => {
    assert.ok(eng.compById[id] || eng.libById[id], "also_called names a real part: " + id);
    names.forEach((n) => assert.ok(ids(n, 3).includes(id), `${id} by "${n}"`));
  });
});

test("other words for the same part: abbreviations, US/UK spellings, synonyms and nicknames", () => {
  assert.equal(ids("choke")[0], "C-CHOKE");
  assert.equal(ids("ecu")[0], "C-ENGINE-CONTROL-UNIT");
  assert.equal(ids("bms")[0], "BAT-BMS");
  assert.equal(ids("gas pedal")[0], fd.search("accelerator pedal")[0].item.id);
  assert.equal(ids("headlight")[0], "BD-LAMP");
  assert.equal(ids("battery cell")[0], "BAT-CELL");
  assert.equal(ids("charging port")[0], "CH-INLET");
  assert.equal(ids("camera")[0], "AD-CAM");
  assert.equal(ids("pyro fuse")[0], "BAT-FUSE");
  assert.ok(ids("hubcap", 2).includes("C-WHEEL-CENTRE-CAP"), "hub cap written as one word");
  assert.ok(/sunroof/i.test(top("sun roof")[0].item.name), "sunroof written as two words");
  assert.ok(/harness/i.test(top("wiring loom")[0].item.name));
  const al = top("aluminum extrusion")[0].item.name;
  assert.ok(/aluminium/i.test(al) && /extru/i.test(al), "US spelling finds the UK-spelt name: " + al);
  assert.ok(top("screws", 3).every((m) => /screw/i.test(m.item.name + " " + (m.item.aka || []).join(" "))));
  ["M8 bolt", "M8x25 hex bolt", "stainless steel bolt", "bolt M10"].forEach((q) => assert.equal(top(q)[0].item.id, "C-BOLT-CAP", "sizes and materials do not hide the bolt: " + q));
  assert.equal(top("100 ohm resistor")[0].item.id, "C-RES-CHIP");
  assert.equal(top("power steering rack")[0].item.id, "C-EPS-RACK", "the last word names the part, and a known word is not a misspelling of another");
});

test("misspellings still find the part, with a corrected query to try", () => {
  const t = fd.search("transister");
  assert.ok(t.slice(0, 3).every((m) => /transistor|igbt|mosfet/i.test(m.item.name)));
  assert.equal(t.suggestion, "transistor");
  const c = fd.search("conecter");
  assert.ok(c.slice(0, 3).every((m) => /connector/i.test(m.item.name)));
  assert.equal(c.suggestion, "connector");
  assert.ok(/harness/i.test(fd.search("harnes")[0].item.name));
  assert.equal(fd.search("harness").suggestion, null, "no correction for a known word");
  assert.equal(fd.search("harnes").suggestion, null, "no correction for the start of a known word");
  assert.equal(fd.search("qwxzv blorp").suggestion, null, "no correction that finds nothing either");
});

test("a query with no close match never comes back empty: the closest parts, flagged", () => {
  ["xyzzy", "qwrtplk", "flux capacitor"].forEach((q) => {
    const r = fd.search(q);
    assert.ok(r.length > 0, q);
    assert.equal(r.closest, true, q);
  });
  assert.ok(/capacitor/i.test(fd.search("flux capacitor")[0].item.name), "the known word still steers the closest parts");
  const strong = fd.search("brake caliper");
  assert.equal(strong.closest, false);
});

test("tariff-code queries and part families", () => {
  const byCode = fd.search("8541.29");
  assert.ok(byCode.length && byCode.every((m) => m.item.hs.startsWith("8541.29")));
  assert.equal(byCode.closest, false);
  const fam = fd.search("bolt").families.map((f) => f.id);
  assert.ok(fam.includes("fasteners"));
  const members = fd.family("fasteners").map((it) => it.id);
  assert.ok(members.includes("C-BOLT-CAP") && members.includes("C-WHEEL-NUT"));
  assert.ok(fd.family("fasteners").every((it) => it.kind !== "line"));
});

test("matches in a part's name rank above matches only in its tariff description", () => {
  const r = fd.search("transistor");
  const firstDesc = r.findIndex((m) => m.why === "tariff description");
  const lastName = r.map((m) => /transistor/i.test(m.item.name + " " + (m.item.aka || []).join(" ")) && m.item.kind !== "line").lastIndexOf(true);
  assert.ok(firstDesc < 0 || firstDesc > lastName, "description-only hits after name hits");
});

test("a parts list people bring: codes, names and countries as they write them", () => {
  const veh = { kwh: 75, chem: "NMC", vtype: "BEV", vclass: "passenger", msrp: 45000, export_factor: 0.8 };
  const got = fd.importRows([
    { "part name": "Traction inverter", "tariff code (if you know it)": "8504.40.9578", "supplier country": "Germany", quantity: "1" },
    { "part name": "Hex bolt M8", "supplier country": "china", quantity: "120" },
    { "part name": "Our bracket 77-A", "hts code": "7326908688", country: "South Korea" },
    { "part name": "Brake caliper", country: "" },
    { "part name": "Wiper motor", coo: "MEX" },
    { "part name": "Seat foam", country: "Atlantis" },
    { "part name": "Widget 9000", country: "China" },
    { "part name": "Harness", hs: "8544.30.0000", origin: "U.S.A.", value: "1,250.50" },
    { "part name": "Plant-made bracket", hs: "8708.29.5190", origin: "in-house" },
    { "part name": "ZX-4711", hs: "8504.40.9578", origin: "JP" },
    { "part name": "", "tariff code": "" }], "US", veh);
  const by = Object.fromEntries(got.lines.map((l) => [l.name, l]));
  assert.deepEqual(got.lines.map((l) => l.origin), ["DE", "CN", "KR", by["Brake caliper"].origin, "MX", "US", "LOCAL", "JP"]);
  assert.equal(by["Traction inverter"].system, "powertrain");
  assert.equal(by["Hex bolt M8"].hs, "7318.15.8066");
  assert.deepEqual([by["Hex bolt M8"].qty, by["Hex bolt M8"].tags.includes("code from name")], [120, true]);
  assert.match(by["Our bracket 77-A"].hs, /^7326\.90/, "a code without dots finds its line");
  assert.ok(by["Brake caliper"].origin !== "LOCAL" && by["Brake caliper"].tags.includes("usual country"), "a blank country is assumed and marked, never tariff-free");
  assert.ok(got.lines.every((l) => l.unit_cost > 0), "every part counts in the averages");
  assert.ok(by["Traction inverter"].lib && by["Hex bolt M8"].comp, "a part known by name keeps its link to the catalog, so its usual supplier countries are known");
  assert.ok(!by["ZX-4711"].lib && !by["ZX-4711"].comp, "a part known by its code only has none, so every country is compared");
  assert.deepEqual(got.skipped.map((x) => x.name), ["Seat foam", "Widget 9000"], "what cannot be placed is named, not counted as 0%");
  assert.deepEqual([got.fromName, got.usual], [3, 1]);
});

test("values in a parts list are weights only: another currency, a decimal comma or shares give the same averages", () => {
  const src = require("../app/js/sourcing.js").create(eng), base = eng.defaultState();
  const st0 = eng.runProgram(base), total = base.bom.reduce((s, l) => s + l.unit_cost * l.qty, 0);
  const load = (cell) => {
    const st = JSON.parse(JSON.stringify(base));
    st.bom = fd.importRows(base.bom.map((l) => Object.assign({ name: l.name, hs: l.hs, origin: l.origin, qty: l.qty }, cell(l))), "US", st.program.vehicle).lines;
    const r = eng.runProgram(st);
    return { parts: src.partsRate(r), best: src.analyse(st, r).overall.bestRate, car: r.markets[0].tariff / r.exw * 100 };
  };
  const want = { parts: src.partsRate(st0), best: src.analyse(base, st0).overall.bestRate, car: st0.markets[0].tariff / st0.exw * 100 };
  const near = (got, why) => { assert.ok(Math.abs(got.parts - want.parts) < 0.02 && Math.abs(got.best - want.best) < 0.02 && Math.abs(got.car - want.car) < 0.05, why + ": " + JSON.stringify(got) + " instead of " + JSON.stringify(want)); };
  near(load((l) => ({ value: String(l.unit_cost) })), "dollars");
  near(load((l) => ({ value: String(l.unit_cost * 156) })), "yen");
  near(load((l) => ({ value: (l.unit_cost * 0.86).toFixed(2).replace(".", ",") })), "euros with a decimal comma");
  near(load((l) => ({ share_pct: (l.unit_cost * l.qty / total * 100).toFixed(4) })), "shares, as the CSV export writes them");
  near(load(() => ({})), "no values: the typical ones");
});
