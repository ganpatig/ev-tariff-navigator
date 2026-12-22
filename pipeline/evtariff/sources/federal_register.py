"""Federal Register API v1 connector: finds new tariff actions that touch the HTS lines in use.

API: https://www.federalregister.gov/developers/documentation/api/v1
  GET https://www.federalregister.gov/api/v1/documents.json
      ?conditions[term]=...&conditions[agencies][]=...&conditions[publication_date][gte]=YYYY-MM-DD
      &conditions[type][]=RULE&conditions[type][]=PRESDOCU&conditions[type][]=NOTICE
      &fields[]=document_number&fields[]=title&...&order=newest&per_page=100

The connector never edits curated measures by itself: new documents are listed in the refresh report and
in alerts so an analyst can update data/curated/measures.json (status, rate, effective date) and cite them.
"""
from __future__ import annotations

import re
from typing import Iterable

from .http import FetchError, get

API = "https://www.federalregister.gov/api/v1/documents.json"
SOURCE_ID = "SRC-FR-API"

# Agencies that publish US tariff actions (Federal Register agency slugs).
AGENCIES = [
    "trade-representative-office-of-united-states",   # Section 301
    "industry-and-security-bureau",                   # Section 232 inclusions, connected vehicles
    "international-trade-administration",             # AD/CVD orders and reviews
    "u-s-customs-and-border-protection",              # CSMS-backed rules, fees
    "executive-office-of-the-president",              # proclamations / executive orders (232, IEEPA, 122)
    "international-trade-commission",                 # HTS changes, injury determinations
]
TERMS = [
    '"section 232" automobile', '"section 301"', '"harmonized tariff schedule"', "antidumping lithium",
    "countervailing aluminum extrusions", '"heading 9903"', "electric vehicle tariff",
]
FIELDS = ["document_number", "title", "type", "abstract", "publication_date", "effective_on", "html_url", "pdf_url",
          "raw_text_url", "agencies", "citation"]
HTS_RE = re.compile(r"\b(\d{4})\.(\d{2})(?:\.(\d{2})(\d{2})?)?\b")


def extract_hts(text: str) -> list[str]:
    """All HTS-looking codes in a text: 8507.60, 8507.60.00, 8507.60.0010 (Chapter 99 included)."""
    out = []
    for m in HTS_RE.finditer(text or ""):
        code = m.group(1) + "." + m.group(2) + ("." + m.group(3) + (m.group(4) or "") if m.group(3) else "")
        if code not in out:
            out.append(code)
    return out


def search(since: str, term: str | None = None, agencies: Iterable[str] = AGENCIES, per_page: int = 100) -> list[dict]:
    params: list[tuple[str, str]] = [("conditions[publication_date][gte]", since), ("order", "newest"), ("per_page", str(per_page))]
    if term:
        params.append(("conditions[term]", term))
    for a in agencies:
        params.append(("conditions[agencies][]", a))
    for t in ("RULE", "PRORULE", "NOTICE", "PRESDOCU"):
        params.append(("conditions[type][]", t))
    for f in FIELDS:
        params.append(("fields[]", f))
    import urllib.parse
    url = API + "?" + urllib.parse.urlencode(params)
    data = get(url, "federal_register").json()
    return parse_results(data)


def parse_results(data: dict) -> list[dict]:
    docs = []
    for r in data.get("results", []) or []:
        text = " ".join(str(r.get(k) or "") for k in ("title", "abstract"))
        docs.append({
            "document_number": r.get("document_number"),
            "title": r.get("title"),
            "type": r.get("type"),
            "publication_date": r.get("publication_date"),
            "effective_on": r.get("effective_on"),
            "url": r.get("html_url"),
            "pdf_url": r.get("pdf_url"),
            "raw_text_url": r.get("raw_text_url"),
            "agencies": [a.get("slug") or a.get("name") for a in (r.get("agencies") or []) if isinstance(a, dict)],
            "citation": r.get("citation"),
            "hts_codes": extract_hts(text),
        })
    return docs


def scan_full_text(doc: dict, max_bytes: int = 3_000_000) -> tuple[list[str], bool]:
    """Fetch the document's raw text (annex tables list HTS codes) and return (every HTS code found, read ok).

    The site sends many automated full-text requests to a bot check (unblock.federalregister.gov); only the API
    is meant for programs. Then the codes from the title and abstract are kept and the document is marked unread."""
    if not doc.get("raw_text_url"):
        return doc.get("hts_codes", []), True
    try:
        body = get(doc["raw_text_url"], "federal_register", accept="text/plain").body[:max_bytes]
    except FetchError:
        return doc.get("hts_codes", []), False
    codes = extract_hts(body.decode("utf-8", errors="replace"))
    return sorted(set(codes) | set(doc.get("hts_codes", []))), True


def refresh(since: str, soft: bool = True, full_text: bool = True, limit_full_text: int = 25) -> tuple[list[dict], list[str]]:
    """Search all terms since `since`, de-duplicate, optionally scan full text for HTS codes."""
    seen: dict[str, dict] = {}
    errors: list[str] = []
    for term in TERMS:
        try:
            for d in search(since, term):
                seen.setdefault(d["document_number"], d)
        except (FetchError, ValueError) as e:
            errors.append(f"Federal Register '{term}': {e}")
            if not soft:
                raise
    docs = sorted(seen.values(), key=lambda d: d.get("publication_date") or "", reverse=True)
    if full_text:
        unread = 0
        for d in docs[:limit_full_text]:
            d["hts_codes"], d["full_text_read"] = scan_full_text(d)
            unread += not d["full_text_read"]
        if unread:
            errors.append(f"Federal Register full text: {unread} of {min(len(docs), limit_full_text)} documents could not be read "
                          "(the site sends automated full-text requests to a bot check); their HTS codes come from the title and abstract only")
    return docs, errors
