"""Shared helpers: canonical hashing, IO, and rate derivations."""
from __future__ import annotations

import csv
import hashlib
import json
import math
from pathlib import Path
from typing import Any, Iterable

ROOT = Path(__file__).resolve().parents[2]
CURATED = ROOT / "data" / "curated"
SNAPSHOTS = ROOT / "data" / "snapshots"
APP_DATA = ROOT / "app" / "js" / "data"
PRIVATE = ROOT / "private"  # full edition for own use; ignored by git

# Columns in hs_catalog.csv that hold MFN / general rates per importing territory.
RATE_COLUMNS = ["US", "EU", "UK", "CA", "MX", "JP", "KR", "CN", "TR", "MA", "TH", "IN", "SA"]
UKGT_BANDS = [0, 2, 4, 6, 8, 10, 12, 16]


def canonical(obj: Any) -> str:
    """Deterministic JSON used for hashing (sorted keys, no whitespace)."""
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def sha256(obj: Any) -> str:
    data = obj if isinstance(obj, (bytes, bytearray)) else canonical(obj).encode("utf-8")
    return hashlib.sha256(data).hexdigest()


def read_json(path: Path) -> Any:
    with open(path, encoding="utf-8") as fh:
        return json.load(fh)


# Data files end their lines with "\n" on every system: a rebuild on GitHub is compared with the committed file byte by byte.
def write_json(path: Path, obj: Any, indent: int | None = 1) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(obj, fh, ensure_ascii=False, indent=indent)
        fh.write("\n")


def read_csv(path: Path) -> list[dict[str, str]]:
    with open(path, encoding="utf-8", newline="") as fh:
        return list(csv.DictReader(fh))


def write_csv(path: Path, rows: Iterable[dict[str, Any]], fields: list[str]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=fields, extrasaction="ignore", lineterminator="\n")
        w.writeheader()
        for r in rows:
            w.writerow(r)


def num(value: str | None) -> float | None:
    """Parse a rate cell: '' -> None, 'Free' -> 0, '3.4' or '3.4%' -> 3.4."""
    if value is None:
        return None
    v = str(value).strip().replace("%", "")
    if v == "":
        return None
    if v.lower() in {"free", "0", "exempt"}:
        return 0.0
    try:
        return float(v)
    except ValueError:
        return None


def ukgt_from_eu(eu_rate: float | None) -> float | None:
    """UK Global Tariff simplification applied to an EU CET rate.

    Rates below 2% are removed; others are rounded down to the nearest standard
    band (2, 4, 6, 8, 10, 12, 16); above 16% the rate is floored to an integer.
    """
    if eu_rate is None:
        return None
    if eu_rate < 2:
        return 0.0
    if eu_rate >= 16:
        return float(math.floor(eu_rate))
    return float(max(b for b in UKGT_BANDS if b <= eu_rate))


def parse_hts_rate(text: str | None) -> float | None:
    """Parse an HTSUS 'general' column string such as '3.4%', 'Free', '2.5%' or '25%'.

    Compound/specific rates (e.g. '4.4¢/kg + 6%') return the ad valorem part only.
    """
    if text is None:
        return None
    t = text.strip()
    if not t:
        return None
    if t.lower().startswith("free"):
        return 0.0
    import re

    m = re.findall(r"(\d+(?:\.\d+)?)\s*%", t)
    if m:
        return float(m[-1])
    return None
