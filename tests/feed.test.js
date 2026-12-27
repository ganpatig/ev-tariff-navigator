// The daily reading behind the update button (scripts/check_hts.js --feed, after python -m evtariff.feed). Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { feed, markdown, layout } = require("../scripts/check_hts.js");
const H = require("../app/js/hts.js");

const root = path.join(__dirname, "..", "data", "snapshots");
const latest = process.env.EVTN_LATEST || JSON.parse(fs.readFileSync(path.join(root, "index.json"), "utf8")).latest;
const SNAP = JSON.parse(fs.readFileSync(path.join(root, latest, "snapshot.json"), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const read = (snap) => snap.sources.find((s) => s.id === "SRC-USITC-HTS").retrieved;

/* A feed folder as evtariff.feed leaves it. */
function folder(t, readAt, rows) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "evtn-feed-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "snapshot.json"), JSON.stringify(SNAP));
  fs.writeFileSync(path.join(dir, "latest.json"), JSON.stringify({ format: 1, made_at: "2026-12-30T10:41:00Z", sources: [], errors: [] }));
  if (rows) fs.writeFileSync(path.join(dir, "hts.json"), JSON.stringify({ release: "2026 HTS Revision 99", read_at: readAt, complete: true, rows }));
  return dir;
}
const ROWS = [
  { htsno: "8544", general: "", description: "Insulated wire" }, { htsno: "8544.30.00", general: "4.5%", description: "Wiring sets" }, { htsno: "8544.30.00.00", general: "", description: "Wiring sets" },
  { htsno: "0101.21.00", general: "Free", description: "Horses" },
  { htsno: "9903.94.05", general: "The duty provided in the applicable subheading + 20%", description: "Parts of passenger vehicles" }];

test("the feed takes over the plain figures and says what file to expect", (t) => {
  const dir = folder(t, "2026-12-30T10:41:00Z", ROWS), l = feed(dir), body = fs.readFileSync(path.join(dir, "snapshot.json"));
  const snap = JSON.parse(body), rate = (s) => s.hs_catalog.find((r) => r.code === "8544.30.0000").rates.US;
  assert.equal(l.snapshot.sha256, crypto.createHash("sha256").update(body).digest("hex"));
  assert.equal(l.snapshot.bytes, body.length);
  assert.deepEqual([l.snapshot.schema_version, l.snapshot.pulled_at], [SNAP.meta.schema_version, "2026-12-30"]);
  assert.equal(rate(snap), 4.5);
  assert.equal(snap.measures.measures.find((m) => m.id === "US-232-AUTO-PARTS").rate, 20);
  assert.equal(snap.meta.hts.release, "2026 HTS Revision 99");
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, "latest.json"), "utf8")), l);
  assert.ok(!JSON.parse(fs.readFileSync(path.join(dir, "hts.json"), "utf8")).rows.some((r) => r.htsno === "0101.21.00"), "only the headings in use are kept");
});

test("an older schedule does not undo later normal rates", (t) => {
  const day = new Date(Date.parse(read(SNAP)) - 864e5).toISOString();
  const dir = folder(t, day, ROWS), l = feed(dir), snap = JSON.parse(fs.readFileSync(path.join(dir, "snapshot.json"), "utf8"));
  const at = (s) => s.hs_catalog.find((r) => r.code === "8544.30.0000").rates.US;
  assert.equal(at(snap), at(SNAP));
  assert.equal(l.hts.changes, 1, "the extra duty is still compared");
});

test("a feed without a US schedule is still complete", (t) => {
  const dir = folder(t), l = feed(dir);
  assert.equal(l.hts, undefined);
  assert.equal(l.snapshot.id, SNAP.meta.snapshot_id);
});

test("the text for a reviewer names the file, the figure and what to read", () => {
  const sched = { release: "2026 HTS Revision 99", read_at: "2026-12-30T10:41:00Z", rows: ROWS.concat({ htsno: "9903.94.99", general: "Free", description: "Batteries | of | electric vehicles" }) };
  const md = markdown(H.check(SNAP, sched), sched, SNAP);
  assert.match(md, /\| 9903\.94\.05 \| US-232-AUTO-PARTS \| rate \| \+25% \| \+20% \|/);
  assert.match(md, /\| 8544\.30\.0000 .* \| 5 \| 4\.5 \|/);
  assert.match(md, /New heading 9903\.94\.99: 0% in total\*\*: Batteries \/ of \/ electric vehicles/);
  const same = { release: "", read_at: "", rows: [{ htsno: "8544.30.00", general: "5%" }, ROWS[2]] };
  assert.match(markdown(H.check(SNAP, same), same, SNAP), /Nothing differs\./);
});

test("the record of a reviewed schedule keeps its layout", () => {
  const p = path.join(__dirname, "..", "data", "curated", "hts_reviewed.json"), txt = fs.readFileSync(p, "utf8").replace(/\r\n/g, "\n"), rec = clone(JSON.parse(txt));
  assert.equal(layout(rec), txt);
});
