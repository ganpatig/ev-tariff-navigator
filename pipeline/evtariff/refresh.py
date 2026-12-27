"""Live refresh: pull official sources and record what they returned in machine-owned overlay files.

The analyst-owned curated files stay untouched. Fetched values go to data/curated/live_overlay.json (rate, source,
retrieval date, national line), which every build applies on top of the curated layer, so a live snapshot can be
rebuilt bit-for-bit from the repository.

    us, uk, eu, fr    APIs, read on every refresh (EU duties come from the UK service's Northern Ireland feed)
    ca, mx, jp, cn    whole tariff schedules published as files; they change a few times a year, so read them on
                      demand: --connectors national
    wits              applied tariffs of Saudi Arabia, Korea, Morocco, Thailand and India from the World Bank's WITS
                      (UNCTAD TRAINS). UNCTAD allows free use but not passing the data on inside another tool without
                      its written permission, so they go to a separate file, data/curated/wits_overlay.json, which is
                      ignored by git and used only by build_snapshot --full. In the normal (open) build, Saudi Arabia
                      and Korea use their published standard rate as an estimate and the other three have no part
                      rates (see close_gaps).

Fail-soft: a connector that cannot reach its source leaves the previous values in place and adds an error to the
report. Federal Register results are stored and alerted, never applied to measures automatically, because a new
notice needs an analyst to set rate, scope and effective date in measures.json.

    python -m evtariff.refresh --dry-run                    # fetch and print the report, write nothing
    python -m evtariff.refresh                              # the APIs
    python -m evtariff.refresh --connectors national        # Canada, Mexico, Japan and China
    python -m evtariff.refresh --connectors wits            # the five WITS countries, for your own use
    python -m evtariff.build_snapshot --live                # refresh the APIs, then build a snapshot (normal path)
"""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import json
import re
from pathlib import Path

from .sources import federal_register, national, uk_eu_tariff, usitc_hts, wits
from .util import CURATED, SNAPSHOTS, read_csv, read_json, write_json

DEFAULT_CONNECTORS = ("us", "uk", "eu", "fr")
NATIONAL = tuple(t.lower() for t in national.TERRITORIES)
WITS_TERRS = ("SA", "KR", "MA", "TH", "IN")
WITS_ALL_SOURCE = "SRC-WITS-ALL"
# HS 2022 subheadings in the catalog and the HS 2017 subheading that held them, for territories whose WTO data is
# still in HS 2017. Rates read this way are marked derived (estimate).
HS2022_TO_2017 = {"741980": "741999", "290351": "290339", "570329": "570320", "853951": "853950", "853952": "853950",
                  "854141": "854140", "854149": "854140", "940199": "940190", "852491": "901380", "852492": "901380",
                  "681511": "681510", "681513": "681510", "681519": "681510", "842132": "842139", "852589": "852580"}
OVERLAY = CURATED / "live_overlay.json"
WITS_OVERLAY = CURATED / "wits_overlay.json"
ITA_HEADINGS = ("8532", "8533", "8534", "8541", "8542")  # duty-free in every WTO IT agreement participant
NO_PART_RATES = ("Part tariffs are not included: this country publishes no open tariff file that this tool may pass on. "
                 "It can still be a supplier country and a market.")


def _digits(code: str) -> str:
    return re.sub(r"\D", "", code or "")


def empty_overlay() -> dict:
    return {"_comment": "Written by evtariff.refresh from official APIs. Do not edit by hand; edit the curated files instead.",
            "refreshed_at": None, "connectors": {}, "rates": {}, "sources": {}, "federal_register": [], "errors": []}


def load_overlay(path=OVERLAY) -> dict:
    return read_json(path) if path.exists() else empty_overlay()


def apply_overlay(data: dict, ov: dict) -> dict:
    """Apply fetched values on top of curated data (in place). Used by load_curated and by refresh_live."""
    rows = {r["code"]: r for r in data["hs_catalog"]}
    for code, terrs in (ov.get("rates") or {}).items():
        row = rows.get(code)
        if not row:
            continue
        for terr, rec in terrs.items():
            row["rates"][terr] = rec["rate"]
            row["basis"][terr] = rec.get("basis") or "official-live"
            lo, hi = rec.get("range") or [rec["rate"], rec["rate"]]
            if rec.get("national_code") or lo != hi:  # which national line, or how far the lines spread
                row.setdefault("lines", {})[terr] = {k: v for k, v in (("code", rec.get("national_code")), ("n", rec.get("national_lines")),
                                                                      ("range", [lo, hi] if lo != hi else None)) if v}
            if terr == "US":
                row["conf_us"] = "official"
                row["us_special_programs"] = rec.get("special_programs", [])
                row["us_chapter99"] = rec.get("chapter99", [])
            elif terr == "UK":
                row["uk_codes"] = rec.get("codes") or []  # the UK commodity codes the rate was read from
            elif terr == "EU":
                row["conf_eu"] = "official"
                if row["basis"].get("TR") in (None, "derived-cet"):  # customs union: Türkiye applies the EU rate
                    row["rates"]["TR"], row["basis"]["TR"] = rec["rate"], "derived-cet"
    by_id = {s["id"]: s for s in data["sources"]}
    for sid, rec in (ov.get("sources") or {}).items():
        if sid in by_id:
            by_id[sid].update({k: v for k, v in rec.items() if k in ("retrieved", "verification", "notes")})
        elif rec.get("agency") and rec.get("title"):  # a source that only exists through a live connector
            data["sources"].append(dict(rec))
    return data


def close_gaps(data: dict) -> dict:
    """What a build without the WITS file does about the five countries with no open tariff file. A country with a
    published standard rate (countries.json: standard_rate) uses it for every part, marked as an estimate. The others
    stay supplier countries and markets, but parts cannot be imported and assembled there: a missing rate must never
    look like 0%."""
    have = {t for r in data["hs_catalog"] for t, v in r["rates"].items() if v is not None}
    countries = data.get("countries") or {}
    territories = countries.get("territories") or {}
    open_only = not any(t in have for t in WITS_TERRS)
    for t in WITS_TERRS:
        terr = territories.get(t)
        if not terr:
            continue
        extra, std = terr.pop("wits_notes", None), terr.pop("standard_rate", None)
        std_note, std_sources = terr.pop("standard_note", ""), terr.pop("standard_sources", [])
        if t in have:
            terr["notes"] = " ".join(x for x in (extra, terr.get("notes")) if x)
        elif std is not None:
            for r in data["hs_catalog"]:
                r["rates"][t] = 0.0 if r["code"][:4] in ITA_HEADINGS else float(std)
                r["basis"][t] = "derived-standard"
            terr.update(parts_data="standard", parts_note=std_note,
                        sources=std_sources + [s for s in terr.get("sources") or [] if s not in std_sources])
        else:
            terr.update(parts_data="none", parts_note=NO_PART_RATES)
            for c in countries["countries"]:
                if c["territory"] == t:
                    c["roles"] = [r for r in c["roles"] if r != "assembly"]
    if open_only:  # nothing comes from WITS, so it is not cited either
        gone = {WITS_ALL_SOURCE, wits.SOURCE_ID}
        data["sources"] = [s for s in data["sources"] if s["id"] not in gone]
        for terr in territories.values():
            terr["sources"] = [s for s in terr.get("sources") or [] if s not in gone]
        pf = data.get("programs_flags") or {}
        pf["flags"] = [f for f in pf.get("flags", []) if not f.get("wits_only")]
    return data


def catalog_hits(codes: list[str], catalog: list[dict]) -> list[str]:
    """Catalog lines covered by codes cited in a notice: a cited 6/8/10-digit code covers every line it prefixes.
    Chapter 99 headings (9903.xx) are ignored here; they are matched through the measures they implement."""
    out = set()
    for c in codes:
        d = _digits(c)
        if len(d) < 6 or d.startswith("99"):
            continue
        out |= {r["code"] for r in catalog if _digits(r["code"]).startswith(d)}
    return sorted(out)


def previous_pulled_at() -> str | None:
    idx = SNAPSHOTS / "index.json"
    if not idx.exists():
        return None
    i = read_json(idx)
    snaps = [s for s in i.get("snapshots", []) if s["snapshot_id"] == i.get("latest")]
    return snaps[0]["pulled_at"] if snaps else None


def _collect(ov: dict, data: dict, parsed: dict[str, dict], territory: str, key: str, source_id: str, today: str, report: dict,
             where: str = "the official API") -> int:
    rows = {r["code"]: r for r in data["hs_catalog"]}
    n = averaged = 0
    for code, p in parsed.items():
        if code not in rows or p.get(key) is None:
            continue
        old, new = rows[code]["rates"].get(territory), float(p[key])
        if old is None or abs(old - new) > 1e-9:
            report["changes"].append({"code": code, "territory": territory, "old": old, "new": new, "source": source_id})
        rec = {"rate": new, "source": source_id, "retrieved": today}
        if territory == "US":
            rec.update({"special_programs": p.get("special_programs", []), "chapter99": p.get("chapter99", []),
                        "rate_line": p.get("rate_line"), "general_text": p.get("general_text")})
        else:
            spread = [p["min"], p["max"]] if p.get("min") is not None and p.get("min") != p.get("max") else None
            rec.update({k: v for k, v in (("basis", p.get("basis")), ("year", p.get("year")), ("hs6", p.get("hs6")),
                                          ("national_code", p.get("code")), ("codes", p.get("codes")),
                                          ("national_lines", p.get("lines")), ("range", spread)) if v})
        averaged += str(rec.get("basis") or "").startswith("derived")
        ov["rates"].setdefault(code, {})[territory] = rec
        n += 1
    if n:
        ov["sources"][source_id] = {"retrieved": today, "verification": "official",
                                    "notes": f"Read {today} from {where}: {n} lines" + (f", {averaged} of them an average because the national lines differ." if averaged else ".")}
    return n


# ---------------------------------------------------------------- national schedules (files)

def load_choices(curated: Path = CURATED) -> dict[tuple[str, str], str]:
    """(catalog code, territory) -> the national line an analyst chose, where a subheading holds several rates."""
    p = curated / "national_lines.csv"
    return {(r["code"], r["territory"]): r["national_code"] for r in read_csv(p)} if p.exists() else {}


def refresh_national(data: dict, ov: dict, terrs, today: str, report: dict, soft: bool = True, files: Path | None = None) -> None:
    cat, chosen = data["hs_catalog"], load_choices()
    chapters = sorted({_digits(r["hs6"])[:2] for r in cat})
    for t in terrs:
        try:
            lines, edition = national.fetch(t, chapters, files)
        except national.FetchError as e:
            if not soft:
                raise
            report["errors"].append(f"{t} schedule: {e}")
            report["connectors"][t.lower()] = {"lines": 0, "errors": 1}
            continue
        parsed, missing = {}, []
        for r in cat:
            p = national.pick(lines, r["hs6"], chosen.get((r["code"], t), ""))
            if p:
                parsed[r["code"]] = p
            else:
                missing.append(r["code"])
        n = _collect(ov, data, parsed, t, "rate", national.SOURCE_ID[t], today, report, where=f"the {edition} schedule")
        report["errors"] += [f"{t} schedule {edition}: no percentage rate for {c}" for c in missing]
        report["connectors"][t.lower()] = {"lines": n, "edition": edition, "schedule_lines": len(lines), "errors": len(missing)}


# ---------------------------------------------------------------- WITS (own use only)

def _wits_adjust(terr: str, rec: dict) -> dict:
    """One WITS record turned into the cell value: one rate for the subheading is official. Where national lines
    differ, Saudi Arabia takes the highest and the others the simple average. India adds its 10% Social Welfare
    Surcharge on the basic duty. Everything but the single rates is marked derived (estimate)."""
    y, lo, hi = rec["year"], rec["min"], rec["max"]
    avg = rec["avg"] if rec.get("avg") is not None else hi
    if str(rec.get("basis") or "").startswith("derived-wits-hs2017"):
        rate, basis = avg, rec["basis"]
    elif lo == hi:
        rate, basis = lo, f"official-wits-{y}"
    elif terr == "SA":
        rate, basis = hi, f"derived-wits-max-{y}"
    else:
        rate, basis = avg, f"derived-wits-avg-{y}"
    if terr == "IN" and rate:
        rate, basis = rate * 1.1, f"derived-wits-sws-{y}"
    return {**rec, "rate": round(rate, 3), "basis": basis}


def refresh_wits(data: dict, overlay: dict | None = None, today: str | None = None, soft: bool = True, fetch=None) -> tuple[dict, dict]:
    """Part rates of the WITS_TERRS countries for every catalog line. Returns (overlay, report)."""
    today = today or dt.date.today().isoformat()
    ov = copy.deepcopy(overlay) if overlay else empty_overlay()
    report: dict = {"connectors": {}, "changes": [], "errors": []}
    cat = data["hs_catalog"]
    for terr in WITS_TERRS:
        parsed, msgs, year = wits.refresh(cat, territory=terr, soft=soft, fetch=fetch, today=today)
        missing = [r for r in cat if r["code"] not in parsed and _digits(r["code"])[:6] in HS2022_TO_2017]
        if missing and year:
            try:
                got, _ = wits.fetch_rates(terr, sorted({HS2022_TO_2017[_digits(r["code"])[:6]] for r in missing}), year=year, fetch=fetch, today=today)
            except wits.FetchError as e:
                got = {}
                report["errors"].append(f"WITS {terr} HS 2017 lookup: {e}")
            for r in missing:
                h17 = HS2022_TO_2017[_digits(r["code"])[:6]]
                g = got.get(h17)
                if g:
                    parsed[r["code"]] = {"basis": f"derived-wits-hs2017-{year}", "year": year, "hs6": h17, "lines": g["lines"], "min": g["min"], "max": g["max"], "avg": g["avg"]}
        parsed = {c: _wits_adjust(terr, p) for c, p in parsed.items()}
        sid = wits.SOURCE_ID if terr == "SA" else WITS_ALL_SOURCE
        n = _collect(ov, data, parsed, terr, "rate", sid, today, report, where=f"WITS (applied rates notified to the WTO for {year})")
        report["errors"] += [m for m in msgs if ("no applied rate" in m or m.startswith("WITS " + terr + ":")) and not any("(" + c + ")" in m for c in parsed)]
        report["connectors"][terr] = {"lines": n, "year": year, "ranged": sum(1 for p in parsed.values() if p["min"] != p["max"])}
    current = {r["code"] for r in cat}
    ov["_comment"] = "Written by evtariff.refresh --connectors wits from UNCTAD TRAINS data in the World Bank's WITS. For your own use only: do not publish or commit this file."
    ov["rates"] = {c: v for c, v in ov["rates"].items() if c in current}
    ov["refreshed_at"] = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    ov["connectors"], ov["errors"] = report["connectors"], report["errors"][:200]
    return ov, report


# ---------------------------------------------------------------- the refresh

def refresh_live(data: dict, today: str | None = None, connectors=DEFAULT_CONNECTORS, fr_since: str | None = None,
                 soft: bool = True, overlay: dict | None = None, files: Path | None = None) -> tuple[dict, dict]:
    """Fetch the open sources; returns (data with the new overlay applied, report). report["overlay"] is the merged
    overlay to persist (previous values are kept for anything not fetched this time)."""
    today = today or dt.date.today().isoformat()
    ov = copy.deepcopy(overlay) if overlay is not None else empty_overlay()
    ov.setdefault("rates", {}), ov.setdefault("sources", {})
    report: dict = {"ran_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                    "connectors": {}, "changes": [], "errors": [], "federal_register": [], "fetch_log": []}
    cat = data["hs_catalog"]
    connectors = tuple(c for x in connectors for c in (NATIONAL if x == "national" else (x,)))

    if "us" in connectors:
        parsed, log, errs, schedule = usitc_hts.refresh(cat, soft=soft)
        n = _collect(ov, data, parsed, "US", "general", usitc_hts.SOURCE_ID, today, report)
        report["fetch_log"] += log
        report["errors"] += errs
        report["connectors"]["us"] = {"lines": n, "errors": len(errs), **({"edition": schedule["release"]} if schedule and schedule["release"] else {})}
        report["schedule"] = schedule  # the rows read, Chapter 99 included: compared by scripts/check_hts.js

    for key in ("uk", "eu"):
        if key in connectors:
            t = key.upper()
            parsed, errs = uk_eu_tariff.refresh(cat, t, soft=soft)
            n = _collect(ov, data, parsed, t, "rate", uk_eu_tariff.SOURCE_ID[t], today, report)
            report["errors"] += errs
            report["connectors"][key] = {"lines": n, "errors": len(errs)}

    wanted = [t for t in national.TERRITORIES if t.lower() in connectors]
    if wanted:
        refresh_national(data, ov, wanted, today, report, soft=soft, files=files)

    if "fr" in connectors:
        since = fr_since or previous_pulled_at() or (dt.date.fromisoformat(today) - dt.timedelta(days=30)).isoformat()
        known = {d["document_number"]: d for d in ov.get("federal_register") or []}
        docs, errs = federal_register.refresh(since, soft=soft, read=known)
        for d in docs:
            d["catalog_hits"] = catalog_hits(d.get("hts_codes", []), cat)
        report["federal_register"] = docs
        report["errors"] += errs
        report["connectors"]["fr"] = {"since": since, "documents": len(docs), "touching_catalog": sum(1 for d in docs if d["catalog_hits"]),
                                      "errors": len(errs)}
        if docs or not errs:
            ov["federal_register"] = docs
            ov["sources"]["SRC-FR-API"] = {
                "id": "SRC-FR-API", "jurisdiction": "US", "agency": "Office of the Federal Register",
                "title": "Federal Register API v1 – scan for tariff notices (Section 232/301, AD/CVD, HTS changes)",
                "url": "https://www.federalregister.gov/developers/documentation/api/v1", "published": "current",
                "retrieved": today, "verification": "official",
                "notes": f"Scan since {since}: {len(docs)} documents, {report['connectors']['fr']['touching_catalog']} cite catalog HS lines."}

    # Values kept for codes that are no longer catalog lines (corrected or removed) are dropped.
    current = {r["code"] for r in cat}
    ov["rates"] = {c: v for c, v in ov["rates"].items() if c in current}
    if any(v.get("lines") for v in report["connectors"].values() if isinstance(v, dict)) or report["federal_register"]:
        ov["refreshed_at"] = report["ran_at"]
    # Connectors that did not run or read nothing this time keep their last result, so the file always says where each rate is from.
    last = ov.get("connectors") or {}
    ov["connectors"] = {**last, **{k: v for k, v in report["connectors"].items() if k == "fr" or v.get("lines") or k not in last}}
    ov["errors"] = report["errors"][:200]
    report["overlay"] = ov
    return apply_overlay(data, ov), report


def overlay_summary(ov: dict) -> dict | None:
    """Deterministic summary stored in snapshot meta (derived from the overlay file only)."""
    if not ov or not (ov.get("rates") or ov.get("federal_register")):
        return None
    terr_counts: dict[str, int] = {}
    for terrs in ov["rates"].values():
        for t in terrs:
            terr_counts[t] = terr_counts.get(t, 0) + 1
    return {"refreshed_at": ov.get("refreshed_at"), "live_lines": terr_counts, "connectors": ov.get("connectors"),
            "federal_register": ov.get("federal_register", []), "errors": len(ov.get("errors", [])),
            "error_list": (ov.get("errors") or [])[:20]}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--connectors", default=",".join(DEFAULT_CONNECTORS), help="comma list of us,uk,eu,fr,national (or ca,mx,jp,cn),wits")
    ap.add_argument("--since", help="Federal Register publication date lower bound (YYYY-MM-DD)")
    ap.add_argument("--files", type=Path, help="folder with already downloaded schedules (ca.xlsx, mx.pdf, cn.pdf, jp/e_85.htm ...)")
    ap.add_argument("--dry-run", action="store_true", help="print the report only; write nothing")
    args = ap.parse_args(argv)
    from .build_snapshot import load_curated
    todo = tuple(x.strip() for x in args.connectors.split(",") if x.strip())
    if "wits" in todo:
        ov, rep = refresh_wits(load_curated(overlay=False), load_overlay(WITS_OVERLAY) if WITS_OVERLAY.exists() else None)
        if not args.dry_run:
            write_json(WITS_OVERLAY, ov)
        print(json.dumps({"wits": rep["connectors"], "errors": rep["errors"][:40]}, indent=1))
    rest = tuple(x for x in todo if x != "wits")
    if rest:
        _, report = refresh_live(load_curated(overlay=False), connectors=rest, fr_since=args.since, overlay=load_overlay(), files=args.files)
        if not args.dry_run:
            write_json(OVERLAY, report["overlay"])
        print(json.dumps({k: v for k, v in report.items() if k not in ("overlay", "schedule")}, indent=1, default=str)[:20000])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
