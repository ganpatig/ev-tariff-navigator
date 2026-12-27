#!/usr/bin/env node
/*
 * Compares the official US tariff schedule (HTS), Chapter 99 with the extra duties included, with the data in use.
 *
 *   node scripts/check_hts.js htsdata.json                   what differs from the newest snapshot
 *   node scripts/check_hts.js htsdata.json --md changes.md   the same as text for a pull request
 *   node scripts/check_hts.js htsdata.json --accept          after reading it: record this schedule as compared
 *                                                            (data/curated/hts_reviewed.json), so only later news is listed
 *   node scripts/check_hts.js --feed _site/feed              the daily reading: apply the plain figures to its snapshot.json
 *                                                            and finish latest.json (after python -m evtariff.feed)
 *
 * htsdata.json is the file that https://hts.usitc.gov gives under Export (0101 to 9999, JSON). The weekly update leaves its
 * own copy in data/raw/usitc_hts/latest.json. --release "2026 HTS Revision 25" names the edition: the export does not say.
 * The comparison itself is in app/js/hts.js, which the app runs too.
 */
"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const H = require("../app/js/hts.js");

const ROOT = path.join(__dirname, "..");
const REVIEWED = path.join(ROOT, "data", "curated", "hts_reviewed.json");
const text = (p) => fs.readFileSync(p, "utf8");
const json = (p) => JSON.parse(text(p));

/* The daily reading. Its base rates come from the same schedule, or from a later day when only part of it could be read. */
function feed(dir) {
  const at = (n) => path.join(dir, n), latest = json(at("latest.json"));
  let snap = json(at("snapshot.json"));
  if (fs.existsSync(at("hts.json"))) {
    const sched = H.read(text(at("hts.json"))), day = sched.read_at.slice(0, 10);
    const r = H.check(snap, sched, { base: day >= snap.sources.find((s) => s.id === "SRC-USITC-HTS").retrieved });
    snap = r.snapshot;
    fs.writeFileSync(at("hts.json"), JSON.stringify(H.trim(sched, snap)));
    latest.hts = { release: sched.release, read: day, headings: r.headings, changes: r.changes.length, to_read: r.review.filter((x) => !x.minor).length };
  }
  const body = JSON.stringify(snap);
  fs.writeFileSync(at("snapshot.json"), body);
  latest.snapshot = {
    file: "snapshot.json", id: snap.meta.snapshot_id, schema_version: snap.meta.schema_version, pulled_at: snap.meta.pulled_at,
    bytes: Buffer.byteLength(body), sha256: crypto.createHash("sha256").update(body).digest("hex")
  };
  fs.writeFileSync(at("latest.json"), JSON.stringify(latest, null, 1) + "\n");
  return latest;
}

/* What a person has to look at, as Markdown. */
function markdown(r, sched, snap) {
  const cell = (s) => String(s).replace(/\|/g, "/").replace(/\s+/g, " ").trim();
  const short = (s) => (s.length > 400 ? s.slice(0, 400).replace(/\s+\S*$/, "") + " …" : s);
  const where = (c) => (c.group === "list" ? "hs_catalog.csv us_301, list " + c.key + ": " + c.codes.join(", ") : c.key === "*" ? "rate" : c.key);
  const out = ["## US tariff schedule" + (sched.release ? ": " + sched.release : ""), "",
    `${r.lines} tariff lines and ${r.headings} extra-duty headings compared` + (sched.read_at ? `, read ${sched.read_at.slice(0, 10)}.` : ".")];
  const duty = r.changes.filter((c) => c.type === "duty"), base = r.changes.filter((c) => c.type === "base");
  if (duty.length) {
    out.push("", "### Extra duties to change in data/curated/measures.json", "", "| Heading | Measure | Figure | Now | In the schedule |", "|---|---|---|---|---|",
      ...duty.map((c) => `| ${c.heading} | ${c.measure} | ${cell(where(c))} | ${c.from} | ${c.to} |`));
  }
  if (base.length) out.push("", "### Normal rates that differ", "", "| Code | Now | In the schedule |", "|---|---:|---:|", ...base.map((c) => `| ${c.code} ${cell(c.desc)} | ${c.from} | ${c.to} |`));
  for (const [title, list] of [["To read", r.review.filter((x) => !x.minor)], ["Other goods", r.review.filter((x) => x.minor)]]) {
    if (list.length) out.push("", "### " + title, "", ...list.map((x) => { const d = H.describe(x, snap); return `- **${cell(d.title)}**${d.text ? ": " + cell(short(d.text)) : ""}`; }));
  }
  out.push("", r.changes.length || r.review.length ? "When the data files are changed, `node scripts/check_hts.js <file> --accept` records this schedule as compared." : "Nothing differs.");
  return out.join("\n") + "\n";
}

/* The record as text: as many short strings on a line as fit, so the file stays readable and its changes small. */
function layout(rec) {
  const q = JSON.stringify;
  const wrap = (items, start, indent) => {
    let out = "", w = start;
    items.forEach((s, i) => {
      const t = s + (i < items.length - 1 ? "," : "");
      if (out && w + 1 + t.length > 160) { out += "\n" + " ".repeat(indent) + t; w = indent + t.length; } else { out += (out ? " " : "") + t; w += (out === t ? 0 : 1) + t.length; }
    });
    return out;
  };
  const list = (c) => `    ${q(c)}: [` + wrap(rec.rates[c].map(q), 8 + q(c).length, 6) + "]";
  return "{\n" + [
    ...["_comment", "release", "read", "same"].map((k) => `  ${q(k)}: ${q(rec[k])}`),
    '  "rates": {\n' + Object.keys(rec.rates).map(list).join(",\n") + "\n  }",
    '  "text": {\n' + Object.keys(rec.text).map((c) => `    ${q(c)}: ${q(rec.text[c])}`).join(",\n") + "\n  }",
    '  "scope": {\n    ' + wrap(Object.keys(rec.scope).map((h) => `${q(h)}: ${q(rec.scope[h])}`), 4, 4) + "\n  }"
  ].join(",\n") + "\n}\n";
}

function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : argv.splice(i, 2)[1]; };
  const dir = opt("--feed"), md = opt("--md"), release = opt("--release"), accept = argv.includes("--accept");
  const file = argv.find((a) => !a.startsWith("--"));
  if (dir) {
    const l = feed(dir), h = l.hts;
    console.log(`check_hts: ${l.snapshot.id}, ${l.snapshot.bytes} bytes; ` + (h ? `${h.release || "US schedule"} read ${h.read}: ${h.changes} figures changed, ${h.to_read} things to read` : "no US schedule yet"));
    return 0;
  }
  if (!file) { console.error("Usage: node scripts/check_hts.js <htsdata.json> [--release NAME] [--md FILE] [--accept]\n       node scripts/check_hts.js --feed FOLDER"); return 2; }
  const sched = H.read(text(file));
  if (release) sched.release = release;
  if (!sched.read_at) sched.read_at = fs.statSync(file).mtime.toISOString();
  const snaps = path.join(ROOT, "data", "snapshots"), snap = json(path.join(snaps, json(path.join(snaps, "index.json")).latest, "snapshot.json"));
  if (accept) {
    const rec = { _comment: json(REVIEWED)._comment, ...H.reviewed(sched, snap) };
    fs.writeFileSync(REVIEWED, layout(rec));
    console.log(`check_hts: recorded ${rec.release || "the schedule"} of ${rec.read}: ${Object.values(rec.rates).flat().length} headings. Now build a snapshot.`);
    return 0;
  }
  const out = markdown(H.check(snap, sched), sched, snap);
  if (md) fs.writeFileSync(md, out); else process.stdout.write(out);
  return 0;
}

module.exports = { feed, markdown, layout };
if (require.main === module) {
  try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error("check_hts: " + e.message); process.exitCode = 1; }
}
