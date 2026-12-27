"""Federal Register API v1 connector: finds new tariff actions that touch the HTS lines in use.

API: https://www.federalregister.gov/developers/documentation/api/v1
  GET https://www.federalregister.gov/api/v1/documents.json
      ?conditions[term]=...&conditions[agencies][]=...&conditions[publication_date][gte]=YYYY-MM-DD
      &conditions[type][]=RULE&conditions[type][]=PRESDOCU&conditions[type][]=NOTICE
      &fields[]=document_number&fields[]=title&...&order=newest&per_page=100

What to ask for is in data/curated/notices.json, which the update button in the app uses too. The full text, with the
annexes that list tariff codes, comes from the government's archive (govinfo.gov), which is open to programs;
federalregister.gov sends automated full-text requests to a bot check.

The connector never edits curated measures by itself: new documents are listed in the refresh report and
in alerts so an analyst can update data/curated/measures.json (status, rate, effective date) and cite them.
"""
from __future__ import annotations

import re
from typing import Iterable

from ..util import CURATED, read_json
from .http import FetchError, get

API = "https://www.federalregister.gov/api/v1/documents.json"
ARCHIVE = "https://www.govinfo.gov/content/pkg/FR-{date}/html/{number}.htm"
SOURCE_ID = "SRC-FR-API"

FIELDS = ["document_number", "title", "type", "abstract", "publication_date", "effective_on", "html_url", "agencies", "citation"]
HTS_RE = re.compile(r"\b(\d{4})\.(\d{2})(?:\.(\d{2})(\d{2})?)?\b")


def extract_hts(text: str) -> list[str]:
    """All HTS-looking codes in a text: 8507.60, 8507.60.00, 8507.60.0010 (Chapter 99 included)."""
    out = []
    for m in HTS_RE.finditer(text or ""):
        code = m.group(1) + "." + m.group(2) + ("." + m.group(3) + (m.group(4) or "") if m.group(3) else "")
        if code not in out:
            out.append(code)
    return out


def search(since: str, term: str | None = None, agencies: Iterable[str] = (), per_page: int = 100) -> list[dict]:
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
            "agencies": [a.get("slug") or a.get("name") for a in (r.get("agencies") or []) if isinstance(a, dict)],
            "citation": r.get("citation"),
            "hts_codes": extract_hts(text),
        })
    return docs


def scan_full_text(doc: dict, max_bytes: int = 3_000_000) -> tuple[list[str], bool]:
    """Fetch the document's text from the archive and return (every HTS code found, read ok). A document of today may not
    be there yet: then the codes of its title and abstract are kept and it is marked unread."""
    date, number = doc.get("publication_date"), doc.get("document_number")
    if not (date and number):
        return doc.get("hts_codes", []), False
    try:
        body = get(ARCHIVE.format(date=date, number=number), "federal_register", accept="text/html", timeout=60, retries=2).body[:max_bytes]
    except FetchError:
        return doc.get("hts_codes", []), False
    codes = extract_hts(body.decode("utf-8", errors="replace"))
    return sorted(set(codes) | set(doc.get("hts_codes", []))), True


def refresh(since: str, soft: bool = True, full_text: bool = True, limit_full_text: int = 60, ask: dict | None = None,
            read: dict[str, dict] | None = None) -> tuple[list[dict], list[str]]:
    """Every notice since `since` that the questions of notices.json find, newest first. `read` holds documents of an
    earlier run by number: what was read then is not fetched again."""
    ask = ask or read_json(CURATED / "notices.json")
    skip = re.compile("|".join(ask["skip"]), re.I)
    seen: dict[str, dict] = {}
    errors: list[str] = []
    for q in ask["queries"]:
        try:
            for d in search(since, q["term"], q["agencies"]):
                title = d.get("title") or ""
                if not skip.search(title) and re.search(q.get("keep", ""), title, re.I):
                    seen.setdefault(d["document_number"], {**d, "query": q["id"]})
        except (FetchError, ValueError) as e:
            errors.append(f"Federal Register '{q['id']}': {e}")
            if not soft:
                raise
    docs = sorted(seen.values(), key=lambda d: (d.get("publication_date") or "", d.get("document_number") or ""), reverse=True)
    if full_text:
        todo = []
        for d in docs:
            old = (read or {}).get(d["document_number"])
            if old and old.get("full_text_read"):
                d["hts_codes"], d["full_text_read"] = old["hts_codes"], True
            else:
                todo.append(d)
        for d in todo[:limit_full_text]:
            d["hts_codes"], d["full_text_read"] = scan_full_text(d)
        unread = [d for d in docs if not d.get("full_text_read")]
        if unread:
            errors.append(f"Federal Register full text: {len(unread)} of {len(docs)} documents are not in the archive yet or could not be read; "
                          "their HTS codes come from the title and abstract only")
    return docs, errors
