"""EU and UK duties for the whole catalog, read one tariff heading at a time from the UK's online tariff service.

The service publishes two tariffs under the Open Government Licence: the UK Global Tariff (/uk) and, for goods moving
to Northern Ireland, the EU tariff (/xi), which mirrors TARIC. A heading document lists every declarable commodity
with its "overview" measures, so one request per heading is enough for all catalog lines under it.

Which duty is read for a commodity:
    103  third country duty                               the general (MFN) rate
    105  non preferential duty under authorised use       what a vehicle maker with that authorisation pays
Suspensions, reliefs and preferences are not read.

Which commodities count for a catalog line: the 8-digit code set by an analyst (`uk_code`, `eu_cn`), otherwise all
under the 6-digit subheading. Lines reserved for aircraft, ships and other special uses are skipped.

    vehicle parts (chapter 87)    -> the authorised-use rate for industrial assembly that most of the lines carry
    one rate                      -> official
    rates differ                  -> the general "Other" lines when they agree (special products have lines of their own),
                                     else the simple average, marked as derived
"""
from __future__ import annotations

import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

from .http import FetchError, get
SERVICE = "https://www.trade-tariff.service.gov.uk/"
PATHS = {"UK": "uk/api/headings/", "EU": "xi/api/v2/headings/"}
SOURCE_ID = {"UK": "SRC-UKGT", "EU": "SRC-EU-XI"}
SPECIAL_USE = re.compile(r"(?i)\bfor use in (certain types of |civil )?(aircraft|ships|boats)|\bcivil aircraft\b|for technical use in|intended for (certain )?(ships|boats)")
DUTY = {"103": "third country duty", "105": "duty under authorised use"}
ERGA_OMNES = "1011"  # all countries; other 103 measures cover single areas (1080 = Channel Islands) and are not the MFN rate


def digits(code: str | None) -> str:
    return re.sub(r"\D", "", code or "")


def _text(s: str | None) -> str:
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", s or "")).strip()


def _rel_id(obj: dict, name: str) -> str | None:
    return (((obj.get("relationships") or {}).get(name) or {}).get("data") or {}).get("id")


def leaves_under(doc: dict, prefix: str) -> list[dict]:
    """Declarable leaf commodities listed in a heading (or subheading) document whose code starts with prefix."""
    out = []
    for i in doc.get("included", []) or []:
        a = i.get("attributes") or {}
        code = a.get("goods_nomenclature_item_id") or ""
        if (i.get("type") == "commodity" and code.startswith(prefix) and a.get("leaf")
                and a.get("declarable") is not False and (a.get("producline_suffix") or "80") == "80"):
            out.append({"code": code, "description": _text(a.get("description"))})
    return sorted(out, key=lambda x: x["code"])


def parse_commodity(doc: dict) -> dict:
    """{"rate", "measure"} of a document that carries its own import measures (a heading without subdivisions)."""
    inc = {(i.get("type"), i.get("id")): i for i in doc.get("included") or []}
    refs = (((doc.get("data") or {}).get("relationships") or {}).get("import_measures") or {}).get("data") or []
    found: dict[str, list[float]] = {}
    for m in filter(None, (inc.get(("measure", r.get("id"))) for r in refs)):
        kind = _rel_id(m, "measure_type")
        expr = (inc.get(("duty_expression", _rel_id(m, "duty_expression"))) or {}).get("attributes") or {}
        pct = re.search(r"(\d+(?:\.\d+)?)\s*%", _text(expr.get("base") or expr.get("formatted_base")))
        # a measure with an additional code is a special case of the general rate
        if kind in DUTY and _rel_id(m, "geographical_area") == ERGA_OMNES and pct and not _rel_id(m, "additional_code"):
            found.setdefault(kind, []).append(float(pct.group(1)))
    kind = "103" if "103" in found else "105" if "105" in found else None
    return {"rate": min(found[kind]) if kind else None, "measure": DUTY.get(kind or "", "")}


def commodity_duties(doc: dict) -> dict[str, dict]:
    """{10-digit code: {"rate", "measure", "desc"}} for the declarable commodities of a heading document."""
    inc = {(i.get("type"), i.get("id")): i for i in doc.get("included") or []}
    out: dict[str, dict] = {}
    listed = {x["code"]: x["description"] for x in leaves_under(doc, "")}
    head = (doc.get("data") or {}).get("attributes") or {}
    if not listed and head.get("goods_nomenclature_item_id"):  # a heading without subdivisions is a commodity itself
        c = parse_commodity(doc)
        return {head["goods_nomenclature_item_id"]: {**c, "desc": _text(head.get("description"))}}
    for i in inc.values():
        attrs = i.get("attributes") or {}
        code = attrs.get("goods_nomenclature_item_id")
        if i.get("type") != "commodity" or code not in listed or not attrs.get("leaf") or (attrs.get("producline_suffix") or "80") != "80":
            continue  # a group can carry the same code as its only item
        found: dict[str, float] = {}
        for ref in ((i.get("relationships") or {}).get("overview_measures") or {}).get("data") or []:
            m = inc.get((ref.get("type"), ref.get("id"))) or {}
            kind = _rel_id(m, "measure_type")
            expr = inc.get(("duty_expression", _rel_id(m, "duty_expression"))) or {}
            pct = re.fullmatch(r"(\d+(?:\.\d+)?)\s*%", _text((expr.get("attributes") or {}).get("base")))
            if kind in DUTY and pct:
                rate = float(pct.group(1))
                found[kind] = min(rate, found.get(kind, rate))
        kind = "103" if "103" in found else "105" if "105" in found else None
        out[code] = {"rate": found.get(kind) if kind else None, "measure": DUTY.get(kind or "", ""), "desc": listed[code]}
    return out


def pick(duties: dict[str, dict], hs6: str, chosen: str = "") -> dict | None:
    """Rate of a catalog line from the commodities under its chosen 8- or 10-digit code, or under its subheading."""
    for key in (digits(chosen), digits(chosen)[:8], digits(hs6)[:6]):
        rows = {c: d for c, d in duties.items() if key and c.startswith(key.rstrip("0") if len(key) == 10 else key)}
        rows = {c: d for c, d in rows.items() if not SPECIAL_USE.search(d["desc"])} or rows
        rows = {c: d for c, d in rows.items() if d["rate"] is not None}
        if rows:
            break
    else:
        return None
    rates = [d["rate"] for d in rows.values()]
    out = {"min": min(rates), "max": max(rates), "lines": len(rows), "codes": sorted(rows)[:12]}
    use = [d["rate"] for d in rows.values() if d["measure"] == DUTY["105"]]
    if use and digits(hs6).startswith("87"):
        top = Counter(use).most_common()
        return {**out, "rate": min(r for r, n in top if n == top[0][1]), "basis": "official-live-enduse"}
    if out["min"] == out["max"]:
        return {**out, "rate": rates[0], "basis": "official-live-enduse" if len(use) == len(rows) else "official-live"}
    other = {c: d["rate"] for c, d in rows.items() if d["desc"].strip().lower() == "other"}
    if len(set(other.values())) == 1:
        return {**out, "rate": next(iter(other.values())), "basis": "official-live", "codes": sorted(other)[:12]}
    rates = list(other.values()) or rates
    return {**out, "rate": round(sum(rates) / len(rates), 2), "basis": "derived-live-avg"}


def refresh(catalog: list[dict], territory: str, soft: bool = True, fetch=None, workers: int = 6) -> tuple[dict[str, dict], list[str]]:
    """{catalog code: pick()} for one territory ("UK" or "EU") and the messages of lines without a rate."""
    base = SERVICE + PATHS[territory]
    fetch = fetch or (lambda heading: get(base + heading, "ott_" + territory.lower()).json())
    headings = sorted({digits(r["hs6"])[:4] for r in catalog})
    errors: list[str] = []

    def one(h: str):
        try:
            return h, commodity_duties(fetch(h)), None
        except (FetchError, ValueError, KeyError) as e:
            return h, {}, f"{territory} tariff heading {h}: {e}"

    with ThreadPoolExecutor(workers) as ex:
        got = list(ex.map(one, headings))
    duties = {h: d for h, d, _ in got}
    errors += [e for _, _, e in got if e]
    if errors and not soft:
        raise FetchError(errors[0])
    out: dict[str, dict] = {}
    for r in catalog:
        chosen = (r.get("uk_code") or r.get("eu_cn")) if territory == "UK" else r.get("eu_cn")
        p = pick(duties.get(digits(r["hs6"])[:4]) or {}, r["hs6"], chosen or "")
        if p:
            out[r["code"]] = p
        elif digits(r["hs6"])[:4] in duties and duties[digits(r["hs6"])[:4]]:
            errors.append(f"{territory} tariff: no duty found for {r['code']}")
    return out, errors
