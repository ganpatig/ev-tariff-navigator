// Automakers' public plant footprint and the choice of company and factories (app/js/companies.js). Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const TE = require("../app/js/engine.js");
const SRC = require("../app/js/sourcing.js");
const PL = require("../app/js/plants.js");
const CO = require("../app/js/companies.js");

const snap = require("./pin.js");
const eng = TE.create(snap), src = SRC.create(eng), pl = PL.create(eng, src), co = CO.create(eng, src);

test("the plant data covers 20 automakers, each with a US plant, every plant in a modelled country and cited", () => {
  const list = co.list();
  assert.equal(list.length, 20);
  const names = list.map((c) => c.name);
  assert.deepEqual(names, names.slice().sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase())), "A to Z");
  list.forEach((c) => {
    assert.ok(c.plants.some((p) => p.country === "US"), c.id + " has a US plant");
    c.plants.forEach((p) => {
      assert.ok(eng.countries[p.country], p.id + " country");
      assert.ok(p.sources.length && p.sources.every((s) => eng.sources[s]), p.id + " sources");
      // A plant can be chosen where the data holds the part tariffs of its country.
      const hasRates = typeof snap.hs_catalog[0].rates[eng.territoryOf(p.country)] === "number";
      if (p.type === "vehicle") assert.equal(co.canAssemble(p), hasRates, p.id + " can be an assembly plant");
    });
  });
  assert.ok(list.reduce((s, c) => s + c.plants.length, 0) >= 140);
});

test("no company is chosen by default and the default program has one plant", () => {
  const st = eng.defaultState();
  assert.ok(!st.program.company);
  assert.ok(!st.program.plant2);
  assert.equal(st.program.assembly, "US");
  assert.equal(pl.analyse(st).two, false);
});

test("picking a company sets its US factory and a comparison factory abroad, with that plant's home market", () => {
  const cases = { gm: ["gm-factory-zero", "MX"], ford: ["ford-kansas-city", "MX"], tesla: ["tesla-fremont", "CN"], hyundai: ["hyundai-metaplant", "KR"],
    toyota: ["toyota-kentucky", "JP"], bmw: ["bmw-spartanburg", "DE"], rivian: ["rivian-normal", ""], lucid: ["lucid-amp1", "SA"] };
  Object.keys(cases).forEach((id) => {
    const [main, country2] = cases[id];
    const st = co.apply(eng.defaultState(), id);
    const P = st.program;
    assert.equal(P.company, id);
    assert.equal(P.factory1, main, id + " main factory");
    assert.equal(P.assembly, "US");
    assert.equal(P.plant2, country2, id + " comparison country");
    if (country2) {
      const t2 = eng.territoryOf(country2);
      if (eng.marketList().some((m) => m.code === t2)) assert.ok(P.markets.some((m) => m.code === t2 && m.plant === 2), id + " home market of plant 2");
    }
    assert.ok(P.markets.filter((m) => m.code !== eng.territoryOf(country2)).every((m) => m.plant === 1));
    assert.equal(pl.analyse(st).two, !!country2);
  });
  assert.equal(co.apply(eng.defaultState(), "tesla").program.vehicle.oem, "TESLA", "EU CVD group follows the company");
  assert.equal(co.apply(eng.defaultState(), "volvo").program.vehicle.oem, "GEELY");
  assert.equal(co.apply(eng.defaultState(), "gm").program.vehicle.oem, "OTHER");
});

test("factories can be switched by plant or by country, and the comparison plant can be dropped", () => {
  let st = co.apply(eng.defaultState(), "gm");
  st = co.setFactory(st, 1, "gm-spring-hill");
  assert.equal(st.program.factory1, "gm-spring-hill");
  assert.equal(co.label(st, 1), "Spring Hill Manufacturing (US)");
  st = co.setFactory(st, 2, "country:CA");
  assert.equal(st.program.plant2, "CA");
  assert.equal(st.program.factory2, "");
  assert.equal(co.label(st, 2), "Canada");
  st = co.setFactory(st, 1, "country:CA");      // the main plant moves to the comparison plant's country: they swap
  assert.equal(st.program.assembly, "CA");
  assert.equal(st.program.plant2, "US");
  st = co.setFactory(st, 2, "");
  assert.equal(st.program.plant2, "");
  assert.ok(st.program.markets.every((m) => m.plant === 1));
  assert.equal(co.setFactory(st, 1, "tesla-nevada").program.assembly, "CA", "a battery plant is not an assembly plant");
});

test("comparing locations gives each country's parts tariff and the total tariff on the car per market", () => {
  const st = co.apply(eng.defaultState(), "gm");
  const rows = co.compare(st, ["US", "MX", "KR", "XX"]);
  assert.deepEqual(rows.map((r) => r.country), ["US", "MX", "KR"]);
  const us = rows[0], mx = rows[1];
  assert.equal(us.current, 1);
  assert.equal(mx.current, 2);
  const net = pl.analyse(st);
  assert.ok(Math.abs(us.partsRate - net.summary.parts1) < 0.011, "matches plant 1");
  assert.ok(Math.abs(mx.partsRate - net.summary.parts2) < 0.011, "matches plant 2");
  rows.forEach((r) => {
    assert.ok(r.bestRate <= r.partsRate + 1e-9);
    assert.equal(r.markets.length, st.program.markets.length);
    r.markets.forEach((m) => assert.ok(m.total >= 0));
  });
  const usInUs = us.markets.find((m) => m.code === "US");
  assert.equal(usInUs.domestic, true);
  assert.equal(usInUs.carRate, 0);
});

test("the company's battery plant can supply the cells", () => {
  const st = co.apply(eng.defaultState(), "gm");
  const st2 = co.useCellPlant(st, "gm-ultium-warren");
  const cells = st2.bom.filter((l) => l.lib === "BAT-CELL");
  assert.ok(cells.length > 0 && st2._changed >= cells.length);
  cells.forEach((l) => assert.equal(l.origin, "LOCAL"));
  const r = eng.runProgram(st2);
  r.lines.filter((x) => x.line.lib === "BAT-CELL").forEach((x) => assert.ok(x.imp.domestic));
  assert.equal(co.useCellPlant(st, "gm-factory-zero")._changed, undefined, "only battery plants supply cells");
});

test("making a compared location the main factory gives the parts tariff the comparison showed", () => {
  const st = co.apply(eng.defaultState(), "gm");
  ["MX", "KR", "CA"].forEach((c) => {
    const row = co.compare(st, [c])[0];
    const moved = co.setFactory(st, 1, "country:" + c);
    const a = src.analyse(moved, eng.runProgram(moved));
    assert.ok(Math.abs(a.overall.rate - row.partsRate) < 0.011, c + ": " + a.overall.rate + " vs " + row.partsRate);
  });
});
