"""US duty flags for every catalog line, worked out from the official lists in data/curated/us_lists.json.

Usage (from the pipeline/ directory):
    python3 -m evtariff.us_flags            # compare hs_catalog.csv with the official lists (exit 1 on a difference)
    python3 -m evtariff.us_flags --write    # write the columns into hs_catalog.csv

Columns:
    us_301         China Section 301 rate in %          us_301_list   the list it comes from (1, 2, 3, 4A, 4B, 2024, none, assumed)
    us_232_auto    Y when it is a Section 232 car part  us_232_metal  metal (50%), deriv (25%), temp (15% in total) or blank
    us_fl301_ex    Y when exempt from the forced-labor Section 301 duty, whatever the origin
    us_br301_ex    Y when exempt from the Brazil Section 301 duty
    us_338_ca      Y when goods of Canada pay the Section 338 duty
    us_cert        Y when a metals duty applies and the importer may instead declare the part for US vehicle production
"""
from __future__ import annotations

import argparse
import sys
from functools import lru_cache

from .util import CURATED, num, read_csv, read_json, write_csv

COLUMNS = ["us_301", "us_301_list", "us_232_auto", "us_232_metal", "us_fl301_ex", "us_br301_ex", "us_338_ca", "us_cert"]
# The declared-car-part route is closed to chapters 72, 73 and 76. Raw copper shapes stay out as well: they are not vehicle parts yet.
NO_CERT = ("72", "73", "76", "7401", "7402", "7403", "7404", "7405", "7406", "7407", "7408", "7409", "7410", "7411")


def digits(code: str) -> str:
    return "".join(ch for ch in code if ch.isdigit())


class Lists:
    def __init__(self, raw: dict):
        self.raw = raw
        self.sets = {k: {digits(c) for line in v["codes"] for c in line.split()} for k, v in raw["lists"].items()}
        self.review = {digits(c): int(rate) for rate, lines in raw["cn301_2024"]["rates"].items() for line in lines for c in line.split()}
        self.renumbered = {digits(k): digits(v) for k, v in raw["cn301_renumbered"].items() if not k.startswith("_")}
        self.partial = {digits(k): v for k, v in raw["cn301_partial"].items() if not k.startswith("_")}
        self.none = {digits(c) for c in raw["cn301_none"]["codes"]}
        self.assumed = {digits(c) for c in raw["cn301_assumed"]["codes"]}

    def on(self, name: str, code: str) -> bool:
        """True when the code, or a shorter code that covers it, is on the list."""
        c, s = digits(code), self.sets[name]
        return any(c[:n] in s for n in (4, 6, 8, 10))

    def china(self, code: str) -> tuple[float | None, str]:
        c = digits(code)
        if c in self.partial:
            lst = self.partial[c]
            return (7.5 if lst == "4A" else 25.0), lst
        for look in (c, self.renumbered.get(c), c[:8], self.renumbered.get(c[:8])):
            if look and look in self.review:
                return float(self.review[look]), "2024"
        for look in (c[:8], self.renumbered.get(c[:8])):
            if not look:
                continue
            for lst, rate in (("1", 25.0), ("2", 25.0), ("3", 25.0), ("4A", 7.5), ("4B", 0.0)):
                if look in self.sets["cn301_" + lst]:
                    return rate, lst
        if c[:8] in self.none:
            return 0.0, "none"
        if c[:8] in self.assumed:
            return float(self.raw["cn301_assumed"]["rate"]), "assumed"
        return None, "unknown"

    def flags(self, code: str) -> dict:
        rate, lst = self.china(code)
        metal = "metal" if self.on("metals_50", code) else "deriv" if self.on("metals_25", code) else "temp" if self.on("metals_15", code) else ""
        auto = "Y" if self.on("auto_parts", code) else "N"
        cert = bool(metal) and auto == "N" and not self.on("truck_parts", code) and not digits(code).startswith(NO_CERT)
        yes = lambda name: "Y" if self.on(name, code) else ""
        return {"us_301": "" if rate is None else f"{rate:g}", "us_301_list": lst, "us_232_auto": auto, "us_232_metal": metal,
                "us_fl301_ex": yes("fl301_exempt"), "us_br301_ex": yes("br301_exempt"), "us_338_ca": yes("ca338"), "us_cert": "Y" if cert else ""}


@lru_cache(maxsize=1)
def official() -> Lists:
    return Lists(read_json(CURATED / "us_lists.json"))


def compare(rows: list[dict], lists: Lists | None = None) -> list[str]:
    """Differences between the catalog and the official lists, one line of text each."""
    lists, out = lists or official(), []
    for r in rows:
        want = lists.flags(r["code"])
        for col in COLUMNS:
            have = r.get(col)
            same = (num(have) or 0.0) == (num(want[col]) or 0.0) if col == "us_301" else (have or "") == want[col]
            if want["us_301_list"] == "unknown" and col in ("us_301", "us_301_list"):
                out.append(f"{r['code']}: not found on any China list; add it to us_lists.json") if col == "us_301" else None
            elif not same:
                out.append(f"{r['code']}: {col} is {have!r}, the official lists give {want[col]!r}")
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="US duty flags from the official lists")
    ap.add_argument("--write", action="store_true", help="write the flags into hs_catalog.csv")
    a = ap.parse_args(argv)
    path = CURATED / "hs_catalog.csv"
    rows = read_csv(path)
    diffs = compare(rows)
    if a.write:
        fields = list(rows[0].keys())
        for col in COLUMNS:
            if col not in fields:
                fields.insert(fields.index("us_232_metal") + 1 if col != "us_301_list" else fields.index("us_301") + 1, col)
        for r in rows:
            f = official().flags(r["code"])
            if f["us_301_list"] == "unknown":
                raise SystemExit(f"{r['code']}: not found on any China list")
            r.update(f)
        write_csv(path, rows, fields)
        print(f"hs_catalog.csv: {len(rows)} lines, {len(diffs)} values updated")
        return 0
    for d in diffs:
        print(d)
    print(f"{len(rows)} lines checked, {len(diffs)} differences")
    return 1 if diffs else 0


if __name__ == "__main__":
    sys.exit(main())
