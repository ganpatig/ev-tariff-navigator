"""USITC Harmonized Tariff Schedule (HTSUS) connector.

Endpoints (USITC HTS REST API, see https://hts.usitc.gov/ "Developer" / reststop):
  GET https://hts.usitc.gov/reststop/exportList?from=0101&to=9999&format=JSON&styles=false   the whole schedule, 13 MB
  GET https://hts.usitc.gov/reststop/exportList?from=8507&to=8508&format=JSON&styles=false   one heading
  GET https://hts.usitc.gov/reststop/search?keyword=8507.60.00
  GET https://hts.usitc.gov/reststop/currentRelease                                         the edition in force

The whole schedule in one request is the normal way (`fetch_all`): it also brings Chapter 99, where the extra duties
are. The site is slow with programs and sometimes does not answer them at all, so the request may take minutes and is
tried a few times; `refresh` reads heading by heading if it still fails, for a limited time.

Each item has: htsno, indent, description, superior, units, general, special, other, footnotes,
quotaQuantity, additionalDuties. Duty rates live on the 8-digit "rate line"; 10-digit statistical
suffixes inherit the rate of their 8-digit parent, so `parse_items` walks up to the nearest row with a
non-empty `general` column.

Footnotes that cite Chapter 99 headings (e.g. 9903.88.xx = Section 301, 9903.94.xx = Section 232 autos,
9903.81/85 = Section 232 metals) are captured so the alert job can tell which BOM lines a change touches.
"""
from __future__ import annotations

import datetime as dt
import re
import time
from typing import Iterable

from ..util import parse_hts_rate
from .http import FetchError, Fetched, get

BASE = "https://hts.usitc.gov/reststop"
SOURCE_ID = "SRC-USITC-HTS"
CH99 = re.compile(r"\b99\d{2}\.\d{2}\.\d{2}\b")
SPI = re.compile(r"\(([A-Z+*,\s]+)\)")
EXTRA = "9903"      # temporary changes to the tariff: the headings of the Section 232, 301 and 338 duties
PATIENCE = 15 * 60  # seconds for the heading-by-heading way: what is not read by then waits for the next run


def digits(code: str) -> str:
    return re.sub(r"\D", "", code or "")


def fetch_all(retries: int = 3, timeout: float = 240) -> Fetched:
    """The whole schedule in one JSON file, as the site's own Export button gives it."""
    return get(f"{BASE}/exportList", "usitc_hts", {"from": "0101", "to": "9999", "format": "JSON", "styles": "false"}, timeout=timeout, retries=retries)


def fetch_release() -> str:
    """Name of the edition in force, such as '2026 HTS Revision 24'. Empty when the site does not answer."""
    try:
        return str(get(f"{BASE}/currentRelease", "usitc_hts", timeout=60, retries=2, cache=False).json().get("description") or "")
    except (FetchError, ValueError, AttributeError):
        return ""


def fetch_heading(heading4: str) -> Fetched:
    """Export one 4-digit heading as JSON."""
    nxt = f"{int(heading4) + 1:04d}"
    return get(f"{BASE}/exportList", "usitc_hts", {"from": heading4, "to": nxt, "format": "JSON", "styles": "false"}, timeout=60, retries=2)


def rows_of(f: Fetched) -> list[dict]:
    """The rows of an export or search result."""
    data = f.json()
    return data if isinstance(data, list) else data.get("results") or data.get("data") or []


def fetch_search(code: str) -> Fetched:
    return get(f"{BASE}/search", "usitc_hts", {"keyword": code})


def special_programs(special: str | None) -> list[str]:
    """'Free (A+,AU,B,BH,CA,CL,CO,D,E,IL,JO,KR,MA,MX,OM,P,PA,PE,S,SG)' -> ['A+','AU',...]."""
    if not special:
        return []
    out: list[str] = []
    for grp in SPI.findall(special):
        out += [s.strip() for s in grp.split(",") if s.strip()]
    return out


def parse_items(items: Iterable[dict], codes: Iterable[str]) -> dict[str, dict]:
    """Resolve the general rate for each wanted HTS code from an exportList/search result.

    Returns {code: {"general": float|None, "general_text", "special_programs", "chapter99", "rate_line", "description"}}.
    """
    rows = [i for i in items if i.get("htsno")]
    by_digits = {digits(i["htsno"]): i for i in rows}
    out: dict[str, dict] = {}
    for code in codes:
        d = digits(code)
        found = None
        # walk up: 10 -> 8 -> 6 digits, take the first row that carries a general rate
        for n in (len(d), 8, 6):
            cand = by_digits.get(d[:n])
            if cand and (cand.get("general") or "").strip():
                found = cand
                break
        if not found:
            continue
        foot_text = " ".join(str(f.get("value", "")) for f in (found.get("footnotes") or []) if isinstance(f, dict))
        extra = found.get("additionalDuties") or ""
        own = by_digits.get(d) or found
        out[code] = {
            "general": parse_hts_rate(found.get("general")),
            "general_text": found.get("general"),
            "special_programs": special_programs(found.get("special")),
            "chapter99": sorted(set(CH99.findall(foot_text + " " + str(extra)))),
            "rate_line": found.get("htsno"),
            "description": own.get("description"),
        }
    return out


def refresh(catalog: list[dict], soft: bool = True) -> tuple[dict[str, dict], list[dict], list[str], dict | None]:
    """The general rate of every catalog line. Returns (parsed, fetch_log, errors, schedule). schedule holds the rows that
    were read, for scripts/check_hts.js: {"release", "read_at", "complete", "rows"}, complete when every heading in use and
    Chapter 99 are in it; None when nothing could be read."""
    codes = [r["code"] for r in catalog if len(digits(r["code"])) >= 8]
    headings = sorted({digits(c)[:4] for c in codes})
    log: list[dict] = []
    errors: list[str] = []
    rows: list[dict] = []

    def take(f: Fetched) -> None:
        got = rows_of(f)
        if not got:
            raise ValueError("no rows in the answer")
        rows.extend(got)
        log.append({"source": SOURCE_ID, "url": f.url, "sha256": f.sha256, "fetched_at": f.fetched_at, "cache": f.cache_path, "rows": len(got)})

    try:
        take(fetch_all())
    except (FetchError, ValueError) as e:
        errors.append(f"USITC whole schedule: {e}")
        if not soft:
            raise
    if not rows:
        stop = time.monotonic() + PATIENCE
        for n, h in enumerate(headings + [EXTRA]):
            if time.monotonic() > stop:
                errors.append(f"USITC: {len(headings) + 1 - n} headings left out, the site was too slow")
                break
            try:
                take(fetch_heading(h))
            except (FetchError, ValueError) as e:
                errors.append(f"USITC heading {h}: {e}")
    if not rows:
        return {}, log, errors, None
    have = {digits(r.get("htsno"))[:4] for r in rows}
    schedule = {"release": fetch_release(), "read_at": dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z"),
                "complete": all(h in have for h in headings + [EXTRA]), "rows": rows}
    return parse_items(rows, codes), log, errors, schedule
