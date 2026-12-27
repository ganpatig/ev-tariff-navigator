"""Build a versioned, hashed tariff snapshot from the curated data layer.

Usage (from the pipeline/ directory):
    python -m evtariff.build_snapshot                      # offline, curated only
    python -m evtariff.build_snapshot --live               # read the US, UK and EU tariff APIs first
    python -m evtariff.build_snapshot --id 2027.01.05-r1   # explicit snapshot id
    python -m evtariff.build_snapshot --full               # for your own use only: adds data/curated/wits_overlay.json
                                                           # and writes to private/ (ignored by git)

Outputs:
    data/snapshots/<id>/snapshot.json     full snapshot (what the app loads)
    data/snapshots/<id>/rate_records.csv  flat rate records in the versioning-metadata format
    data/snapshots/<id>/manifest.json     hashes, counts, sources and validation warnings
    data/snapshots/index.json             list of snapshots
    app/js/data/snapshot.js               window.EVTN_SNAPSHOT = {...} for the web app
"""
from __future__ import annotations

import argparse
import datetime as dt
import sys
from collections import Counter
from pathlib import Path

from .util import (APP_DATA, CURATED, PRIVATE, RATE_COLUMNS, SNAPSHOTS, canonical, num, read_csv, read_json,
                   sha256, ukgt_from_eu, write_csv, write_json)
from .validate import validate

SCHEMA_VERSION = 3
# Other US duty flags per line, worked out from the official lists by us_flags.py.
US_FLAG_COLS = ("us_301_list", "us_cert", "us_338_ca", "us_br301_ex", "us_fl301_ex")
# The Federal Register notice behind each China Section 301 list.
CN301_SOURCE = {"1": "SRC-FR-CN301-1", "2": "SRC-FR-CN301-2", "3": "SRC-FR-CN301-3", "4A": "SRC-FR-CN301-4", "2024": "SRC-USTR-301-2024"}
REGIONS = ["NA", "EU", "EA", "SEA", "SA", "AF", "ME"]


def parse_catalog(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        rates, basis = {}, {}
        for col in RATE_COLUMNS:
            v = num(r.get(col))
            rates[col] = v
            basis[col] = "curated" if v is not None else None
        if rates["UK"] is None and rates["EU"] is not None:
            rates["UK"], basis["UK"] = ukgt_from_eu(rates["EU"]), "derived-ukgt"
        if rates["TR"] is None and rates["EU"] is not None:
            rates["TR"], basis["TR"] = rates["EU"], "derived-cet"
        out.append({
            "code": r["code"], "hs6": r["hs6"], "desc": r["desc"], "eu_cn": r["eu_cn"],
            "rates": rates, "basis": basis,
            "us_301": num(r.get("us_301")) or 0.0,
            "us_232_auto": (r.get("us_232_auto") or "N").strip(),
            "us_232_metal": (r.get("us_232_metal") or "").strip(),
            **{c: (r.get(c) or "").strip() for c in US_FLAG_COLS},
            "conf_us": r.get("conf_us") or "curated", "conf_eu": r.get("conf_eu") or "curated",
            "note": r.get("note") or "",
            "uk_code": (r.get("uk_code") or "").strip(),
        })
    return out


def parse_library(rows: list[dict]) -> list[dict]:
    out = []
    for r in rows:
        out.append({
            "id": r["id"], "system": r["system"], "subsystem": r["subsystem"], "name": r["name"],
            "hs_code": r["hs_code"], "qty": float(r["qty"] or 1), "unit_cost_usd": float(r["unit_cost_usd"]),
            "scale": r.get("scale") or "", "origin": {reg: r[f"o_{reg}"] for reg in REGIONS},
            "incoterm": r.get("incoterm") or "FCA", "mode": r.get("mode") or "ocean",
            "tags": [t for t in (r.get("tags") or "").split("|") if t],
            "preset": r.get("preset") == "core", "notes": r.get("notes") or "",
        })
    return out


def parse_components(rows: list[dict]) -> list[dict]:
    """Granular components (bolts, transistors, chokes…): name, synonyms, code, usual supplier countries, subassemblies it goes into."""
    out = []
    for r in rows:
        out.append({"id": r["id"], "name": r["name"], "aka": [a for a in (r.get("aka") or "").split("|") if a],
                    "system": r["system"], "subsystem": r["subsystem"], "hs_code": r["hs_code"], "value_usd": float(r.get("value_usd") or 0),
                    "origins": [o for o in (r.get("origins") or "").split("|") if o], "used_in": [u for u in (r.get("used_in") or "").split("|") if u],
                    "note": r.get("note") or ""})
    return out


def parse_teardowns(rows: list[dict]) -> list[dict]:
    return [{"parent": r["parent"], "component": r["component"], "share_pct": float(r["share_pct"])} for r in rows]


def parse_part_names(rows: list[dict]) -> dict:
    """More names for each part: part id -> names in general use, brand names, and what one company calls it ("by": the
    company's id in automakers.json or a supplier's name, the name as the company writes it, and the page it was read on)."""
    out: dict[str, dict] = {}
    for r in rows:
        p = out.setdefault(r["part_id"], {"names": [], "brands": [], "by": []})
        if r.get("used_by"):
            p["by"].append({"who": r["used_by"], "name": r["name"], "url": r["source"]})
        else:
            p["brands" if r.get("kind") == "brand" else "names"].append(r["name"])
    return out


def load_curated(curated: Path = CURATED, overlay: bool = True, wits: bool = False) -> dict:
    """Curated layer plus the machine-written live_overlay.json (open official sources) and, with wits=True,
    wits_overlay.json (five more countries, for own use only; never part of the public repository)."""
    data = _load_files(curated)
    if overlay:
        from .refresh import apply_overlay, close_gaps
        for name in ("live_overlay.json",) + (("wits_overlay.json",) if wits else ()):
            if (curated / name).exists():
                apply_overlay(data, read_json(curated / name))
        close_gaps(data)
        compared(data)
    return data


def compared(data: dict) -> None:
    """scripts/check_hts.js --accept records a comparison of the whole US schedule with the data (hts_reviewed.json). When every
    normal rate agreed, the US source was checked on that day, also when its last automatic reading is older."""
    rec = data.get("hts_reviewed") or {}
    src = next((s for s in data["sources"] if s["id"] == "SRC-USITC-HTS"), None)
    if src and rec.get("same") and str(rec.get("read") or "") > src["retrieved"]:
        src["notes"] = f"{src.get('notes') or ''} Compared on {rec['read']} with {rec.get('release') or 'the official export'}: all {rec['same']} rates agree.".strip()
        src["retrieved"] = rec["read"]


def _load_files(curated: Path) -> dict:
    return {
        "sources": read_json(curated / "sources.json")["sources"],
        "countries": read_json(curated / "countries.json"),
        "hs_catalog": parse_catalog(read_csv(curated / "hs_catalog.csv")),
        "vehicle_rates": read_json(curated / "vehicle_rates.json"),
        "agreements": read_json(curated / "agreements.json"),
        "measures": read_json(curated / "measures.json"),
        "programs_flags": read_json(curated / "programs_flags.json"),
        "library": parse_library(read_csv(curated / "parts_library.csv")),
        "components": parse_components(read_csv(curated / "components.csv")) if (curated / "components.csv").exists() else [],
        "teardowns": parse_teardowns(read_csv(curated / "teardowns.csv")) if (curated / "teardowns.csv").exists() else [],
        "search_terms": {k: v for k, v in read_json(curated / "search_terms.json").items() if not k.startswith("_")} if (curated / "search_terms.json").exists() else {},
        "part_names": parse_part_names(read_csv(curated / "part_names.csv")) if (curated / "part_names.csv").exists() else {},
        "automakers": {k: v for k, v in read_json(curated / "automakers.json").items() if not k.startswith("_")} if (curated / "automakers.json").exists() else {},
        "roadmap": read_json(curated / "roadmap.json"),
        "hs_code_changes": read_json(curated / "hs_code_changes.json")["changes"] if (curated / "hs_code_changes.json").exists() else [],
        "hts_reviewed": {k: v for k, v in read_json(curated / "hts_reviewed.json").items() if not k.startswith("_")} if (curated / "hts_reviewed.json").exists() else {},
        "notices": {k: v for k, v in read_json(curated / "notices.json").items() if not k.startswith("_")} if (curated / "notices.json").exists() else {},
    }


def flatten_rate_records(data: dict) -> list[dict]:
    """Rate records in the plan's versioning-metadata layout (one row per rate fact)."""
    src = {s["id"]: s for s in data["sources"]}
    terr = data["countries"]["territories"]

    def first_src(ids):
        s = src.get((ids or [None])[0]) or {}
        return s.get("agency", ""), s.get("url", "")

    recs = []
    for row in data["hs_catalog"]:
        for col, rate in row["rates"].items():
            if rate is None:
                continue
            ids = terr.get(col, {}).get("sources") or []
            agency, url = first_src(ids)
            recs.append({"hts_code": row["code"], "origin": "MFN", "dest": col, "base_rate": rate,
                         "additional_duty_code": "", "add_rate": "", "stacking_rule": "base",
                         "effective_date": "", "expiration_date": "", "source_id": "|".join(ids),
                         "source_agency": agency, "source_url": url,
                         "verification": row["basis"].get(col) if row["basis"].get(col) != "curated" else (row["conf_us"] if col == "US" else row["conf_eu"] if col == "EU" else "curated")})
        if row["us_301"]:
            sid = CN301_SOURCE.get(row.get("us_301_list") or "", "SRC-USTR-301-LISTS")
            agency, url = first_src([sid])
            recs.append({"hts_code": row["code"], "origin": "CN", "dest": "US", "base_rate": row["rates"]["US"],
                         "additional_duty_code": "US-301-CN", "add_rate": row["us_301"], "stacking_rule": "add",
                         "effective_date": "", "expiration_date": "", "source_id": sid,
                         "source_agency": agency, "source_url": url, "verification": "official" if row.get("us_301_list") in CN301_SOURCE else "curated"})
    for m in data["measures"]["measures"]:
        origins = list((m.get("by_origin") or {}).items()) or [(o, {}) for o in m.get("origins", [])]
        if m.get("by_origin") and "*" in m.get("origins", []):
            origins = [("*", {})] + origins
        for o, ov in origins:
            agency, url = first_src(ov.get("sources") or m.get("sources"))
            rate = ov.get("rate", ov.get("out_rate", m.get("rate")))
            if m.get("metal_rates"):
                rate = "/".join(str(v["rate"] if isinstance(v, dict) else v) for v in m["metal_rates"].values())
            if m.get("oem_rates"):
                rate = "oem:" + ",".join(f"{k}={v}" for k, v in m["oem_rates"].items())
            recs.append({"hts_code": "|".join(m["match"].get("hs_prefix", [])) or m["match"].get("hs_flag", {}).get("col", "") or m["scope"],
                         "origin": o, "dest": m["dest"], "base_rate": "", "additional_duty_code": m["id"],
                         "add_rate": rate if rate is not None else "", "stacking_rule": ov.get("mode", "add"),
                         "effective_date": m.get("effective", ""), "expiration_date": m.get("expires", ""),
                         "source_id": "|".join(ov.get("sources") or m.get("sources") or []),
                         "source_agency": agency, "source_url": url, "verification": ov.get("conf", m.get("conf"))})
    for r in recs:
        r["snapshot_hash"] = sha256({k: v for k, v in r.items() if k != "snapshot_hash"})[:16]
    return recs


def next_snapshot_id(pulled: str, snapshot_hash: str, out_root: Path = SNAPSHOTS) -> str:
    """<pulled date>-r<n>: reuse the id when the same data was already built that day, else the next revision."""
    base = pulled.replace("-", ".")
    idx_path = out_root / "index.json"
    same_day = []
    if idx_path.exists():
        same_day = [s for s in read_json(idx_path).get("snapshots", []) if s["snapshot_id"].startswith(base + "-r")]
    for s in same_day:
        if s.get("snapshot_hash") == snapshot_hash:
            return s["snapshot_id"]
    revs = [int(s["snapshot_id"].rsplit("-r", 1)[1]) for s in same_day if s["snapshot_id"].rsplit("-r", 1)[1].isdigit()]
    return f"{base}-r{max(revs, default=0) + 1}"


def build(snapshot_id: str | None = None, built_at: str | None = None, live: bool = False,
          out_root: Path = SNAPSHOTS, app_out: Path = APP_DATA, quiet: bool = False, fr_since: str | None = None,
          curated: Path = CURATED, wits: bool = False) -> dict:
    from .refresh import load_overlay, overlay_summary, refresh_live
    if live:
        ov_path = curated / "live_overlay.json"
        _, rep = refresh_live(load_curated(curated, overlay=False), fr_since=fr_since, overlay=load_overlay(ov_path))
        write_json(ov_path, rep["overlay"])
        if rep.get("schedule"):  # for scripts/check_hts.js, which compares the extra duties of Chapter 99
            write_json(curated.parent / "raw" / "usitc_hts" / "latest.json", rep["schedule"], indent=None)
        if not quiet:
            print("refresh:", {k: v for k, v in rep["connectors"].items()}, f"errors {len(rep['errors'])}")
    data = load_curated(curated, wits=wits)
    full = wits and (curated / "wits_overlay.json").exists()
    ov_file = curated / "live_overlay.json"
    refresh_report = overlay_summary(read_json(ov_file)) if ov_file.exists() else None
    report = validate(data)
    if not report.ok:
        raise SystemExit("Validation failed:\n  " + "\n  ".join(report.errors))

    pulled = max(s["retrieved"] for s in data["sources"])
    built_at = built_at or dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    datasets = ["sources", "countries", "hs_catalog", "vehicle_rates", "agreements", "measures",
                "programs_flags", "library", "roadmap", "hs_code_changes", "components", "teardowns", "search_terms", "automakers", "part_names", "hts_reviewed", "notices"]
    dataset_hashes = {k: sha256(data[k]) for k in datasets}
    snapshot_hash = sha256(dataset_hashes)
    snapshot_id = snapshot_id or next_snapshot_id(pulled, snapshot_hash, out_root)
    verification = Counter(s["verification"] for s in data["sources"])
    conf_counts = Counter(m.get("conf") for m in data["measures"]["measures"])
    meta = {
        "snapshot_id": snapshot_id,
        "version": "v" + snapshot_id.split("-")[0],
        "label": f"Data v{snapshot_id.split('-')[0]}",
        "edition": "full" if full else "open",  # full: with the WITS figures, for own use only
        "pulled_at": pulled,
        "built_at": built_at,
        "schema_version": SCHEMA_VERSION,
        "snapshot_hash": snapshot_hash,
        "dataset_hashes": dataset_hashes,
        "counts": {
            "sources": len(data["sources"]), "hs_lines": len(data["hs_catalog"]),
            "measures": len(data["measures"]["measures"]), "agreements": len(data["agreements"]["agreements"]),
            "vehicle_markets": len(data["vehicle_rates"]["rates"]), "flags": len(data["programs_flags"]["flags"]),
            "library_parts": len(data["library"]), "timeline_events": len(data["programs_flags"]["timeline"]),
            "components": len(data.get("components", [])), "teardown_links": len(data.get("teardowns", [])),
            "part_names": sum(len(c["aka"]) + 1 for c in data.get("components", [])) + len(data["library"])
                          + sum(len(v) for v in (data.get("search_terms") or {}).get("also_called", {}).values())
                          + sum(len(p["names"]) + len(p["brands"]) + len(p["by"]) for p in (data.get("part_names") or {}).values()),
            "company_names": sum(len(p["by"]) for p in (data.get("part_names") or {}).values()),
            "automakers": len((data.get("automakers") or {}).get("companies", [])),
            "automaker_plants": sum(len(c["plants"]) for c in (data.get("automakers") or {}).get("companies", [])),
        },
        "source_verification": dict(verification),
        "measure_confidence": dict(conf_counts),
        "mode": "live-refresh" if refresh_report else "curated",
        "warnings": report.warnings,
        "refresh": refresh_report,
    }
    snapshot = {"meta": meta, **{k: data[k] for k in datasets}}

    out_dir = out_root / snapshot_id
    write_json(out_dir / "snapshot.json", snapshot)
    records = flatten_rate_records(data)
    fields = ["hts_code", "origin", "dest", "base_rate", "additional_duty_code", "add_rate", "stacking_rule",
              "effective_date", "expiration_date", "source_id", "source_agency", "source_url", "verification",
              "snapshot_hash"]
    write_csv(out_dir / "rate_records.csv", records, fields)
    write_json(out_dir / "manifest.json", {**meta, "rate_records": len(records),
                                           "rate_records_hash": sha256(records)})
    index_path = out_root / "index.json"
    index = read_json(index_path) if index_path.exists() else {"snapshots": []}
    index["snapshots"] = [s for s in index["snapshots"] if s["snapshot_id"] != snapshot_id]
    index["snapshots"].append({"snapshot_id": snapshot_id, "built_at": built_at, "pulled_at": pulled,
                               "snapshot_hash": snapshot_hash, "mode": meta["mode"]})
    index["snapshots"].sort(key=lambda s: s["snapshot_id"])
    index["latest"] = index["snapshots"][-1]["snapshot_id"]
    write_json(index_path, index)

    app_out.mkdir(parents=True, exist_ok=True)
    js = "/* Generated by pipeline/evtariff/build_snapshot.py – do not edit. */\nwindow.EVTN_SNAPSHOT = " + canonical(snapshot) + ";\n"
    (app_out / "snapshot.js").write_text(js, encoding="utf-8", newline="\n")
    if not quiet:
        print(f"snapshot {snapshot_id}  hash {snapshot_hash[:12]}  records {len(records)}  "
              f"warnings {len(report.warnings)}  -> {out_dir.relative_to(out_root.parent.parent)}")
    return snapshot


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--id", dest="snapshot_id")
    ap.add_argument("--built-at")
    ap.add_argument("--live", action="store_true", help="refresh from official APIs before building")
    ap.add_argument("--full", action="store_true", help="for own use only: add wits_overlay.json and write to private/")
    ap.add_argument("--since", help="Federal Register lower bound for --live (YYYY-MM-DD)")
    args = ap.parse_args(argv)
    where = {"out_root": PRIVATE / "snapshots", "app_out": PRIVATE / "app"} if args.full else {}
    if args.full and not (CURATED / "wits_overlay.json").exists():
        ap.error("no data/curated/wits_overlay.json yet: run python -m evtariff.refresh --connectors wits first")
    build(args.snapshot_id, args.built_at, args.live, fr_since=args.since, wits=args.full, **where)
    return 0


if __name__ == "__main__":
    sys.exit(main())
