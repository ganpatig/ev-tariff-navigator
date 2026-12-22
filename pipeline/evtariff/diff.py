"""Compare two snapshots and list what changed, dataset by dataset.

    python -m evtariff.diff 2026.12.19-r1 2027.01.05-r1            # ids under data/snapshots/
    python -m evtariff.diff old/snapshot.json new/snapshot.json --md out.md

The result drives alerts (evtariff.alerts) and the release notes of each data version.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .us_flags import COLUMNS as US_FLAGS
from .util import SNAPSHOTS, canonical, read_json

MEASURE_KEYS = ["status", "rate", "rate_col", "metal_rates", "oem_rates", "year_rates", "by_origin", "origins", "origins_except",
                "match", "effective", "expires", "stacking", "exempt_if", "exempt_flag", "exempt_keeps_excludes", "excludes", "elective", "option", "conf",
                "base_if_qualifying", "min_amount_usd"]


def load(ref: str | Path) -> dict:
    p = Path(ref)
    if p.is_file():
        return read_json(p)
    if (p / "snapshot.json").is_file():
        return read_json(p / "snapshot.json")
    return read_json(SNAPSHOTS / str(ref) / "snapshot.json")


def _by_id(items: list[dict], key: str = "id") -> dict:
    return {i[key]: i for i in items}


def diff_snapshots(old: dict, new: dict) -> dict:
    out: dict = {"from": old["meta"]["snapshot_id"], "to": new["meta"]["snapshot_id"],
                 "from_hash": old["meta"]["snapshot_hash"], "to_hash": new["meta"]["snapshot_hash"],
                 "rates": [], "hs_code_changes": [], "hs_added": [], "hs_removed": [], "measures": {"added": [], "removed": [], "changed": []},
                 "agreements": {"added": [], "removed": [], "changed": []}, "vehicle_rates": [], "sources": {"added": [], "updated": []},
                 "timeline_added": []}
    o_hs, n_hs = _by_id(old["hs_catalog"], "code"), _by_id(new["hs_catalog"], "code")
    # A code corrected in this release (hs_code_changes) is one change, with the rate moves it brings, not one line
    # removed and another added: saved BOMs that still carry the old code must be told the new one.
    known = {(c["old"], c["new"]) for c in old.get("hs_code_changes") or []}
    for c in new.get("hs_code_changes") or []:
        if (c["old"], c["new"]) in known or c["old"] not in o_hs or c["new"] not in n_hs:
            continue
        a, b = o_hs[c["old"]], n_hs[c["new"]]
        moves = [{"territory": t, "old": a["rates"].get(t), "new": b["rates"].get(t)}
                 for t in sorted(set(a["rates"]) | set(b["rates"])) if a["rates"].get(t) != b["rates"].get(t)]
        moves += [{"territory": "US", "field": k, "old": a.get(k), "new": b.get(k)}
                  for k in US_FLAGS if (a.get(k) or "") != (b.get(k) or "")]
        out["hs_code_changes"].append({"old": c["old"], "new": c["new"], "desc": b["desc"], "reason": c.get("reason", ""),
                                       "date": c.get("date"), "source": c.get("source"), "rates": moves})
    moved_old = {c["old"] for c in out["hs_code_changes"]}
    moved_new = {c["new"] for c in out["hs_code_changes"]}
    out["hs_added"] = sorted(set(n_hs) - set(o_hs) - moved_new)
    out["hs_removed"] = sorted(set(o_hs) - set(n_hs) - moved_old)
    for code in sorted(set(o_hs) & set(n_hs)):
        a, b = o_hs[code], n_hs[code]
        for terr in sorted(set(a["rates"]) | set(b["rates"])):
            x, y = a["rates"].get(terr), b["rates"].get(terr)
            if x != y:
                out["rates"].append({"code": code, "desc": b["desc"], "territory": terr, "old": x, "new": y, "basis": b["basis"].get(terr)})
        for k in US_FLAGS:
            if (a.get(k) or "") != (b.get(k) or ""):
                out["rates"].append({"code": code, "desc": b["desc"], "territory": "US", "field": k, "old": a.get(k), "new": b.get(k)})

    for section, key in (("measures", "measures"), ("agreements", "agreements")):
        o, n = _by_id(old[key][key]), _by_id(new[key][key])
        out[section]["added"] = [{"id": i, "label": n[i].get("label") or n[i].get("name")} for i in sorted(set(n) - set(o))]
        out[section]["removed"] = [{"id": i, "label": o[i].get("label") or o[i].get("name")} for i in sorted(set(o) - set(n))]
        for i in sorted(set(o) & set(n)):
            keys = MEASURE_KEYS if section == "measures" else ["status", "in_force", "expires", "parts_pref", "vehicle_roo", "parties", "cumulation", "conf"]
            ch = {k: {"old": o[i].get(k), "new": n[i].get(k)} for k in keys if canonical(o[i].get(k)) != canonical(n[i].get(k))}
            if ch:
                out[section]["changed"].append({"id": i, "label": n[i].get("label") or n[i].get("name"), "changes": ch})

    ov, nv = old["vehicle_rates"]["rates"], new["vehicle_rates"]["rates"]
    for t in sorted(set(ov) | set(nv)):
        if canonical(ov.get(t)) != canonical(nv.get(t)):
            out["vehicle_rates"].append({"territory": t, "old": ov.get(t), "new": nv.get(t)})

    os_, ns = _by_id(old["sources"]), _by_id(new["sources"])
    out["sources"]["added"] = sorted(set(ns) - set(os_))
    out["sources"]["updated"] = sorted(i for i in set(ns) & set(os_) if canonical(ns[i]) != canonical(os_[i]))
    ot = {canonical(t) for t in old["programs_flags"]["timeline"]}
    out["timeline_added"] = [t for t in new["programs_flags"]["timeline"] if canonical(t) not in ot]
    out["summary"] = summarize(out)
    return out


def summarize(d: dict) -> dict:
    return {"rate_changes": len(d["rates"]), "hs_code_changes": len(d.get("hs_code_changes", [])),
            "hs_added": len(d["hs_added"]), "hs_removed": len(d["hs_removed"]),
            "measures_added": len(d["measures"]["added"]), "measures_removed": len(d["measures"]["removed"]),
            "measures_changed": len(d["measures"]["changed"]), "agreements_changed": len(d["agreements"]["changed"]) + len(d["agreements"]["added"]),
            "vehicle_rate_changes": len(d["vehicle_rates"]), "sources_added": len(d["sources"]["added"]),
            "sources_updated": len(d["sources"]["updated"]), "timeline_added": len(d["timeline_added"])}


def to_markdown(d: dict) -> str:
    s = d["summary"]
    lines = [f"# Data changes {d['from']} → {d['to']}", "",
             f"Hashes `{d['from_hash'][:12]}` → `{d['to_hash'][:12]}`.", "",
             "| Change | Count |", "|---|---:|"] + [f"| {k.replace('_', ' ')} | {v} |" for k, v in s.items()]
    if d["rates"]:
        lines += ["", "## Rate changes", "", "| HS | Territory | Old | New |", "|---|---|---:|---:|"]
        lines += [f"| {r['code']} {r.get('desc', '')[:40]} | {r['territory']}{' ' + r['field'] if r.get('field') else ''} | {r['old']} | {r['new']} |" for r in d["rates"]]
    if d.get("hs_code_changes"):
        lines += ["", "## HS codes corrected", "", "| Old | New | Line | Rate moves | Why |", "|---|---|---|---|---|"]
        for c in d["hs_code_changes"]:
            moves = ", ".join(f"{m['territory']}{' ' + m['field'] if m.get('field') else ''} {m['old']} → {m['new']}" for m in c["rates"]) or "none"
            lines.append(f"| {c['old']} | {c['new']} | {c['desc'][:40]} | {moves} | {c['reason'].replace('|', '/')} |")
    for sec in ("measures", "agreements"):
        for kind in ("added", "removed", "changed"):
            items = d[sec][kind]
            if items:
                lines += ["", f"## {sec.title()} {kind}", ""]
                for m in items:
                    extra = ", ".join(f"{k}: {json.dumps(v['old'])} → {json.dumps(v['new'])}" for k, v in m.get("changes", {}).items())
                    lines.append(f"- **{m['id']}** {m.get('label') or ''}{' – ' + extra if extra else ''}")
    if d["timeline_added"]:
        lines += ["", "## New calendar events", ""] + [f"- {t['date']} ({t['jur']}): {t['event']}" for t in d["timeline_added"]]
    return "\n".join(lines) + "\n"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("old")
    ap.add_argument("new")
    ap.add_argument("--json", help="write the diff as JSON to this path")
    ap.add_argument("--md", help="write a Markdown summary to this path")
    args = ap.parse_args(argv)
    d = diff_snapshots(load(args.old), load(args.new))
    if args.json:
        Path(args.json).write_text(json.dumps(d, indent=1, default=str), encoding="utf-8")
    if args.md:
        Path(args.md).write_text(to_markdown(d), encoding="utf-8")
    print(json.dumps(d["summary"], indent=1))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
