// The names companies use (data/curated/part_names.csv) and parts-list descriptions, on the newest snapshot. Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Worker, isMainThread, parentPort, workerData } = require("node:worker_threads");
const TE = require("../app/js/engine.js");
const FD = require("../app/js/finder.js");

const root = path.join(__dirname, "..");
const index = JSON.parse(fs.readFileSync(path.join(root, "data/snapshots/index.json"), "utf8"));
const snap = JSON.parse(fs.readFileSync(path.join(root, "data/snapshots", process.env.EVTN_LATEST || index.latest, "snapshot.json"), "utf8"));
const eng = TE.create(snap), fd = FD.create(eng);
const parts = ["component", "library"];

// Every name a part has: its own, the usual other ones, trade and brand names, and what single companies call it.
function allNames() {
  const list = [];
  fd.items.filter((it) => it.kind !== "line").forEach((it) => {
    [it.name].concat(it.aka, it.names, it.brands, it.by.map((b) => b.name)).forEach((n) => list.push([it.id, n]));
  });
  return list;
}

if (!isMainThread) {
  const bad = [];
  allNames().forEach(([id, name], i) => {
    if (i % workerData.of !== workerData.part) return;
    const pos = fd.search(name, { kinds: parts }).findIndex((m) => m.item.id === id);
    if (pos < 0 || pos > 2) bad.push(`${id} by "${name}" at ${pos}`);
  });
  parentPort.postMessage(bad);
} else {
  test("every part is found by every one of its names", async () => {
    assert.ok(allNames().length > 12000, "names: " + allNames().length);
    const of = Math.max(2, Math.min(8, os.availableParallelism ? os.availableParallelism() : 4));
    const bad = await Promise.all(Array.from({ length: of }, (_, part) => new Promise((ok, no) => {
      const w = new Worker(__filename, { workerData: { part, of } });
      w.on("message", ok); w.on("error", no);
    })));
    assert.deepEqual(bad.flat(), []);
  });

  test("parts-list descriptions in the style of different companies find the right part", () => {
    const rows = fs.readFileSync(path.join(__dirname, "fixtures/parts_list_descriptions.txt"), "utf8").split(/\r?\n/)
      .filter((l) => l && l[0] !== "#").map((l) => l.split(" | "));
    assert.ok(rows.length > 370, "descriptions: " + rows.length);
    const first = [], three = [];
    rows.forEach(([q, ids]) => {
      const want = ids.split(" ");
      want.forEach((id) => assert.ok(eng.compById[id] || eng.libById[id], "a real part: " + id));
      const pos = fd.search(q, { kinds: parts }).findIndex((m) => want.includes(m.item.id));
      if (pos !== 0) first.push(q);
      if (pos < 0 || pos > 2) three.push(q);
    });
    assert.ok(first.length <= rows.length * 0.05, `right first for at least 95%; not for ${first.length}: ${first.join("; ")}`);
    assert.ok(three.length <= rows.length * 0.01, `in the first three for at least 99%; not for ${three.length}: ${three.join("; ")}`);
  });

  test("what one company calls a part: found by it, shown with the company and the page it is from", () => {
    const top = (q) => fd.search(q)[0];
    [["Ford BECM", "BAT-BMS", "ford"], ["GM K16", "BAT-BMS", "gm"], ["J840", "BAT-BMS", "volkswagen"], ["Bosch iBooster", "C-ELECTRO-MECHANICAL-BRAKE-B", "Bosch"]].forEach(([q, id, who]) => {
      const m = top(q);
      assert.equal(m.item.id, id, q);
      assert.ok(m.who.includes(who), q + " is used at " + m.who);
    });
    assert.match(top("Ford BECM").why, /^called Battery Energy Control Module \(BECM\) at Ford$/);
    const tesla = fd.search("Tesla");
    assert.ok(tesla.length >= 20 && tesla.every((m) => m.item.by.some((b) => b.who === "tesla")), "a company alone lists the parts it has a name for");
    assert.equal(top("chevrolet battery disconnect unit").item.id, "BAT-BDU", "a brand counts as its company");
    fd.items.forEach((it) => (it.by || []).forEach((b) => {
      assert.match(b.url, /^https:\/\//, it.id + " " + b.name);
      assert.ok(fd.companyName(b.who).length > 1);
    }));
  });

  test("the same word written differently is the same word", () => {
    const id = (q) => fd.search(q)[0].item.id;
    [["O-ring", "o ring", "oring"], ["e-motor", "E motor", "emotor"], ["A/C compressor", "AC compressor", "a.c. compressor"], ["12 V battery", "12v battery", "12-volt battery"],
      ["head lamp", "HEADLAMP", "headlamps"], ["immobilizer", "immobiliser"], ["brake disk", "brake disc"], ["air bag control unit", "airbag control unit"]].forEach((set) => {
      assert.equal(new Set(set.map(id)).size, 1, set.map((q) => q + " -> " + id(q)).join(", "));
    });
    assert.equal(id("SEAL, O-RING 12X2 EPDM"), "C-ORING");
    assert.equal(id("1.4301"), "C-STAINLESS-STEEL-SHEET", "a steel grade is not a tariff code");
  });

  test("sides, sizes and 'assembly' do not decide which part it is, but front and rear do", () => {
    const id = (q) => fd.search(q, { kinds: parts })[0].item.id;
    assert.equal(id("CALIPER ASSY-FR BRAKE, LH"), "C-CALIPER");
    assert.equal(id("CROSSMEMBER COMPL-FR"), "C-FRONT-SUBFRAME");
    assert.equal(id("CROSSMEMBER SUB-ASSY, REAR SUSPENSION"), "C-REAR-SUBFRAME");
    assert.equal(id("BOLT, HEX FLANGE M8X25"), "C-BOLT-CAP");
    ["Widget 9000", "engineering fee", "freight"].forEach((q) => assert.equal(fd.search(q, { kinds: parts }).closest, true, q));
  });
}
