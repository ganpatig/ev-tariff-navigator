// Checks on the newest snapshot (data/snapshots/index.json "latest"). Run: npm test
// engine.test.js and strategy.test.js hold hand-derived rates and are pinned to a fixed snapshot, because a live pull can
// move any rate. These tests check what must hold for every new snapshot whatever its rates: the app ships it, every code
// the app offers resolves, retired codes still resolve, and lines pulled live from an official API are labelled that way.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const TE = require("../app/js/engine.js");

const root = path.join(__dirname, "..");
const index = JSON.parse(fs.readFileSync(path.join(root, "data/snapshots/index.json"), "utf8"));
const snap = JSON.parse(fs.readFileSync(path.join(root, "data/snapshots", index.latest, "snapshot.json"), "utf8"));
const eng = TE.create(snap);
const CODE = /\b\d{4}\.\d{2}\.\d{4}\b/g;

test("the app ships the latest snapshot", () => {
  const js = fs.readFileSync(path.join(root, "app/js/data/snapshot.js"), "utf8");
  const start = js.indexOf("window.EVTN_SNAPSHOT = ");
  assert.ok(start >= 0, "app/js/data/snapshot.js does not set window.EVTN_SNAPSHOT");
  const shipped = JSON.parse(js.slice(start + "window.EVTN_SNAPSHOT = ".length).trim().replace(/;$/, ""));
  assert.equal(shipped.meta.snapshot_id, index.latest);
  assert.equal(shipped.meta.snapshot_hash, snap.meta.snapshot_hash);
});

test("the default program runs on the latest snapshot", () => {
  const r = eng.runProgram(eng.defaultState());
  assert.ok(r.lines.length > 50, "default BOM has " + r.lines.length + " lines");
  for (const k of ["tariffPerVehicle", "landedPerVehicle", "annualTariff"]) {
    assert.ok(Number.isFinite(r.summary[k]) && r.summary[k] > 0, k + " = " + r.summary[k]);
  }
  for (const m of r.markets) assert.ok(Number.isFinite(m.tariff) && m.tariff >= 0, m.code + " tariff = " + m.tariff);
});

test("every code in the parts library, roadmap and sample files is a current catalog line", () => {
  const current = new Set(snap.hs_catalog.map((r) => r.code));
  const seen = [];
  snap.library.forEach((p) => seen.push([p.hs_code, "library " + p.id]));
  (JSON.stringify(snap.roadmap).match(CODE) || []).forEach((c) => seen.push([c, "roadmap"]));
  for (const f of ["data/samples/sample_bom.csv", "data/samples/saved-bom-bev-crossover-us.json"]) {
    (fs.readFileSync(path.join(root, f), "utf8").match(CODE) || []).forEach((c) => seen.push([c, f]));
  }
  assert.ok(seen.length > 100);
  const missing = seen.filter(([c]) => !current.has(c)).map(([c, where]) => c + " (" + where + ")");
  assert.deepEqual(missing, []);
});

test("retired codes resolve to their replacement, so saved BOMs and old CSVs still load", () => {
  const changes = snap.hs_code_changes || [];
  assert.ok(changes.length > 0, "the latest snapshot lists no code changes");
  for (const c of changes) {
    assert.equal(eng.currentCode(c.old), c.new);
    assert.equal(eng.catalog[c.old], eng.catalog[c.new], c.old + " does not share the row of " + c.new);
    assert.ok(!snap.hs_catalog.some((r) => r.code === c.old), c.old + " is still a catalog line");
    assert.ok(eng.searchHS(c.old).some((r) => r.code === c.new), "searching " + c.old + " does not find " + c.new);
    assert.ok(eng.retiredCodes(c.new).some((x) => x.old === c.old));
  }
  assert.equal(eng.currentCode("8507.60.0010"), "8507.60.0010");
  // A line typed with a retired code is priced exactly as the current code.
  const old = eng.partImport({ hs: "8708.50.1100", origin: "DE", assembly: "US", price: 100, qty: 1, incoterm: "FCA", mode: "ocean" });
  const cur = eng.partImport({ hs: "8708.50.5110", origin: "DE", assembly: "US", price: 100, qty: 1, incoterm: "FCA", mode: "ocean" });
  assert.equal(old.totalRate, cur.totalRate);
  assert.equal(old.base.rate, cur.base.rate);
});

test("lines pulled live from an official source carry their basis and confidence", () => {
  const refresh = snap.meta.refresh;
  if (!refresh) return; // an offline build from curated data only
  assert.equal(snap.meta.mode, "live-refresh");
  const assembly = { US: "US", UK: "UK", EU: "DE", CA: "CA", MX: "MX", JP: "JP", CN: "CN" };
  // Read from the US, UK and EU tariff services and from the national schedules of Canada, Mexico, Japan and China.
  // Where the national lines under one subheading differ, the rate is their average and is shown as an estimate.
  const LIVE = /^(official-live(-enduse)?|official-national|derived-live-avg|derived-national-avg)$/;
  for (const [terr, n] of Object.entries(refresh.live_lines)) {
    const live = snap.hs_catalog.filter((r) => LIVE.test(r.basis[terr] || ""));
    assert.equal(live.length, n, terr + ": meta says " + n + " live lines, the catalog has " + live.length);
    assert.ok(assembly[terr], "no assembly country mapped for " + terr);
    for (const r of live) {
      const origin = terr === "EU" || terr === "TR" ? "BR" : "DE";  // an origin outside the importing customs territory
      const options = Object.assign(eng.defaultOptions(), { ca_oem_parts: false });  // the general rate, not the carmaker relief
      const imp = eng.partImport({ hs: r.code, origin: origin, assembly: assembly[terr], price: 100, qty: 1, incoterm: "FCA", mode: "ocean", claimPref: false, options });
      assert.equal(imp.base.id, "MFN", r.code + " to " + terr);
      assert.equal(imp.base.rate, r.rates[terr], r.code + " to " + terr);
      const want = /^official/.test(r.basis[terr]) ? "official" : "estimate";
      assert.equal(imp.base.conf, want, r.code + " to " + terr + " shows " + imp.base.conf);
      assert.equal(imp.base.basis, r.basis[terr]);
    }
  }
});

test("the open edition: official national schedules only, two standard-rate estimates, no gaps that look like 0%", () => {
  assert.equal(snap.meta.edition, "open");
  const rates = (t) => snap.hs_catalog.map((r) => r.rates[t]);
  for (const t of ["US", "UK", "EU", "TR", "CA", "MX", "JP", "CN", "SA", "KR"]) assert.ok(rates(t).every((x) => typeof x === "number"), t);
  for (const t of ["SA", "KR"]) assert.ok(snap.hs_catalog.every((r) => r.basis[t] === "derived-standard"), t + " is an estimate");
  const plants = eng.assemblyCountries().map((c) => c.code);
  for (const t of ["IN", "MA", "TH"]) {
    assert.ok(rates(t).every((x) => typeof x !== "number"), t + " has no part rates");
    assert.ok(!plants.includes(t), t + " cannot be a plant country without them");
    assert.ok(eng.countries[t].roles.includes("origin"), t + " stays a supplier country");
  }
  assert.ok(!/WITS|TRAINS/.test(JSON.stringify(snap)), "no figure or citation from a source that may not be passed on");
});

test("Saudi Arabia: an assembly country and a market, with a standard-rate estimate and GAFTA preference", () => {
  assert.ok(eng.assemblyCountries().some((c) => c.code === "SA"), "SA is not an assembly country");
  assert.ok(eng.marketList().some((m) => m.code === "SA"), "SA is not a sales market");
  assert.ok(snap.hs_catalog.every((r) => typeof r.rates.SA === "number"), "every catalog line has a Saudi rate");
  const into = (hs, origin, extra) => eng.partImport(Object.assign({ hs, origin, assembly: "SA", price: 100, qty: 1, incoterm: "FCA", mode: "ocean" }, extra || {}));
  // 5% into Saudi Arabia from a non-Arab origin (0% on chips), 0% from Morocco under GAFTA, 0% when made locally.
  assert.equal(into("9401.20.0000", "CN").totalRate, 5);
  assert.equal(into("9401.20.0000", "CN").base.conf, "estimate");
  assert.equal(into("8542.31.0025", "TW").totalRate, 0);
  assert.equal(into("9401.20.0000", "MA").base.agreement, "GAFTA");
  assert.equal(into("9401.20.0000", "MA").totalRate, 0);
  assert.equal(into("9401.20.0000", "SA").totalRate, 0);
  // The industrial-exemption option takes licensed inputs to 0%.
  const opts = Object.assign(eng.defaultOptions(), { sa_industrial_exemption: true });
  assert.equal(into("9401.20.0000", "CN", { options: opts }).totalRate, 0);
  // Saudi-made parts into the US: MFN plus Section 232 (auto parts) or the forced-labor 301 at 12.5%, never both.
  const seat = eng.partImport({ hs: "9401.20.0000", origin: "SA", assembly: "US", price: 100, qty: 1, incoterm: "FCA", mode: "ocean" });
  const ids = seat.layers.map((l) => l.id);
  assert.ok(!(ids.includes("US-FL301") && ids.includes("US-232-AUTO-PARTS")), ids.join(","));
  // A Saudi-assembled program runs, and the vehicle duty into Saudi Arabia from a US plant is the 5% GCC rate.
  const st = eng.defaultState();
  st.program.assembly = "SA";
  st.program.markets = [{ code: "SA", units: 1000 }, { code: "US", units: 1000 }];
  const r = eng.runProgram(st);
  assert.ok(r.lines.length > 50 && Number.isFinite(r.summary.tariffPerVehicle));
  const us = eng.defaultState();
  us.program.markets = [{ code: "SA", units: 1000 }];
  const veh = eng.runProgram(us).markets.find((m) => m.code === "SA");
  assert.equal(veh.vehicle.totalRate, 5);
});

test("each live UK rate names the UK commodity codes it was read from", () => {
  const refresh = snap.meta.refresh;
  if (!refresh || !refresh.live_lines.UK) return;
  const overlay = JSON.parse(fs.readFileSync(path.join(root, "data/curated/live_overlay.json"), "utf8"));
  if (overlay.refreshed_at !== refresh.refreshed_at) return; // a newer pull that has not been built into a snapshot yet
  const uk = Object.entries(overlay.rates).filter(([, r]) => r.UK);
  assert.equal(uk.length, refresh.connectors.uk.lines);
  for (const [code, r] of uk) {
    assert.ok(r.UK.codes.length > 0 && r.UK.codes.every((c) => /^\d{10}$/.test(c)), code + " has no 10-digit UK code");
    assert.equal(eng.catalog[code].rates.UK, r.UK.rate, code + ": snapshot and overlay disagree");
  }
});
