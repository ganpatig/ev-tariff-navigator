// Sourcing analysis in tariff percentages (app/js/sourcing.js). Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const TE = require("../app/js/engine.js");
const ST = require("../app/js/strategy.js");
const SRC = require("../app/js/sourcing.js");

const snap = require("./pin.js");
const eng = TE.create(snap), src = SRC.create(eng), strat = ST.create(eng);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

function plant(code, remap) {
  const st = eng.defaultState();
  st.program.assembly = code;
  if (remap) st.bom = eng.remapOrigins(st.bom, code);
  return st;
}

test("the tariff code shown is the importing country's own, as precisely as the data allows", () => {
  const us = src.importCode("8708.70.4560", "US"), eu = src.importCode("8708.70.4560", "EU");
  const uk = src.importCode("8708.70.4560", "UK"), sa = src.importCode("8708.70.4560", "SA");
  assert.deepEqual([us.code, us.scheme, us.exact], ["8708.70.4560", "US HTS", true]);
  assert.deepEqual([eu.code, eu.scheme], ["8708 70 10", "EU CN"]);
  assert.equal(uk.scheme, "UK commodity code");
  assert.match(uk.code, /^\d{4} \d{2} \d{2} \d{2}$/);
  assert.deepEqual([sa.code, sa.digits, sa.exact], ["8708.70", 6, false]);
  assert.match(sa.note, /12-digit/);
  assert.equal(src.importCode("0000.00.0000", "US").exact, false);
});

test("every part: today's rate, a ranking lowest first, and a recommendation only among countries that make it", () => {
  const st = eng.defaultState(), r = eng.runProgram(st), a = src.analyse(st, r);
  assert.equal(a.lines.length, st.bom.length);
  for (const lv of a.lines) {
    const x = r.lines.find((y) => y.line.id === lv.id);
    near(lv.rate, Math.round(x.imp.totalRate * 100) / 100);
    for (let i = 1; i < lv.options.length; i++) assert.ok(lv.options[i - 1].rate <= lv.options[i].rate, lv.id + " is not sorted");
    assert.ok(lv.options.some((o) => o.current), lv.id + " lacks today's origin");
    assert.ok(lv.best.known, lv.id + ": recommended " + lv.best.name + ", which does not make the part");
    assert.ok(lv.gain >= 0 && Math.abs(lv.gain - Math.max(0, lv.rate - lv.best.rate)) < 1e-9);
    if (lv.otherOption) assert.ok(!lv.otherOption.known && lv.otherOption.rate < lv.best.rate);
    if (lv.domestic) assert.equal(lv.gain, 0);
  }
  // The BMS from China carries MFN + Section 232 + Section 301; Korea (KORUS, 232 capped at 15%) is the best maker.
  const bms = a.lines.find((lv) => lv.id === "BAT-BMS");
  assert.equal(bms.origin, "CN");
  assert.ok(bms.rate > 50);
  assert.equal(bms.best.origin, "KR");
});

test("system and overall rates are part rates weighted by value, the same number the strategy engine uses", () => {
  const st = eng.defaultState(), r = eng.runProgram(st), a = src.analyse(st, r);
  let w = 0, s = 0;
  r.lines.forEach((x) => { w += x.imp.perVehicle.fob; s += x.imp.totalRate * x.imp.perVehicle.fob; });
  near(a.overall.rate, s / w, 1e-9);
  for (const S of a.systems) {
    if (!["battery", "powertrain", "charging", "thermal", "body", "adas"].includes(S.id)) continue;
    const lanes = strat.lanes(st, S.id, { base: r });
    near(S.rate, lanes[0].rm.start.dutyRate, 1e-9);
    assert.ok(S.bestRate <= S.rate + 1e-9);
    assert.equal(S.subsystems.reduce((n, g) => n + g.lines.length, 0), S.count);
  }
  near(src.partsRate(r), a.overall.rate, 1e-9);
  assert.ok(a.overall.bestRate <= a.overall.rate);
});

test("assembly comparison: every plant in percentages, blocked plants last, Saudi Arabia included", () => {
  const st = eng.defaultState();
  st.program.markets = [{ code: "US", units: 1 }, { code: "SA", units: 1 }];
  const rows = src.compareAssembly(st, {});
  assert.ok(rows.some((x) => x.current && x.assembly === "US"));
  const sa = rows.find((x) => x.assembly === "SA");
  assert.ok(sa && Number.isFinite(sa.partsRate));
  assert.ok(sa.markets.find((m) => m.code === "SA").domestic);
  assert.equal(rows.find((x) => x.assembly === "US").markets.find((m) => m.code === "SA").rate, 5);
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i - 1].blocked <= rows[i].blocked);
    if (rows[i - 1].blocked === rows[i].blocked) assert.ok(rows[i - 1].partsRate <= rows[i].partsRate);
  }
});

test("Saudi plant: Arab-origin harnesses enter duty-free; Morocco is shown, not recommended, for parts it does not make", () => {
  const a = src.analyse(plant("SA", true));
  assert.equal(a.territory, "SA");
  const har = a.lines.find((lv) => lv.id === "BD-HAR"), cell = a.lines.find((lv) => lv.id === "BAT-CELL");
  assert.equal(har.best.origin, "MA");
  assert.equal(har.best.pref, "GAFTA");
  assert.equal(har.best.rate, 0);
  assert.notEqual(cell.best.origin, "MA");
  assert.equal(cell.otherOption && cell.otherOption.origin, "MA");
  for (const lv of a.lines) assert.equal(lv.code.digits, 6);
  // With the industrial exemption, imported production inputs carry no duty.
  const st = plant("SA", true);
  st.program.options.sa_industrial_exemption = true;
  const ex = src.analyse(st);
  assert.equal(ex.overall.rate, 0);
});
