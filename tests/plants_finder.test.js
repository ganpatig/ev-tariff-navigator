// Two plants and routes (app/js/plants.js) and the part finder (app/js/finder.js). Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const TE = require("../app/js/engine.js");
const SRC = require("../app/js/sourcing.js");
const PL = require("../app/js/plants.js");
const FD = require("../app/js/finder.js");

const snap = require("./pin.js");
const eng = TE.create(snap), src = SRC.create(eng), pl = PL.create(eng, src), fd = FD.create(eng);
const near = (a, b, eps = 0.011) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function twoPlants(opts) {
  const st = pl.withPlants(eng.defaultState(), "SA");
  Object.assign(st.program.options, opts || {});
  return st;
}
const routeOf = (net, mk, plant) => net.routes.find((r) => r.market === mk).from[plant - 1];

test("a program gets a second plant in Saudi Arabia, which builds for the Saudi market", () => {
  const st = twoPlants();
  assert.equal(st.program.assembly, "US");
  assert.equal(st.program.plant2, "SA");
  assert.equal(st.program.markets.find((m) => m.code === "SA").plant, 2);
  assert.ok(st.program.markets.filter((m) => m.code !== "SA").every((m) => m.plant === 1));
  const net = pl.analyse(st);
  assert.equal(net.two, true);
  assert.deepEqual(net.plants.map((p) => p.country), ["US", "SA"]);
  assert.equal(net.routes.length, st.program.markets.length);
});

test("a Saudi-built car pays the US car rate; the US rates on its Chinese parts no longer apply", () => {
  const net = pl.analyse(twoPlants());
  const sa2us = routeOf(net, "US", 2), us2us = routeOf(net, "US", 1);
  near(sa2us.vehicleRate, 27.5);                     // 2.5% MFN + 25% Section 232 on the whole car
  assert.equal(us2us.domestic, true);
  assert.equal(us2us.vehicleRate, 0);
  // A Chinese part: its own US rate in the US plant. Along the Saudi route: Saudi duty, then the car rate on the part
  // and on that duty, because the car's value holds both (5% and 27.5% give 33.9%).
  const bms = net.lines.find((l) => l.id.startsWith("BAT-BMS"));
  const [viaUS, viaSA] = bms.routes.US;
  assert.equal(bms.p1.origin, "CN");
  near(viaUS.total, bms.p1.rate);
  near(viaSA.total, bms.p2.rate + 27.5 * (1 + bms.p2.rate / 100));
  near(viaSA.total, 33.88);
  assert.ok(viaSA.total < viaUS.total, "via Saudi Arabia the Chinese BMS carries less than straight into the US");
});

test("duty on parts comes back on US exports (drawback) but not on Saudi exports", () => {
  const net = pl.analyse(twoPlants());
  const us2sa = routeOf(net, "SA", 1), sa2us = routeOf(net, "US", 2);
  assert.equal(us2sa.refundKind, "us_drawback");
  assert.ok(us2sa.refundPct > 0 && us2sa.refundPct < 99.01);
  near(us2sa.keptRate, us2sa.partsRate * (1 - us2sa.refundPct / 100), 0.02);
  assert.equal(sa2us.refundKind, "none");
  assert.equal(sa2us.refundPct, 0);
  // USMCA exports from the US plant: lesser-of rule, no refund counted
  const us2mx = routeOf(net, "MX", 1);
  assert.equal(us2mx.refundPct, 0);
  const off = pl.analyse(twoPlants({ us_drawback: false }));
  assert.equal(routeOf(off, "SA", 1).refundPct, 0);
});

test("a plant in a Saudi special economic zone: parts duty suspended, Saudi and GCC sales pay duty as imports", () => {
  const st = twoPlants({ sa_sez: true });
  st.program.markets.push({ code: "AE", units: 5000, plant: 2 });
  const net = pl.analyse(st);
  assert.equal(net.plants[1].analysis.overall.rate, 0);
  const sa = routeOf(net, "SA", 2), ae = routeOf(net, "AE", 2);
  assert.equal(sa.domestic, false);
  near(sa.vehicleRate, 5);
  assert.equal(ae.pref, null);                        // goods made in a free zone are not GCC national products
  near(ae.vehicleRate, 5);
  assert.ok(net.flags.some((f) => f.id === "F-SA-SEZ"));
});

test("route totals are parts duty kept plus car duty, as % of the car's value", () => {
  const net = pl.analyse(twoPlants());
  net.routes.forEach((rt) => rt.from.forEach((r) => {
    near(r.totalPctOfValue, r.partsPctOfValue + r.vehiclePctOfValue, 0.02);
    assert.ok(r.partsShare > 50 && r.partsShare < 100, "parts are most of the car's value");
  }));
});

test("the finder finds parts by name, by other names, by misspelling and by code", () => {
  assert.equal(fd.search("choke")[0].item.id, "C-CHOKE");
  assert.equal(fd.search("common mode choke")[0].item.id, "C-CHOKE");
  assert.ok(fd.search("transister").slice(0, 5).some((m) => /transistor/i.test(m.item.name)), "misspelt word still matches");
  assert.ok(fd.search("cap").slice(0, 8).some((m) => /capacitor/i.test(m.item.name)), "trade shorthand matches");
  const byCode = fd.search("8541.29");
  assert.ok(byCode.length && byCode.every((m) => m.item.hs.startsWith("8541.29")));
  const none = fd.search("zzqx");   // nothing like it: the closest parts come back, flagged (tests/search.test.js has more)
  assert.ok(none.length > 0 && none.closest === true);
});

test("a subassembly bought whole vs. bought as its components", () => {
  const ex = fd.explode("EP-INV", "US", "CN", eng.defaultOptions());
  assert.ok(ex.parts.length >= 10);
  assert.ok(ex.listedShare <= 100 && ex.assemblyShare >= 0);
  const sum = ex.parts.reduce((s, p) => s + p.share * p.rate / 100, 0);
  near(ex.componentsRate, sum, 0.02);
  assert.ok(ex.unitRate > 0);
});

test("the granular parts list keeps the program's value and only uses catalog codes", () => {
  const st = eng.defaultState();
  const value = (bom) => bom.reduce((s, l) => s + Number(l.unit_cost) * (Number(l.qty) || 1), 0);
  const g = fd.granular(st);
  assert.ok(g.length > st.bom.length * 3, "many more lines");
  assert.ok(Math.abs(value(g) - value(st.bom)) / value(st.bom) < 0.005);
  g.forEach((l) => assert.ok(eng.catalog[l.hs], l.id + " " + l.hs));
  const r = eng.runProgram(Object.assign({}, st, { bom: g }));
  assert.equal(r.lines.length, g.length);
});

test("component catalog data: codes in the catalog, teardowns at most 100% of each subassembly", () => {
  assert.ok(eng.components.length >= 200);
  eng.components.forEach((c) => assert.ok(eng.catalog[c.hs_code], c.id));
  Object.keys(eng.teardownsByParent).forEach((p) => {
    const tot = eng.teardownsByParent[p].reduce((s, t) => s + t.share_pct, 0);
    assert.ok(tot <= 100.0001, p + " " + tot);
  });
});
