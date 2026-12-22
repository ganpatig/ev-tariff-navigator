"""Official tariff schedules that governments publish as files: Canada, Mexico, Japan and China.

Each reader returns the most detailed national lines of the schedule with the general (MFN) rate in %:

    {"85076001": {"code": "8507.60.01", "rate": 0.0, "text": "Ex.", "desc": "De iones de litio."}, ...}

`rate` is None when the schedule states something other than a percentage (a specific duty, "prohibited").

    CA  CBSA Customs Tariff, complete Excel file (MFN column)
    MX  Tariff of the LIGIE law as in force, PDF of the Chamber of Deputies (import duty column)
    JP  Japan Customs tariff schedule, one HTML page per chapter (lowest of general, temporary and WTO rate)
    CN  Import and Export Tariff of the State Council Tariff Commission, PDF (MFN column, provisional rate where one applies)

pick() turns the national lines under one HS subheading into the rate of a catalog line. It never guesses: one rate
under the subheading, or a national line chosen in data/curated/national_lines.csv, is official; otherwise the
simple average is used and marked as derived.
"""
from __future__ import annotations

import html
import io
import re
import subprocess
import tempfile
from pathlib import Path

from .http import FetchError, get

TERRITORIES = ("CA", "MX", "JP", "CN")
SOURCE_ID = {"CA": "SRC-CA-TARIFF", "MX": "SRC-MX-TIGIE", "JP": "SRC-JP-TARIFF", "CN": "SRC-CN-TARIFF"}
# Canada and China publish each edition under its own address: set the new one here when it comes out.
CA_XLSX, CA_EDITION = "https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/2026/01-99/01-99-2026-3-eng.xlsx", "T2026-3 (1 December 2026)"
MX_PDF = "https://www.diputados.gob.mx/LeyesBiblio/pdf/LIGIE_2022.pdf"
JP_INDEX = "https://www.customs.go.jp/english/tariff/"
CN_PDF, CN_EDITION = "https://gss.mof.gov.cn/gzdt/zhengcefabu/202512/P020251231607833453633.pdf", "2026"


def digits(code: str) -> str:
    return re.sub(r"\D", "", code or "")


def percent(text: str | None) -> float | None:
    """'Free', 'Ex.', '6.5%', '(3.9%)', '10' -> number; anything else (specific duties) -> None."""
    t = re.sub(r"[\s()]", "", text or "")
    if not t:
        return None
    if re.fullmatch(r"(?i)free|ex\.?|exento|frei", t):
        return 0.0
    m = re.fullmatch(r"(\d+(?:\.\d+)?)%?", t)
    return float(m.group(1)) if m else None


# ---------------------------------------------------------------- readers

def parse_ca(xlsx: bytes) -> dict[str, dict]:
    import openpyxl
    ws = openpyxl.load_workbook(io.BytesIO(xlsx), read_only=True).worksheets[0]
    rows = ws.iter_rows(values_only=True)
    head = [str(c or "").strip() for c in next(rows)]
    c_code, c_desc, c_mfn = head.index("TARIFF"), head.index("DESC1"), head.index("MFN")
    out: dict[str, dict] = {}
    for r in rows:
        code, mfn = str(r[c_code] or "").strip(), str(r[c_mfn] or "").strip()
        if len(digits(code)) == 8 and mfn:  # the rate sits on the 8-digit tariff item
            out[digits(code)] = {"code": code, "rate": percent(mfn), "text": mfn, "desc": re.sub(r"\s+", " ", str(r[c_desc] or "")).strip()}
    return out


MX_UNITS = r"(?:Kg|KG|Pza|G|L|M2|M²|M3|M³|M|Cbza|Par|Jgo|KWh|Kwh|Millar|Barr|Decenas|Decena|Docenas|Prohibida)"
MX_RATE = r"(Ex\.|\d+(?:\.\d+)?|\S+)"
MX_LINE = re.compile(rf"^\s*(\d{{4}}\.\d{{2}}\.\d{{2}})\s+(.*?)\s*\b{MX_UNITS}\s+{MX_RATE}\s+{MX_RATE}\s*$")
MX_TAIL = re.compile(rf"^\s*(?:.*?\s{{2,}})?{MX_UNITS}\s+{MX_RATE}\s+{MX_RATE}\s*$")
MX_CODE = re.compile(r"\d{4}\.\d{2}\.\d{2}")


def parse_mx(text: str) -> dict[str, dict]:
    """Code, unit, import and export duty stand on one line, or the duties follow a line or two below the code when
    amendment notes ("Arancel modificado ... DOF ...") share the cell. Lists of codes in the decrees are skipped."""
    out: dict[str, dict] = {}
    wait, left = "", 0
    for line in text.splitlines():
        m = MX_LINE.match(line)
        if m:
            code, desc, rate, _ = m.groups()
            out[digits(code)] = {"code": code, "rate": percent(rate), "text": rate, "desc": re.sub(r"\s+", " ", desc).strip()}
            wait = ""
            continue
        codes = MX_CODE.findall(line)
        if len(codes) == 1 and re.match(r"^\s*\d{4}\.\d{2}\.\d{2}", line) and digits(codes[0]) not in out:
            wait, left = codes[0], 8
            out_desc = re.sub(r"\s+", " ", line.split(codes[0], 1)[1]).strip()
            continue
        if re.match(r"^\s*\d{4}\.\d{2}\s", line) or len(codes) > 1:
            wait = ""
        if wait:
            t = MX_TAIL.match(line)
            left -= 1
            if t and percent(t.group(1)) is not None:
                out[digits(wait)] = {"code": wait, "rate": percent(t.group(1)), "text": t.group(1), "desc": out_desc}
                wait = ""
            elif left <= 0:
                wait = ""
    return out


def parse_jp(pages: list[str]) -> dict[str, dict]:
    """Columns: H.S. code, statistical suffix, description, general, temporary, WTO rate, preferential rates.
    A rate printed on a parent row covers the rows below it until another general rate is printed."""
    out: dict[str, dict] = {}
    clean = lambda s: re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()
    for page in pages:
        hs = ""
        rates: list[str] = ["", "", ""]
        for row in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", page):
            cells = [clean(c) for c in re.findall(r"(?is)<td[^>]*>(.*?)</td>", row)]
            if len(cells) < 6:
                continue
            if re.fullmatch(r"\d{4}\.\d{2}", cells[0]):
                hs, rates = cells[0], ["", "", ""]
            elif re.fullmatch(r"\d{2}\.?\d{2}", cells[0]):
                hs, rates = "", ["", "", ""]
            own = cells[3:6]
            if own[0]:
                rates = own
            elif any(own):
                rates = [rates[0], own[1] or rates[1], own[2] or rates[2]]
            if not hs or not re.fullmatch(r"\d{3}", cells[1]):
                continue
            known = [n for n in (percent(x) for x in rates if x) if n is not None]
            out[digits(hs) + cells[1]] = {"code": f"{hs}-{cells[1]}", "rate": min(known) if known else None, "text": " / ".join(x for x in rates if x), "desc": cells[2]}
    return out


CN_LINE = re.compile(r"^\s*\d{1,5}\s+(\d{4}\.\d{4})\s*(\S.*?)?\s+(\d+(?:\.\d+)?)(?:\s*∆\s*(\d+(?:\.\d+)?))?(?:\s{2,}|\s*$)")
CN_BARE = re.compile(r"^\s*\d{1,5}\s+(\d{4}\.\d{4})\b\s*(.*)$")


def parse_cn(text: str) -> dict[str, dict]:
    """MFN column, with the provisional rate that applies instead of it in the same cell ("8∆5" = 8%, 5% this year).
    Provisional rates for part of a line (rows starting "ex") are left out."""
    out: dict[str, dict] = {}
    for line in text.splitlines():
        m = CN_LINE.match(line)
        if m:
            code, desc, rate, prov = m.groups()
            out[digits(code)] = {"code": code, "rate": float(prov if prov is not None else rate), "text": rate + ("∆" + prov if prov is not None else ""), "desc": (desc or "").strip()}
            continue
        b = CN_BARE.match(line)
        if b and digits(b.group(1)) not in out:
            out[digits(b.group(1))] = {"code": b.group(1), "rate": None, "text": "", "desc": b.group(2).strip()[:60]}
    return out


# ---------------------------------------------------------------- download

def pdf_text(body: bytes) -> str:
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "tariff.pdf"
        p.write_bytes(body)
        try:
            return subprocess.run(["pdftotext", "-layout", str(p), "-"], check=True, capture_output=True, timeout=600).stdout.decode("utf-8", "replace")
        except (OSError, subprocess.SubprocessError) as e:
            raise FetchError(f"pdftotext failed ({e}); install poppler-utils") from e


def fetch(terr: str, chapters: list[str], files: Path | None = None) -> tuple[dict[str, dict], str]:
    """National lines of one schedule and its edition. `files`: a folder with files downloaded earlier
    (ca.xlsx, mx.pdf, cn.pdf, jp/e_85.htm), read instead of downloading them again."""
    def body(name: str, url: str) -> bytes:
        p = files / name if files else None
        return p.read_bytes() if p and p.exists() else get(url, "national", timeout=300, cache=False).body

    if terr == "CA":
        return parse_ca(body("ca.xlsx", CA_XLSX)), CA_EDITION
    if terr == "MX":
        text = pdf_text(body("mx.pdf", MX_PDF))
        m = re.search(r"(?i)Fracciones arancelarias de la Tarifa[^\n]*?DOF\s+(\d{2}-\d{2}-\d{4})", text)
        return parse_mx(text), "tariff as amended on " + m.group(1) if m else "tariff in force"
    if terr == "JP":
        index = body("jp/index.html", JP_INDEX).decode("utf-8", "replace")
        editions = sorted(set(re.findall(r"(\d{4}_\d{2}_\d{2})/index\.htm", index)))
        if not editions:
            raise FetchError("no edition listed on the Japan Customs tariff page")
        ed = editions[-1]
        pages = [body(f"jp/e_{c}.htm", f"{JP_INDEX}{ed}/data/e_{c}.htm").decode("utf-8", "replace") for c in chapters]
        return parse_jp(pages), ed.replace("_", "-")
    if terr == "CN":
        return parse_cn(pdf_text(body("cn.pdf", CN_PDF))), CN_EDITION
    raise ValueError(terr)


# ---------------------------------------------------------------- rate of a catalog line

def pick(lines: dict[str, dict], hs6: str, chosen: str = "") -> dict | None:
    """Rate of one catalog line from the national lines under its subheading (None: nothing usable)."""
    key = digits(chosen)
    if key:
        got = [v for k, v in lines.items() if k.startswith(key)]
        rates = {v["rate"] for v in got}
        if len(rates) == 1 and None not in rates:
            return {"rate": rates.pop(), "basis": "official-national", "code": chosen, "lines": len(got)}
        return None
    got = [v for k, v in lines.items() if k.startswith(digits(hs6))]
    known = [v["rate"] for v in got if v["rate"] is not None]
    if not known:
        return None
    lo, hi = min(known), max(known)
    if lo == hi and len(known) == len(got):
        return {"rate": lo, "basis": "official-national", "code": got[0]["code"] if len(got) == 1 else "", "lines": len(got)}
    return {"rate": round(sum(known) / len(known), 2), "basis": "derived-national-avg", "code": "", "lines": len(got), "min": lo, "max": hi}
