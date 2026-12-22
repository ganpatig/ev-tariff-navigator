// Engine regression tests. Run: npm test  (node --test tests/*.test.js)
// Each expected rate is derived by hand from the curated data and the stacking rules in measures.json.
const test = require("node:test");
const assert = require("node:assert/strict");
const TE = require("../app/js/engine.js");
const snap = require("./pin.js");
const eng = TE.create(snap);

function rate(o) {
  return eng.partImport(Object.assign({ price: 100, qty: 1, incoterm: "FCA", mode: "ocean" }, o));
}
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test("US: China EV cells stack MFN + 232 parts + 301 and drop the forced-labor 301", () => {
  const r = rate({ hs: "8507.60.0010", origin: "CN", assembly: "US" });
  near(r.totalRate, 3.4 + 25 + 25);
  assert.deepEqual(r.layers.map((l) => l.id).sort(), ["US-232-AUTO-PARTS", "US-301-CN"]);
  assert.ok(r.dropped.some((d) => d.id === "US-FL301" && /excluded/.test(d.reason)));
});

test("US: Korea, Japan and EU parts on the 232 list are capped at 15% all-in", () => {
  near(rate({ hs: "8507.60.0010", origin: "KR", assembly: "US" }).totalRate, 15);
  near(rate({ hs: "8507.60.0010", origin: "JP", assembly: "US" }).totalRate, 15);
  near(rate({ hs: "8507.60.0010", origin: "PL", assembly: "US" }).totalRate, 15);
  assert.equal(rate({ hs: "8507.60.0010", origin: "KR", assembly: "US" }).pref, "KORUS");
});

test("US: USMCA-qualifying parts are exempt from 232 and forced-labor 301; claim off removes the exemption", () => {
  const r = rate({ hs: "8507.60.0010", origin: "MX", assembly: "US" });
  near(r.totalRate, 0);
  assert.equal(r.pref, "USMCA");
  const n = rate({ hs: "8507.60.0010", origin: "MX", assembly: "US", claimPref: false });
  near(n.totalRate, 3.4 + 25);
});

test("US: China parts off the 232 lists get 301 + forced-labor 301, except lines exempt from the latter", () => {
  near(rate({ hs: "8504.40.9578", origin: "CN", assembly: "US" }).totalRate, 0 + 25 + 12.5);   // traction inverter
  near(rate({ hs: "3926.90.9989", origin: "CN", assembly: "US" }).totalRate, 5.3 + 7.5 + 12.5); // list 4A: 7.5%
  const magnet = rate({ hs: "8505.11.0070", origin: "CN", assembly: "US" });
  near(magnet.totalRate, 2.1 + 25);                                                              // on the exemption list
  assert.ok(magnet.dropped.some((d) => d.id === "US-FL301"));
});

test("US: EU forced-labor 301 is capped at 10% including MFN", () => {
  near(rate({ hs: "8504.40.9578", origin: "DE", assembly: "US" }).totalRate, 10);
  near(rate({ hs: "3926.90.9989", origin: "DE", assembly: "US" }).totalRate, 5.3 + 4.7); // MFN 5.3% -> 4.7% top-up
});

test("US: metals 232 replaces forced-labor 301; AD order stacks on bearings", () => {
  near(rate({ hs: "7318.15.8085", origin: "CN", assembly: "US" }).totalRate, 8.5 + 50 + 25);
  near(rate({ hs: "8482.20.0000", origin: "CN", assembly: "US" }).totalRate, 5.8 + 25 + 25 + 92.84);
});

test("US: metals pay 50% in full, 25% on goods made of them, or 15% in total; USMCA does not lift the 50%", () => {
  near(rate({ hs: "7318.15.8085", origin: "MX", assembly: "US" }).totalRate, 50);           // steel bolt under USMCA
  near(rate({ hs: "8501.53.8040", origin: "GB", assembly: "US" }).totalRate, 2.8 + 25);     // motor on the derivative list
  near(rate({ hs: "8516.29.0090", origin: "GB", assembly: "US" }).totalRate, 15);           // heater: 15% including MFN
  near(rate({ hs: "8516.29.0090", origin: "CN", assembly: "US" }).totalRate, 15 + 25);      // plus China's 301
});

test("US: a carmaker can bring some metal parts in at the car-part rate instead (option)", () => {
  const off = Object.assign(eng.defaultOptions(), { us_auto_cert: false });
  const motor = { hs: "8501.53.8040", assembly: "US" };
  near(rate({ ...motor, origin: "DE" }).totalRate, 15);
  near(rate({ ...motor, origin: "MX" }).totalRate, 0);
  near(rate({ ...motor, origin: "DE", options: off }).totalRate, 2.8 + 25);
  near(rate({ ...motor, origin: "MX", options: off }).totalRate, 25);
  near(rate({ ...motor, origin: "CN" }).totalRate, 2.8 + 25 + 25);                          // no gain without a deal rate
});

test("US: Taiwan is capped at 15% in total; UK parts pay the full 25% unless they go into UK-built cars", () => {
  near(rate({ hs: "8507.60.0010", origin: "TW", assembly: "US" }).totalRate, 15);
  near(rate({ hs: "8507.60.0010", origin: "GB", assembly: "US" }).totalRate, 3.4 + 25);
});

test("US: listed Canadian goods pay 50% even with USMCA origin; Brazil pays 25% except on exempt lines", () => {
  const clip = rate({ hs: "3926.90.9989", origin: "CA", assembly: "US" });
  near(clip.totalRate, 50);
  assert.equal(clip.pref, "USMCA");
  near(rate({ hs: "8507.60.0010", origin: "CA", assembly: "US" }).totalRate, 0);            // not on that list
  near(rate({ hs: "3926.90.9989", origin: "BR", assembly: "US" }).totalRate, 5.3 + 12.5 + 25);
  near(rate({ hs: "8505.11.0070", origin: "BR", assembly: "US" }).totalRate, 2.1);          // exempt from both
});

test("Canada: parts for building cars enter duty-free, tyres do not, and surtaxes still apply (option)", () => {
  const off = Object.assign(eng.defaultOptions(), { ca_oem_parts: false });
  const seat = rate({ hs: "9401.20.0000", origin: "CN", assembly: "CA" });
  near(seat.totalRate, 0);
  assert.match(seat.base.label, /9958\.00\.00/);
  near(rate({ hs: "9401.20.0000", origin: "CN", assembly: "CA", options: off }).totalRate, 6);
  near(rate({ hs: "4011.10.1070", origin: "CN", assembly: "CA" }).totalRate, 7);
  near(rate({ hs: "7318.15.8085", origin: "CN", assembly: "CA" }).totalRate, 25);           // steel surtax on China
});

test("EU: anti-dumping on Chinese fasteners and wheels; CBAM on steel", () => {
  const f = rate({ hs: "7318.15.8082", origin: "CN", assembly: "DE" });
  assert.ok(f.layers.some((l) => l.id === "EU-AD-FASTENERS-CN"));
  assert.ok(f.layers.some((l) => l.id === "EU-CBAM"));
  near(rate({ hs: "8708.70.4560", origin: "CN", assembly: "DE" }).totalRate, 3 + 22.3);
  near(rate({ hs: "8528.59.3300", origin: "CN", assembly: "DE" }).totalRate, 14);
  near(rate({ hs: "8524.11.0000", origin: "CN", assembly: "DE" }).totalRate, 0);
});

test("EU: same customs territory has no duty; FTA partner parts are preferential", () => {
  const r = rate({ hs: "8507.60.0010", origin: "PL", assembly: "DE" });
  assert.equal(r.domestic, true);
  near(r.totalRate, 0);
  assert.equal(rate({ hs: "8507.60.0010", origin: "KR", assembly: "DE" }).pref, "EU-KR-FTA");
  assert.equal(rate({ hs: "8507.60.0010", origin: "US", assembly: "DE" }).pref, "EU-US-2026");
});

test("UK rates come from the UK tariff: cars and parts for car assembly at their own lines", () => {
  const screen = eng.catalog["8528.59.3350"];
  assert.match(screen.basis.UK, /live/);
  near(rate({ hs: "8528.59.3350", origin: "CN", assembly: "UK" }).totalRate, screen.rates.UK);
  assert.ok(screen.uk_codes.length > 0);
});

test("Incoterms: DDP landed cost equals the contract price; FOB vs CIF valuation", () => {
  const ddp = eng.partImport({ hs: "8507.60.0010", origin: "CN", assembly: "US", price: 1000, qty: 1, incoterm: "DDP", mode: "ocean" });
  near(ddp.unit.landed, 1000, 0.001);
  assert.match(ddp.riskBearer, /Supplier/);
  const us = eng.partImport({ hs: "8708.29.5160", origin: "JP", assembly: "US", price: 1000, qty: 1, incoterm: "FCA", mode: "ocean" });
  near(us.unit.customsValue, 1000, 0.001);
  const eu = eng.partImport({ hs: "8708.29.5160", origin: "JP", assembly: "DE", price: 1000, qty: 1, incoterm: "FCA", mode: "ocean", claimPref: false });
  assert.ok(eu.unit.customsValue > 1000);
});

function program(assembly, markets, patch) {
  const st = eng.defaultState();
  st.program.assembly = assembly;
  st.bom = eng.remapOrigins(st.bom, assembly);
  st.program.markets = markets.map((c) => ({ code: c, units: 1000 }));
  if (patch) patch(st);
  return eng.runProgram(st);
}
const market = (r, c) => r.markets.find((m) => m.code === c);

test("Vehicles: China-built BEV – EU CVD by OEM, Canada surtax quota, US blocked", () => {
  const r = program("CN", ["EU", "CA", "US", "TR"], (st) => (st.program.vehicle.oem = "BYD"));
  near(market(r, "EU").vehicle.totalRate, 10 + 17);
  near(market(r, "CA").vehicle.totalRate, 106.1);
  assert.equal(market(r, "US").blocked, true);
  near(market(r, "US").vehicle.totalRate, 2.5 + 25 + 100);
  const tr = market(r, "TR").vehicle.layers.find((l) => l.id === "TR-ADD-EV");
  assert.ok(tr.amount >= 8500);
  const q = program("CN", ["CA"], (st) => (st.program.options.ca_cn_quota_in = true));
  near(market(q, "CA").vehicle.totalRate, 6.1);
});

test("Vehicles: EU-built car into the US pays 15% all-in; UK quota toggle", () => {
  near(market(program("DE", ["US"]), "US").vehicle.totalRate, 15);
  near(market(program("UK", ["US"]), "US").vehicle.totalRate, 10);
  near(market(program("UK", ["US"], (st) => (st.program.options.uk_quota_in = false)), "US").vehicle.totalRate, 27.5);
});

test("Vehicles: TCA 2027 battery rule fails with Chinese cells, passes with EU cells", () => {
  const ok = market(program("DE", ["UK"]), "UK");
  assert.equal(ok.vehicle.pref, "EU-UK-TCA");
  const bad = market(program("DE", ["UK"], (st) => st.bom.forEach((l) => { if (l.lib === "BAT-CELL") l.origin = "CN"; })), "UK");
  assert.equal(bad.vehicle.pref, null);
  near(bad.vehicle.totalRate, 10);
  const r = bad.vehicle.roo.find((x) => x.agreement === "EU-UK-TCA");
  assert.ok(r.metrics.some((m) => /Battery/.test(m.label) && !m.ok));
});

test("Vehicles: USMCA – US-built default qualifies; Canada counter-tariff hits non-CA/MX content only", () => {
  const r = program("US", ["CA", "MX"]);
  const ca = market(r, "CA");
  assert.equal(ca.vehicle.pref, "USMCA");
  const L = ca.vehicle.layers.find((l) => l.id === "CA-COUNTER-US-VEH");
  assert.ok(L.baseShare > 0 && L.baseShare < 1);
  near(market(r, "MX").vehicle.tariff, 0);
});

test("Vehicles: Korean light trucks keep the US 25% chicken tax (KORUS exclusion)", () => {
  const r = program("KR", ["US"], (st) => (st.program.vehicle.vclass = "light_truck"));
  near(market(r, "US").vehicle.totalRate, 25);
});

test("Program: 232 offset caps at 3.75% of MSRP and only for US assembly", () => {
  const r = program("US", ["US"], (st) => st.bom.forEach((l) => { if (l.system === "battery") l.origin = "CN"; }));
  assert.ok(r.offset > 0 && r.offset <= 0.0375 * r.program.vehicle.msrp + 1e-6);
  assert.equal(program("MX", ["MX"]).offset, 0);
});

test("What-if shocks add a hypothetical layer", () => {
  const st = eng.defaultState();
  const base = eng.runProgram(st).summary.tariffPerVehicle;
  st.shocks = [{ id: "t1", label: "25% on all imported parts", dest: "US", origins: ["*"], scope: "part", rate: 25 }];
  const r = eng.runProgram(st);
  assert.ok(r.summary.tariffPerVehicle > base);
  assert.ok(r.lines.some((x) => x.imp.layers.some((l) => l.category === "hypothetical")));
});

test("Comparisons and break-even run and rank", () => {
  const st = eng.defaultState();
  const co = eng.compareOrigins(st, "BAT-CELL");
  assert.ok(co.length > 20);
  const ca = eng.compareAssembly(st);
  assert.equal(ca[ca.length - 1].assembly, "CN"); // blocked sorts last
  const be = eng.breakEven(st, "BAT-CELL", "CN");
  assert.ok(be.price > 0 && be.price < 6900);
  const op = eng.opportunities(st);
  assert.ok(op.length > 0 && op[0].bestAnnual >= op[op.length - 1].bestAnnual);
});

test("Every layer cites at least one known source", () => {
  const r = program("CN", ["EU", "CA", "US", "TR", "MX", "UK", "AU", "IN", "BR", "CH"], (st) => (st.program.vehicle.oem = "SAIC"));
  const all = [];
  r.lines.forEach((x) => all.push(...x.imp.layers));
  r.markets.forEach((m) => all.push(...m.vehicle.layers));
  all.forEach((L) => {
    assert.ok(L.sources.length > 0, L.id);
    L.sources.forEach((s) => assert.ok(eng.sources[s], s));
  });
});
