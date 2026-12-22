/* Per-system strategy lanes, complete-unit options, plans and roadmaps. Run: npm test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const TariffEngine = require("../app/js/engine.js");
const Strategy = require("../app/js/strategy.js");

const snap = require("./pin.js");
const eng = TariffEngine.create(snap);
const strat = Strategy.create(eng);
const SYSTEMS = ["battery", "powertrain", "charging", "thermal", "body", "adas"];

function near(a, b, tol, msg) { assert.ok(Math.abs(a - b) <= tol, (msg || "") + " expected " + a + " ≈ " + b); }

test("engine: replace removes and adds lines without touching the base state", () => {
  const st = eng.defaultState();
  const before = JSON.stringify(st);
  const add = Object.assign({}, st.bom[0], { id: "X-NEW", name: "Replacement", unit_cost: 100 });
  const applied = eng.applyScenario(st, { replace: { remove: [st.bom[0].id, st.bom[1].id], add: [add] } });
  assert.equal(JSON.stringify(st), before);
  assert.equal(applied.bom.length, st.bom.length - 1);
  assert.ok(applied.bom.some((l) => l.id === "X-NEW"));
  assert.ok(!applied.bom.some((l) => l.id === st.bom[0].id || l.id === st.bom[1].id));
});

test("engine: a non_originating line does not count toward USMCA content", () => {
  const st = eng.defaultState();
  const cell = st.bom.find((l) => l.lib === "BAT-CELL");
  const rvcOf = (r) => r.markets.find((m) => m.code === "CA").vehicle.roo.find((x) => x.agreement === "USMCA").metrics[0].value;
  const a = eng.runProgram(st);
  const st2 = JSON.parse(JSON.stringify(st));
  st2.bom.find((l) => l.id === cell.id).flags = { non_originating: true };
  const b = eng.runProgram(st2);
  assert.ok(rvcOf(b) < rvcOf(a) - 5, "RVC should drop when the cells stop counting as originating");
});

test("lanes: every system gets today + four strategy lanes, moves stay inside the system", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  SYSTEMS.forEach((sys) => {
    const lanes = strat.lanes(st, sys, { base });
    const ids = lanes.map((l) => l.id);
    ["today", "near", "friend", "local", "best"].forEach((id) => assert.ok(ids.includes(id), sys + " lane " + id));
    const today = lanes.find((l) => l.id === "today");
    assert.equal(today.deltaLanded, 0);
    assert.equal(today.moves.length, 0);
    lanes.forEach((l) => {
      l.moves.forEach((m) => {
        if (m.kind === "complete") return;
        const line = st.bom.find((x) => x.id === m.lineId);
        assert.equal(line.system, sys, l.id + " moved a line outside " + sys);
        assert.ok(["h1", "h2", "h3"].includes(m.horizon));
      });
      assert.ok(l.deltaLanded >= -0.01 || l.id === "unit", sys + "/" + l.id + " greedy lanes never raise landed cost");
    });
    assert.ok(lanes.filter((l) => l.largest).length <= 1);
  });
});

test("lanes: accepted greedy moves add up to the lane saving, and the roadmap reproduces it", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  ["battery", "powertrain", "adas"].forEach((sys) => {
    strat.lanes(st, sys, { base }).filter((l) => ["near", "friend", "local"].includes(l.id)).forEach((l) => {
      l.moves.forEach((m) => assert.ok(m.programSaving > 0, "each accepted move saves"));
      near(l.moves.reduce((s, m) => s + m.programSaving, 0), l.deltaLanded, 0.05, sys + "/" + l.id);
      near(l.rm.steps.reduce((s, x) => s + x.landedDelta, 0), l.deltaLanded, 0.05, sys + "/" + l.id + " roadmap");
      assert.equal(l.rm.steps.length, 3);
    });
  });
});

test("roadmap: horizons follow lead times (≤6 months, ≤18 months, beyond)", () => {
  assert.equal(strat.horizonOf(6).id, "h1");
  assert.equal(strat.horizonOf(7).id, "h2");
  assert.equal(strat.horizonOf(18).id, "h2");
  assert.equal(strat.horizonOf(24).id, "h3");
  assert.ok(strat.leadMonths("Cells", "localize") > strat.leadMonths("Cells", "resource"));
  assert.ok(strat.leadMonths("No such subsystem", "resource") > 0);
});

test("best mix is phased: re-source first, localize only what still carries duty", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  const best = strat.lanes(st, "powertrain", { base }).find((l) => l.id === "best");
  const stage1 = best.moves.filter((m) => !m.stage), stage2 = best.moves.filter((m) => m.stage === 2);
  assert.ok(stage1.length > 0);
  stage1.forEach((m) => assert.notEqual(eng.territoryOf(m.to), eng.territoryOf(st.program.assembly)));
  stage2.forEach((m) => assert.equal(m.to, st.program.assembly));
  // A part re-sourced abroad and then localized is reported once, from its original source, and the moves still add up.
  ["battery", "powertrain", "thermal"].forEach((sys) => {
    const b = strat.lanes(st, sys, { base }).find((l) => l.id === "best");
    const ids = b.moves.map((m) => m.lineId);
    assert.equal(new Set(ids).size, ids.length, sys + ": no part appears twice");
    b.moves.forEach((m) => assert.equal(m.from, base.lines.find((x) => x.line.id === m.lineId).origin, sys + ": move starts at today's origin"));
    near(b.moves.reduce((a, m) => a + m.programSaving, 0), b.deltaLanded, 0.05, sys + ": move savings add up to the lane");
  });
});

test("complete units: content test, value-add credit and the USMCA labour-value effect", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  const opts = strat.completeOptions(st, "battery", { base, countries: ["MX", "CA", "CN"], builds: ["regional"] });
  const mx = opts.find((o) => o.X === "MX"), ca = opts.find((o) => o.X === "CA"), cn = opts.find((o) => o.X === "CN");
  assert.ok(mx.u.test && mx.u.test.agreement === "USMCA" && mx.u.test.met, "a regionally built Mexican pack passes the content test");
  assert.equal(cn.u.test, null, "no agreement between China and the US");
  assert.ok(cn.unitRate > 40, "a Chinese pack carries MFN + 232 + 301");
  near(mx.sc.conversion_cost, base.conversion - mx.u.valueAdd, 0.01, "in-house assembly labour is credited");
  const removed = mx.sc.replace.remove;
  assert.ok(removed.length >= 6 && removed.every((id) => st.bom.find((l) => l.id === id).system === "battery"));
  assert.ok(!removed.includes(st.bom.find((l) => l.lib === "BAT-12V").id), "the 12 V battery is not part of the pack");
  // Moving the pack's value to Mexico (not high-wage) costs the vehicle its USMCA labour-value content.
  assert.ok(mx.marketEffects.some((e) => e.failing.some((f) => /Labour value/.test(f.label))));
  assert.ok(ca.deltaLanded > mx.deltaLanded);
});

test("plans: subassembly origins and a bought-in unit become one scenario", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  const p = strat.planScenario(st, "battery", { where: { BMS: "MX" } }, { base });
  const bms = st.bom.filter((l) => l.system === "battery" && l.subsystem === "BMS").map((l) => l.id);
  assert.deepEqual(Object.keys(p.sc.lineOrigin).sort(), bms.slice().sort());
  const r = eng.runProgram(st, p.sc);
  assert.ok(r.summary.tariffPerVehicle < base.summary.tariffPerVehicle);
  const p2 = strat.planScenario(st, "battery", { where: { BMS: "MX" }, unit: { X: "KR", build: "regional" } }, { base, premium: 10 });
  assert.equal(Object.keys(p2.sc.lineOrigin).length, 0, "where-choices inside the unit are ignored");
  assert.equal(p2.moves.length, 1);
  const r2 = eng.runProgram(st, p2.sc);
  assert.ok(r2.lines.some((x) => x.line.unit === "CU-PACK" && x.origin === "KR"));
  assert.ok(!r2.lines.some((x) => bms.includes(x.line.id)));
});

test("a price premium never makes a lane look better", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  const at0 = strat.lanes(st, "charging", { base }).find((l) => l.id === "best");
  const at20 = strat.lanes(st, "charging", { base, premium: 20 }).find((l) => l.id === "best");
  assert.ok(at20.deltaLanded <= at0.deltaLanded + 0.01);
});

test("where options rank countries for one subassembly and mark today's source", () => {
  const st = eng.defaultState(), base = eng.runProgram(st);
  const opts = strat.whereOptions(st, base, "battery", "BMS", 0);
  assert.ok(opts.length > 5);
  for (let i = 1; i < opts.length; i++) assert.ok(opts[i].landed >= opts[i - 1].landed);
  const cn = opts.find((o) => o.origin === "CN");
  assert.ok(cn.today === false || cn.deltaTariff === 0);
  assert.ok(opts[0].tariff <= cn.tariff);
});

test("complete units: only countries whose part tariffs are in the data can build one", () => {
  const st = eng.defaultState(), ok = eng.assemblyCountries().map((c) => c.code);
  let n = 0;
  SYSTEMS.forEach((sys) => strat.completeOptions(st, sys).forEach((x) => { n++; assert.ok(ok.includes(x.X), sys + ": a missing tariff would count as 0% in " + x.X); }));
  assert.ok(n > 10, "some options were checked");
});
