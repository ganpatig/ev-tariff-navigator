// "Refresh tariffs" (app/js/updates.js): what is asked, what is taken over and what the user is told. Run: npm test
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const U = require("../app/js/updates.js");
const TariffEngine = require("../app/js/engine.js");
const sourcing = require("../app/js/sourcing.js");

const root = path.join(__dirname, "..", "data", "snapshots");
const latest = process.env.EVTN_LATEST || JSON.parse(fs.readFileSync(path.join(root, "index.json"), "utf8")).latest;
const SNAP = JSON.parse(fs.readFileSync(path.join(root, latest, "snapshot.json"), "utf8"));
const clone = (x) => JSON.parse(JSON.stringify(x));
const sha = (b) => crypto.createHash("sha256").update(Buffer.from(b)).digest("hex");
const row = (s, code) => s.hs_catalog.find((r) => r.code === code);
const US = (s) => s.sources.find((x) => x.id === "SRC-USITC-HTS");
const plus = (iso, days) => new Date(Date.parse(iso) + days * 864e5).toISOString();
const LATER = plus(SNAP.meta.built_at, 3), NOW = plus(SNAP.meta.built_at, 4), HARNESS = "8544.30.0000";

/* The website's daily reading: the data in use with a change, as evtariff.feed and check_hts.js publish it. */
function feedOf(change, over) {
  const s = clone(SNAP);
  s.meta = { ...s.meta, snapshot_id: "live", built_at: LATER, pulled_at: LATER.slice(0, 10), feed: { made_at: LATER, reviewed: SNAP.meta.snapshot_id, reviewed_on: SNAP.meta.pulled_at } };
  if (change) change(s);
  const body = Buffer.from(JSON.stringify(s));
  return { body, latest: { format: 1, made_at: LATER, sources: [], errors: [], snapshot: { file: "snapshot.json", id: "live", schema_version: s.meta.schema_version, pulled_at: s.meta.pulled_at, bytes: body.length, sha256: sha(body) }, ...over } };
}
/* A fetch that answers from a table of address beginnings and remembers what was asked. */
function web(answers) {
  const asked = [];
  const fetch = async (url, opts) => {
    asked.push({ url, opts });
    const key = Object.keys(answers).find((k) => url.startsWith(k));
    const a = key && answers[key];
    if (a === undefined) throw new TypeError("Failed to fetch");
    if (typeof a === "number") return { ok: false, status: a };
    const buf = Buffer.isBuffer(a) ? a : Buffer.from(typeof a === "string" ? a : JSON.stringify(a));
    return { ok: true, status: 200, json: async () => JSON.parse(buf.toString("utf8")), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
  };
  return { fetch, asked };
}
const SITE = "https://site.example/feed/", FR = "https://www.federalregister.gov/";
const doc = (n, title, date, type) => ({ document_number: n, title, type: type || "Notice", publication_date: date, html_url: `https://www.federalregister.gov/documents/2027/01/04/${n}/x` });
const run = (answers, more) => { const w = web(answers); return U.check({ fetch: w.fetch, feed: SITE, data: SNAP, now: NOW, digest: async (b) => sha(b), ...more }).then((r) => ({ ...r, asked: w.asked })); };

test("one press downloads a newer reading, checks it and asks for the notices", async () => {
  const f = feedOf((s) => { row(s, HARNESS).rates.US = 4.5; });
  const r = await run({ [SITE + "latest.json"]: f.latest, [SITE + "snapshot.json"]: f.body, [FR]: { results: [doc("2027-1", "Adjusting Imports of Batteries", LATER.slice(0, 10), "Presidential Document")] } });
  assert.deepEqual(r.problems, []);
  assert.equal(row(r.snapshot, HARNESS).rates.US, 4.5);
  assert.equal(r.docs.length, 1);
  TariffEngine.create(r.snapshot);   // the engine takes it
});

test("only public questions leave the browser", async () => {
  const f = feedOf();
  const r = await run({ [SITE + "latest.json"]: f.latest, [SITE + "snapshot.json"]: f.body, [FR]: { results: [] } });
  assert.deepEqual([...new Set(r.asked.map((a) => new URL(a.url).origin))].sort(), ["https://site.example", "https://www.federalregister.gov"]);
  const terms = SNAP.notices.queries.map((q) => q.term).sort();
  const sent = r.asked.filter((a) => a.url.startsWith(FR)).map((a) => new URL(a.url).searchParams.get("conditions[term]")).sort();
  assert.deepEqual(sent, terms);
  for (const a of r.asked) {
    assert.equal(a.opts.credentials, "omit");
    assert.equal(a.opts.referrerPolicy, "no-referrer");
    assert.equal(a.opts.method === undefined && a.opts.body === undefined && a.opts.headers === undefined, true);
    if (a.url.startsWith(SITE)) assert.match(a.url, /\/(latest\.json\?t=\d+|snapshot\.json\?v=[0-9a-f]{12})$/);
  }
});

test("nothing is downloaded when the data in use is as new", async () => {
  const f = feedOf(), same = { ...f.latest, made_at: SNAP.meta.built_at };
  const r = await run({ [SITE + "latest.json"]: same, [FR]: { results: [] } });
  assert.equal(r.snapshot, null);
  assert.equal(r.latest.made_at, SNAP.meta.built_at);
  assert.deepEqual(r.problems, []);
  assert.ok(!r.asked.some((a) => a.url.includes("snapshot.json")));
});

test("a problem with one source is named and does not stop the other", async () => {
  const f = feedOf(), ok = { [SITE + "snapshot.json"]: f.body, [FR]: { results: [doc("1", "Implementing Duties", NOW.slice(0, 10))] } };
  const cases = [
    [{ ...ok, [SITE + "latest.json"]: undefined }, "offline"], [{ ...ok, [SITE + "latest.json"]: 404 }, "missing"], [{ ...ok, [SITE + "latest.json"]: 503 }, "server"],
    [{ ...ok, [SITE + "latest.json"]: "<html>" }, "bad"], [{ ...ok, [SITE + "latest.json"]: {} }, "bad"],
    [{ ...ok, [SITE + "latest.json"]: { ...f.latest, format: 2 } }, "newer"],
    [{ ...ok, [SITE + "latest.json"]: { ...f.latest, snapshot: { ...f.latest.snapshot, schema_version: 99 } } }, "newer"],
    [{ ...ok, [SITE + "latest.json"]: { ...f.latest, snapshot: { ...f.latest.snapshot, sha256: "0".repeat(64) } } }, "broken"]
  ];
  for (const [answers, id] of cases) {
    const r = await run(answers);
    assert.deepEqual(r.problems.map((p) => [p.what, p.id]), [["data", id]], id);
    assert.equal(r.snapshot, null, id);
    assert.equal(r.docs.length, 1, id);
  }
  const noFeed = await run(ok, { feed: "" });
  assert.deepEqual(noFeed.problems.map((p) => p.id), ["nofeed"]);
  const noNotices = await run({ [SITE + "latest.json"]: f.latest, [SITE + "snapshot.json"]: f.body });
  assert.deepEqual(noNotices.problems.map((p) => [p.what, p.id]), [["notices", "offline"]]);
  assert.ok(noNotices.snapshot);
});

test("a source that never answers does not hang the button", async () => {
  const w = web({ [FR]: { results: [] } });
  const fetch = (url, o) => (url.startsWith(SITE) ? new Promise(() => {}) : w.fetch(url, o));
  const r = await U.check({ fetch, feed: SITE, data: SNAP, now: NOW, wait: 40 });
  assert.deepEqual(r.problems.map((p) => [p.what, p.id]), [["data", "offline"]]);
});

test("without the browser's hash function the size is checked", async () => {
  const f = feedOf(), short = { ...f.latest, snapshot: { ...f.latest.snapshot, bytes: 12 } };
  assert.ok((await run({ [SITE + "latest.json"]: f.latest, [SITE + "snapshot.json"]: f.body, [FR]: { results: [] } }, { digest: null })).snapshot);
  assert.equal((await run({ [SITE + "latest.json"]: short, [SITE + "snapshot.json"]: f.body, [FR]: { results: [] } }, { digest: null })).problems[0].id, "broken");
});

test("the comparison names every kind of change in plain words", () => {
  assert.deepEqual(U.compare(SNAP, SNAP), []);
  const flipped = JSON.parse(JSON.stringify(SNAP, (k, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
  assert.deepEqual(U.compare(SNAP, flipped), [], "the order of the fields is no difference");

  const s = clone(SNAP), m = (id) => s.measures.measures.find((x) => x.id === id);
  row(s, HARNESS).rates.US = 4.5;
  row(s, HARNESS).rates.EU = 3; row(s, HARNESS).rates.TR = 3;
  m("US-232-AUTO-PARTS").by_origin.JP.rate = 10;
  m("US-338-CA").status = "suspended";
  s.vehicle_rates.rates.US.passenger = 5;
  s.agreements.agreements = s.agreements.agreements.filter((a) => a.id !== "USMCA");
  s.programs_flags.timeline.push({ date: "2027-03-01", jur: "US", event: "A new duty starts", sources: [] });
  const got = U.compare(SNAP, s), texts = got.map((x) => x.title + ": " + x.text), has = (re) => assert.ok(texts.some((t) => re.test(t)), re + "\n" + texts.join("\n"));
  has(/^8544\.30\.0000 .*: Normal rate in the United States: 5% → 4\.5%$/);
  has(/^8544\.30\.0000 .*: Normal rate in (Türkiye and the European Union|the European Union and Türkiye|European Union.*): /);
  has(/^Section 232.*\(Japan\): 15% in total → 10% in total \(heading 9903\.94\.\d\d\)$/);
  has(/^Section 338.*: Now suspended, before in force\.$/);
  has(/^Normal duty on finished vehicles in the United States: cars 2\.5% → 5%$/);
  has(/^USMCA.*: No longer in the data\.$/);
  has(/^A new duty starts: 2027-03-01$/);
  assert.deepEqual(got.filter((x) => x.group === "rate").map((x) => x.codes), [[HARNESS], [HARNESS]]);
});

test("the effect on the user's own parts comes first and in order of size", () => {
  const s = clone(SNAP), eng = [SNAP, s].map(() => null);
  s.measures.measures.find((x) => x.id === "US-232-AUTO-PARTS").rate = 40;
  [SNAP, s].forEach((d, i) => { const e = TariffEngine.create(d); eng[i] = sourcing.create(e).analyse(TariffEngine.create(SNAP).defaultState()); });
  const r = U.impact(eng[0], eng[1]);
  assert.ok(r.to > r.from && r.lines.length > 3);
  assert.ok(r.lines.every((l, i) => !i || Math.abs(r.lines[i - 1].to - r.lines[i - 1].from) >= Math.abs(l.to - l.from)));
  assert.ok(r.lines.every((l) => l.name && l.code && l.origin));
  assert.deepEqual(U.impact(eng[0], eng[0]).lines, []);
});

test("notices: new ones first, one entry for the same notice about many countries, known ones marked", () => {
  const d = clone(SNAP), on = d.meta.pulled_at, next = plus(on, 2).slice(0, 10), before = plus(on, -3).slice(0, 10);
  const long = "Notice of Determination and Request for Comments Concerning Proposed Action in the Section 301 Investigation of Acts, Policies, and Practices of ";
  const cited = d.sources.map((s) => /federalregister\.gov\/documents\/\d{4}\/\d\d\/\d\d\/([\w-]+)/.exec(s.url || "")).find(Boolean)[1];
  d.meta.refresh.federal_register = [{ document_number: "2027-7", catalog_hits: [HARNESS] }];
  const docs = [doc("2027-7", "Implementing Duties on Wiring", next), doc("a", long + "Japan", next), doc("b", long + "Vietnam", next), doc(cited, "A notice the data rests on", next),
    doc("c", "Frozen Shrimp: Preliminary Results", before), doc("d", "Adjusting Imports of Batteries", next, "Presidential Document")].map(({ html_url, ...x }) => ({ ...x, url: html_url, query: "duties" }));
  const got = U.notices(docs, d);
  assert.deepEqual(got.map((x) => x.number).slice(0, 1), ["2027-7"], "one that names tariff codes in use leads its day");
  assert.deepEqual(got.find((x) => x.number === "2027-7").codes, [HARNESS]);
  assert.deepEqual([got.find((x) => x.number === "a").more.map((x) => x.number), got.find((x) => x.number === "a").kind], [["b"], "Proposal"]);
  assert.equal(got.find((x) => x.number === "d").kind, "Order");
  assert.deepEqual(got.filter((x) => x.fresh).map((x) => x.number).sort(), ["2027-7", "a", "d"]);
  assert.equal(got.find((x) => x.number === cited).fresh, false);
  assert.equal(got[got.length - 1].number, "c");
});

test("the rules drop notices that are not about duties on car parts", () => {
  const q = (n, title, query) => ({ document_number: n, title, query });
  const got = U.sift([q("1", "Foreign-Trade Zone (FTZ) 9, Notification", "duties"), q("2", "Frozen Warmwater Shrimp From India: Final Results", "remedies"),
    q("3", "Certain Steel Wheels From China: Preliminary Determination", "remedies"), q("3", "Certain Steel Wheels From China: Preliminary Determination", "remedies"),
    q("4", "Adjusting Imports of Automobiles", "duties"), q("5", "", "duties")], SNAP.notices);
  assert.deepEqual(got.map((d) => d.document_number), ["3", "4"]);
});

const ROWS = [
  { htsno: "8544", general: "", description: "Insulated wire" }, { htsno: "8544.30.00", general: "4.5%", description: "Wiring sets" }, { htsno: "8544.30.00.00", general: "", description: "Wiring sets" },
  { htsno: "9903.94.05", general: "The duty provided in the applicable subheading + 20%", description: "Parts of passenger vehicles" }];

test("a schedule file from hts.usitc.gov updates the US figures", () => {
  const r = U.open(JSON.stringify(ROWS), SNAP, NOW);
  assert.equal(row(r.snapshot, HARNESS).rates.US, 4.5);
  assert.equal(r.snapshot.measures.measures.find((m) => m.id === "US-232-AUTO-PARTS").rate, 20);
  assert.equal(US(r.snapshot).retrieved, NOW.slice(0, 10));
  assert.deepEqual([r.snapshot.meta.pulled_at, r.snapshot.meta.file, r.snapshot.meta.feed.reviewed_on], [NOW.slice(0, 10), NOW.slice(0, 10), SNAP.meta.pulled_at]);
  assert.equal(row(SNAP, HARNESS).rates.US, 5, "the data in use is not touched");
  const refuse = (id, ...a) => assert.throws(() => U.open(...a), (e) => e.id === id, id);
  refuse("older", JSON.stringify(ROWS), SNAP, plus(US(SNAP).retrieved, -2));
  refuse("wrong", "a,b\n1,2", SNAP, NOW);
  refuse("wrong", JSON.stringify([{ code: "1" }]), SNAP, NOW);
  refuse("empty", JSON.stringify([{ htsno: "0101.21.00", general: "Free", description: "Horses" }]), SNAP, NOW);
});

test("a file newer than the website's US reading stays in use after an update", async () => {
  const own = U.open(JSON.stringify(ROWS), SNAP, NOW);
  const f = feedOf((s) => { row(s, HARNESS).rates.UK = 1.5; }), answers = { [SITE + "latest.json"]: f.latest, [SITE + "snapshot.json"]: f.body, [FR]: { results: [] } };
  const kept = await run(answers, { data: own.snapshot, sched: own.sched });
  assert.deepEqual([row(kept.snapshot, HARNESS).rates.US, row(kept.snapshot, HARNESS).rates.UK], [4.5, 1.5]);
  const later = { ...answers, [SITE + "latest.json"]: { ...f.latest, hts: { read: plus(NOW, 2).slice(0, 10) } } };
  assert.equal(row((await run(later, { data: own.snapshot, sched: own.sched })).snapshot, HARNESS).rates.US, 5, "the website read the schedule after that file was saved");
});

test("stored data is used until the app brings newer data of its own", () => {
  const mem = {}, store = { get: (k) => (mem[k] ? JSON.parse(mem[k]) : null), set: (k, v) => { mem[k] = JSON.stringify(v); return true; }, del: (k) => { delete mem[k]; } };
  const rec = { saved_at: NOW, from: "feed", snapshot: JSON.parse(feedOf().body) };
  assert.equal(U.kept(store, SNAP), null);
  assert.equal(U.keep(store, rec), true);
  assert.equal(U.kept(store, SNAP).snapshot.meta.snapshot_id, "live");
  const own = (m) => ({ ...SNAP, meta: { ...SNAP.meta, ...m } });
  for (const m of [{ built_at: plus(NOW, 1) }, { schema_version: 99 }, { edition: "full" }]) {
    U.keep(store, rec);
    assert.equal(U.kept(store, own(m)), null, JSON.stringify(m));
    assert.deepEqual(mem, {}, "and it is removed");
  }
  assert.equal(U.keep({ ...store, set: () => false }, rec), false);
});
