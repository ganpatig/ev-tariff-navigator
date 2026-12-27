"""Referential and range checks for the curated data layer.

Every rate record must cite a known source, every country/territory code must
exist, and every library part must point at a catalog HS line. The build fails
on errors and prints warnings.
"""
from __future__ import annotations

import re
from dataclasses import dataclass, field

from .us_flags import compare as compare_us_flags

VALID_CONF = {"official", "secondary", "curated", "estimate"}
VALID_STATUS = {"in_force", "litigation", "verify", "pending", "terminated"}
VALID_SEVERITY = {"critical", "serious", "warning", "info"}
VALID_SYSTEMS = {"battery", "powertrain", "charging", "thermal", "body", "adas", "upstream"}


@dataclass
class Report:
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)

    def err(self, msg: str) -> None:
        self.errors.append(msg)

    def warn(self, msg: str) -> None:
        self.warnings.append(msg)

    @property
    def ok(self) -> bool:
        return not self.errors


def validate(data: dict) -> Report:
    r = Report()
    src_ids = {s["id"] for s in data["sources"]}
    for s in data["sources"]:
        if s.get("verification") not in {"official", "secondary", "curated"}:
            r.err(f"source {s['id']}: bad verification {s.get('verification')!r}")
        if not s.get("retrieved"):
            r.err(f"source {s['id']}: missing retrieved date")

    countries = {c["code"] for c in data["countries"]["countries"]}
    territories = set(data["countries"]["territories"].keys())
    codes = countries | territories

    def check_sources(where: str, ids: list[str] | None) -> None:
        for i in ids or []:
            if i not in src_ids:
                r.err(f"{where}: unknown source {i}")

    for code, t in data["countries"]["territories"].items():
        check_sources(f"territory {code}", t.get("sources"))
    for c in data["countries"]["countries"]:
        if c["territory"] not in territories:
            r.err(f"country {c['code']}: unknown territory {c['territory']}")

    hs_codes = set()
    for row in data["hs_catalog"]:
        code = row["code"]
        if code in hs_codes:
            r.err(f"hs_catalog: duplicate {code}")
        hs_codes.add(code)
        if not code[:4].isdigit():
            r.err(f"hs_catalog: bad code {code}")
        for col, val in row["rates"].items():
            if val is not None and not (0 <= val <= 200):
                r.err(f"hs_catalog {code}: {col} rate {val} out of range")
        if row["rates"].get("US") is None:
            r.warn(f"hs_catalog {code}: no US rate")
        if row.get("us_232_auto") not in {"Y", "N", "?"}:
            r.err(f"hs_catalog {code}: us_232_auto must be Y/N/?")
        if row.get("us_232_metal") not in {"", "metal", "deriv", "temp"}:
            r.err(f"hs_catalog {code}: us_232_metal must be blank/metal/deriv/temp")
        if row.get("uk_code") and not (row["uk_code"].isdigit() and len(row["uk_code"]) == 10):
            r.err(f"hs_catalog {code}: uk_code must be a 10-digit UK commodity code")

    for msg in compare_us_flags(data["hs_catalog"]):
        r.err(f"hs_catalog {msg}")

    # Corrected codes: the old code must be gone from the catalog and the new one present, so saved BOMs map cleanly.
    seen_old = set()
    for ch in data.get("hs_code_changes", []):
        if ch["old"] in seen_old:
            r.err(f"hs_code_changes: {ch['old']} listed twice")
        seen_old.add(ch["old"])
        if ch["new"] not in hs_codes:
            r.err(f"hs_code_changes: {ch['old']} -> {ch['new']}, which is not in the catalog")
        if ch["old"] in hs_codes:
            r.err(f"hs_code_changes: {ch['old']} is still in the catalog")
        check_sources(f"hs_code_changes {ch['old']}", [ch.get("source")] if ch.get("source") else [])

    for terr, v in data["vehicle_rates"]["rates"].items():
        if terr not in territories:
            r.err(f"vehicle_rates: unknown territory {terr}")
        check_sources(f"vehicle_rates {terr}", v.get("sources"))
        if v.get("conf") not in VALID_CONF:
            r.err(f"vehicle_rates {terr}: bad conf")

    ag_ids = set()
    for a in data["agreements"]["agreements"]:
        if a["id"] in ag_ids:
            r.err(f"agreement duplicate {a['id']}")
        ag_ids.add(a["id"])
        for p in a["parties"] + a.get("cumulation", []):
            if p not in territories:
                r.err(f"agreement {a['id']}: unknown territory {p}")
        check_sources(f"agreement {a['id']}", a.get("sources"))
        if a.get("status") not in VALID_STATUS:
            r.err(f"agreement {a['id']}: bad status")

    m_ids = set()
    for m in data["measures"]["measures"]:
        if m["id"] in m_ids:
            r.err(f"measure duplicate {m['id']}")
        m_ids.add(m["id"])
        if m["dest"] not in territories:
            r.err(f"measure {m['id']}: unknown dest {m['dest']}")
        for o in m.get("origins", []) + m.get("origins_except", []) + list((m.get("by_origin") or {}).keys()):
            if o != "*" and o not in codes:
                r.err(f"measure {m['id']}: unknown origin {o}")
        check_sources(f"measure {m['id']}", m.get("sources"))
        for o, ov in (m.get("by_origin") or {}).items():
            check_sources(f"measure {m['id']}/{o}", ov.get("sources"))
        if m.get("status") not in VALID_STATUS:
            r.err(f"measure {m['id']}: bad status {m.get('status')}")
        if m.get("conf") not in VALID_CONF:
            r.err(f"measure {m['id']}: bad conf {m.get('conf')}")
        if m.get("scope") not in {"part", "vehicle", "both"}:
            r.err(f"measure {m['id']}: bad scope")
        # The Chapter 99 heading behind each figure (read by app/js/hts.js): every key must lead to a figure of this measure.
        for key, v in (m.get("headings") or {}).items():
            known = (key == "*" and isinstance(m.get("rate"), (int, float))) or key in (m.get("by_origin") or {}) or key in (m.get("metal_rates") or {}) \
                or (isinstance(m.get("vehicle_rate"), dict) and key in m["vehicle_rate"]) or (m.get("list_col") and key in (m.get("list_labels") or {}))
            if not known:
                r.err(f"measure {m['id']}: heading given for {key!r}, which has no rate")
            for h in [e.get("heading") for e in v] if isinstance(v, list) else [v]:
                if not re.fullmatch(r"9903\.\d\d\.\d\d", h or ""):
                    r.err(f"measure {m['id']}: {h!r} is not a Chapter 99 heading")
    check_reading_rules(data, r)

    pf = data["programs_flags"]
    for f in pf["flags"]:
        if f["severity"] not in VALID_SEVERITY:
            r.err(f"flag {f['id']}: bad severity")
        check_sources(f"flag {f['id']}", f.get("sources"))
    for t in pf["timeline"]:
        check_sources(f"timeline {t['date']}", t.get("sources"))
    for inc in pf["incentives"]:
        check_sources(f"incentive {inc['id']}", inc.get("sources"))
    for terr, fees in pf["fees"].items():
        for fee in fees:
            check_sources(f"fee {fee['id']}", fee.get("sources"))

    lib_ids = set()
    for p in data["library"]:
        if p["id"] in lib_ids:
            r.err(f"library duplicate {p['id']}")
        lib_ids.add(p["id"])
        if p["hs_code"] not in hs_codes:
            r.err(f"library {p['id']}: hs {p['hs_code']} not in catalog")
        if p["system"] not in VALID_SYSTEMS:
            r.err(f"library {p['id']}: bad system {p['system']}")
        for reg, o in p["origin"].items():
            if o != "LOCAL" and o not in countries:
                r.err(f"library {p['id']}: unknown origin {o} for {reg}")

    for s in data["roadmap"]["systems"]:
        if s["id"] not in VALID_SYSTEMS:
            r.err(f"roadmap system {s['id']} unknown")

    # Component catalog: codes in the catalog, known supplier countries, parents in the library, teardown shares <= 100%.
    comp_ids = set()
    for c in data.get("components", []):
        if c["id"] in comp_ids or c["id"] in lib_ids:
            r.err(f"component duplicate id {c['id']}")
        comp_ids.add(c["id"])
        if c["hs_code"] not in hs_codes:
            r.err(f"component {c['id']}: hs {c['hs_code']} not in catalog")
        if c["system"] not in VALID_SYSTEMS:
            r.err(f"component {c['id']}: bad system {c['system']}")
        for o in c["origins"]:
            if o not in countries:
                r.err(f"component {c['id']}: unknown origin {o}")
        for u in c["used_in"]:
            if u not in lib_ids:
                r.err(f"component {c['id']}: used in unknown library part {u}")
    terms = data.get("search_terms") or {}
    for key in ("spellings", "abbreviations"):
        for k, v in (terms.get(key) or {}).items():
            if not isinstance(v, str) or not v.strip():
                r.err(f"search_terms.{key}: {k!r} needs a text value")
    for k, v in (terms.get("related") or {}).items():
        if not isinstance(v, list) or not all(isinstance(x, str) and x for x in v):
            r.err(f"search_terms.related: {k!r} needs a list of words")
    for k, v in (terms.get("also_called") or {}).items():
        if k not in lib_ids and k not in comp_ids:
            r.err(f"search_terms.also_called: unknown part id {k!r}")
        if not isinstance(v, list) or not all(isinstance(x, str) and x.strip() for x in v):
            r.err(f"search_terms.also_called: {k!r} needs a list of names")
    fam_ids = set()
    for f in terms.get("families") or []:
        if not f.get("id") or f["id"] in fam_ids or not f.get("name") or not f.get("words") or not isinstance(f.get("codes"), list):
            r.err(f"search_terms.families: bad or duplicate family {f.get('id')!r}")
        fam_ids.add(f.get("id"))
    # Other names of a part: a known part, no name twice, and a name given to one company needs that company and its source.
    makers = {c.get("id") for c in (data.get("automakers") or {}).get("companies", [])}
    for pid, p in (data.get("part_names") or {}).items():
        if pid not in lib_ids and pid not in comp_ids:
            r.err(f"part_names: unknown part id {pid!r}")
        seen_names: set[str] = set()
        for nm in p["names"] + p["brands"]:
            if not nm.strip() or nm.strip().lower() in seen_names:
                r.err(f"part_names {pid}: blank or repeated name {nm!r}")
            seen_names.add(nm.strip().lower())
        seen_by: set[tuple] = set()
        for b in p["by"]:
            if not b["name"].strip() or (b["who"], b["name"].lower()) in seen_by:
                r.err(f"part_names {pid}: blank or repeated name {b['name']!r} for {b['who']}")
            seen_by.add((b["who"], b["name"].lower()))
            if b["who"] not in makers and not b["who"][:1].isupper():
                r.err(f"part_names {pid}: {b['who']!r} is neither an automaker id nor a company name")
            if not (b["url"] or "").startswith("https://"):
                r.err(f"part_names {pid}: {b['name']!r} is given to {b['who']} without a source link")
    # Automakers' public plant footprint: ids unique, countries modelled, types and statuses known, sources cited.
    am = data.get("automakers") or {}
    seen_ids: set[str] = set()
    oem_codes = {"OTHER", "TESLA", "VW-ANHUI", "BYD", "GEELY", "SAIC", "COOP", "ALL"}
    for co in am.get("companies", []):
        if not co.get("id") or co["id"] in seen_ids or not co.get("name"):
            r.err(f"automakers: bad or duplicate company {co.get('id')!r}")
        seen_ids.add(co.get("id"))
        if co.get("hq") not in countries:
            r.err(f"automakers {co.get('id')}: unknown headquarters country {co.get('hq')!r}")
        if co.get("cvd", "OTHER") not in oem_codes:
            r.err(f"automakers {co.get('id')}: unknown OEM group {co.get('cvd')!r}")
        check_sources(f"automakers {co.get('id')}", co.get("sources"))
        if not co.get("plants"):
            r.err(f"automakers {co.get('id')}: no plants")
        for pl in co.get("plants", []):
            where = f"automakers {co.get('id')}/{pl.get('id')}"
            if not pl.get("id") or pl["id"] in seen_ids:
                r.err(f"{where}: bad or duplicate plant id")
            seen_ids.add(pl.get("id"))
            if pl.get("country") not in countries:
                r.err(f"{where}: unknown country {pl.get('country')!r}")
            if pl.get("type") not in {"vehicle", "battery", "components"}:
                r.err(f"{where}: bad type {pl.get('type')!r}")
            if pl.get("status") not in {"operating", "ramping", "retooling", "under_construction", "idle"}:
                r.err(f"{where}: bad status {pl.get('status')!r}")
            if pl.get("ev") not in {"yes", "planned", "no", ""}:
                r.err(f"{where}: bad ev value {pl.get('ev')!r}")
            if not pl.get("sources"):
                r.err(f"{where}: no source")
            check_sources(where, pl.get("sources"))
    shares: dict[str, float] = {}
    for t in data.get("teardowns", []):
        if t["parent"] not in lib_ids:
            r.err(f"teardown: unknown parent {t['parent']}")
        if t["component"] not in comp_ids and t["component"] not in lib_ids:
            r.err(f"teardown {t['parent']}: unknown component {t['component']}")
        if not 0 < t["share_pct"] <= 100:
            r.err(f"teardown {t['parent']}/{t['component']}: share {t['share_pct']} out of range")
        shares[t["parent"]] = shares.get(t["parent"], 0.0) + t["share_pct"]
    for parent, tot in shares.items():
        if tot > 100.0001:
            r.err(f"teardown {parent}: shares add up to {tot:.1f}%")

    # Per-system tariff roadmap inputs: complete-unit ("buy it built") definitions and lead times.
    lib_subs = {(p["system"], p["subsystem"]) for p in data["library"]}
    cu_ids = set()
    for cu in data["roadmap"].get("complete_units", []):
        if cu["id"] in cu_ids:
            r.err(f"complete unit duplicate {cu['id']}")
        cu_ids.add(cu["id"])
        if cu["system"] not in VALID_SYSTEMS:
            r.err(f"complete unit {cu['id']}: bad system {cu['system']}")
        if cu["hs"] not in hs_codes:
            r.err(f"complete unit {cu['id']}: hs {cu['hs']} not in catalog")
        for sub in cu["subsystems"]:
            if (cu["system"], sub) not in lib_subs:
                r.err(f"complete unit {cu['id']}: no library parts in {cu['system']} / {sub}")
        if not 0 <= cu.get("value_add_pct", -1) <= 50:
            r.err(f"complete unit {cu['id']}: value_add_pct out of range")
        if not 0 < cu.get("lead_months", 0) <= 60:
            r.err(f"complete unit {cu['id']}: lead_months out of range")
    lead = data["roadmap"].get("lead_months", {})
    subs = {p["subsystem"] for p in data["library"]}
    if lead and "default" not in lead:
        r.err("lead_months: missing default")
    for k, v in lead.items():
        if k.startswith("_"):
            continue
        if k != "default" and k not in subs:
            r.warn(f"lead_months: {k} is not a library subsystem")
        if not (0 < v.get("resource", 0) <= 60 and 0 < v.get("localize", 0) <= 60):
            r.err(f"lead_months {k}: resource/localize out of range")
    for sub in sorted(subs - set(lead)):
        if lead:
            r.warn(f"lead_months: no entry for {sub} (default used)")
    return r


def check_reading_rules(data: dict, r: Report) -> None:
    """What the app and the daily reading go by: the record of Chapter 99 (hts_reviewed.json) and the questions for the
    Federal Register (notices.json). Both files are also read by JavaScript, so their patterns must work in both languages."""
    rec = data.get("hts_reviewed") or {}
    if rec:
        if not re.fullmatch(r"\d{4}-\d\d-\d\d", rec.get("read") or ""):
            r.err("hts_reviewed: missing or bad date in 'read'")
        seen: set[str] = set()
        for rate, tails in (rec.get("rates") or {}).items():
            for t in tails:
                if not re.fullmatch(r"\d\d\.\d\d", t) or t in seen:
                    r.err(f"hts_reviewed: bad or repeated heading {t!r} under {rate!r}")
                seen.add(t)
        for h in rec.get("scope") or {}:
            if h[5:] not in seen:
                r.err(f"hts_reviewed: heading {h} has a scope but no rate")
    rules = data.get("notices") or {}
    ids: set[str] = set()
    for q in rules.get("queries") or []:
        if not q.get("id") or q["id"] in ids or not q.get("term") or not q.get("agencies"):
            r.err(f"notices: bad or duplicate query {q.get('id')!r}")
        ids.add(q.get("id"))
    for pat in [q["keep"] for q in rules.get("queries") or [] if q.get("keep")] + list(rules.get("skip") or []):
        try:
            re.compile(pat)
        except re.error as e:
            r.err(f"notices: {pat!r} is not a valid pattern: {e}")
        if "(?" in pat:
            r.err(f"notices: {pat!r} uses a group that JavaScript may read differently")


def main() -> int:
    from .build_snapshot import load_curated
    r = validate(load_curated())
    for level, msgs in (("error", r.errors), ("warning", r.warnings)):
        for m in msgs:
            print(f"{level}: {m}")
    print("data is valid" if r.ok else "data is NOT valid", f"({len(r.errors)} errors, {len(r.warnings)} warnings)")
    return 0 if r.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
