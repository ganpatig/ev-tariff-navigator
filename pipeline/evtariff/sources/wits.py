"""World Bank WITS (TRAINS) applied tariffs, for territories with no national tariff API (Saudi Arabia for every line; the
other territories for catalog lines that have no curated or live rate, see refresh.wits_fill).

WITS republishes the applied MFN tariff each WTO member reports to the WTO Integrated Data Base, aggregated to HS
6-digit subheadings, with the minimum and maximum rate over the member's national lines. One request covers up to
12 subheadings (longer lists are refused); years are tried newest first, and the first year with data is used for
every line, so all rates of one territory in a snapshot come from the same notification.

    https://wits.worldbank.org/API/V1/SDMX/V21/datasource/TRN/reporter/682/partner/000/product/850760;870899/year/2023/datatype/reported

Rules (never guess):
- If every national line under the subheading has the same rate (MIN_RATE == MAX_RATE), that rate is the line's
  official rate (basis "official-wits-<year>").
- If they differ, the catalog line cannot be placed without the national code. The highest rate is used, the basis
  says so ("derived-wits-max-<year>", confidence estimate) and the report lists the range.
- A subheading WITS does not return keeps its curated rate and is reported.
"""
from __future__ import annotations

import datetime as dt
import re
import xml.etree.ElementTree as ET

from .http import FetchError, get

SOURCE_ID = "SRC-WITS-SA"
BASE = "https://wits.worldbank.org/API/V1/SDMX/V21/datasource/TRN"
REPORTERS = {"SA": "682", "EU": "918", "UK": "826", "CA": "124", "MX": "484", "JP": "392", "KR": "410", "CN": "156",
             "TR": "792", "MA": "504", "TH": "764", "IN": "356"}  # WITS reporter codes (UN M49; 918 = European Union)
BATCH = 12
YEARS_BACK = 6


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _num(s: str | None) -> float | None:
    try:
        return float(s) if s not in (None, "") else None
    except ValueError:
        return None


def fmt(x: float) -> str:
    return str(int(x)) if float(x).is_integer() else f"{x:g}"


def parse(body: bytes) -> dict[str, dict]:
    """HS6 -> {year, avg, min, max, lines} from a WITS SDMX StructureSpecificData response."""
    out: dict[str, dict] = {}
    for series in ET.fromstring(body).iter():
        if _local(series.tag) != "Series":
            continue
        hs6 = series.get("PRODUCTCODE")
        for obs in series:
            if _local(obs.tag) != "Obs":
                continue
            avg = _num(obs.get("OBS_VALUE"))
            avg = None if avg is None else round(avg, 3)  # WITS returns float noise (3.70000004768372)
            if hs6 and avg is not None:
                lo, hi = _num(obs.get("MIN_RATE")), _num(obs.get("MAX_RATE"))
                lo = None if lo is None else round(lo, 3)
                hi = None if hi is None else round(hi, 3)
                out[hs6] = {"year": obs.get("TIME_PERIOD"), "avg": avg, "min": avg if lo is None else lo,
                            "max": avg if hi is None else hi, "lines": int(_num(obs.get("TOTALNOOFLINES")) or 0)}
    return out


def url_for(territory: str, codes: list[str], year: str) -> str:
    return f"{BASE}/reporter/{REPORTERS[territory]}/partner/000/product/{';'.join(codes)}/year/{year}/datatype/reported"


def fetch_xml(url: str) -> bytes:
    return get(url, "wits", accept="application/xml", timeout=120).body


def fetch_rates(territory: str, hs6_codes: list[str], year: str | None = None, fetch=None,
                today: str | None = None) -> tuple[dict[str, dict], str]:
    """Rates for every subheading, all from the newest year that has data. Raises FetchError if no year has any."""
    fetch = fetch or fetch_xml
    this_year = int((today or dt.date.today().isoformat())[:4])
    years = [str(year)] if year else [str(this_year - k) for k in range(YEARS_BACK)]
    first, chosen, data = hs6_codes[:BATCH], None, {}
    for y in years:
        try:
            got = parse(fetch(url_for(territory, first, y)))
        except FetchError as e:
            if "HTTP 404" in str(e):  # WITS answers 404 "NoRecordsFound" for a year it does not hold
                continue
            raise
        if got:
            chosen, data = y, got
            break
    if not chosen:
        raise FetchError(f"no {territory} tariff data for {years[-1]}–{years[0]}")
    for i in range(BATCH, len(hs6_codes), BATCH):
        try:
            data.update(parse(fetch(url_for(territory, hs6_codes[i:i + BATCH], chosen))))
        except FetchError as e:
            if "HTTP 404" not in str(e):
                raise
    return data, chosen


def refresh(catalog: list[dict], territory: str = "SA", soft: bool = True, fetch=None, year: str | None = None,
            today: str | None = None) -> tuple[dict[str, dict], list[str], str | None]:
    """Returns ({catalog code: {"rate", "basis", "year", "hs6", "lines", "min", "max"}}, messages, year used)."""
    hs6: list[str] = []
    for r in catalog:
        h = re.sub(r"\D", "", r["code"])[:6]
        if h not in hs6:
            hs6.append(h)
    try:
        data, y = fetch_rates(territory, hs6, year=year, fetch=fetch, today=today)
    except FetchError as e:
        if not soft:
            raise
        return {}, [f"WITS {territory}: {e}"], None
    out: dict[str, dict] = {}
    msgs: list[str] = []
    for r in catalog:
        h = re.sub(r"\D", "", r["code"])[:6]
        d = data.get(h)
        if not d:
            msgs.append(f"WITS {territory} {y}: no applied rate for HS {h} ({r['code']}); the curated rate is kept")
            continue
        rec = {"year": y, "hs6": h, "lines": d["lines"], "min": d["min"], "max": d["max"], "avg": d["avg"]}
        if d["min"] == d["max"]:
            out[r["code"]] = {"rate": d["min"], "basis": f"official-wits-{y}", **rec}
        else:
            out[r["code"]] = {"rate": d["max"], "basis": f"derived-wits-max-{y}", **rec}
            msgs.append(f"WITS {territory} {y}: the {d['lines']} national lines under HS {h} ({r['code']}) range from "
                        f"{fmt(d['min'])}% to {fmt(d['max'])}%; the highest is used until the national code is confirmed")
    return out, msgs, y
