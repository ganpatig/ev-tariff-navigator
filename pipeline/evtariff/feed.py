"""The daily reading behind the app's "Refresh tariffs" button.

The website publishes, next to the app, the data files of this repository with the newest official rates on top. The app
downloads them when its user presses the button, and at no other time.

    python -m evtariff.feed --prev https://name.github.io/ev-tariff-navigator/feed --out ../_site/feed
    python -m evtariff.feed --prev … --out … --read none      # after a change to the data files: rebuild, ask no source
    node ../scripts/check_hts.js --feed ../_site/feed         # then: the extra duties of Chapter 99, and the checksum

Files in the feed:
    latest.json     what there is: when it was made, the day each source was last read, the data file and its SHA-256
    snapshot.json   the data the app takes over
    overlay.json    the last good reading of every rate, and
    hts.json        the rows of the US schedule that are compared: the next run starts from these two (--prev), so a source
                    that does not answer one day keeps its last figures

No person has reviewed a daily reading, and the app says so. The reviewed data is the snapshot in data/snapshots, which the
weekly pull request updates.
"""
from __future__ import annotations

import argparse
import copy
import datetime as dt
import shutil
import sys
import tempfile
from pathlib import Path

from .build_snapshot import build, load_curated
from .refresh import empty_overlay, load_overlay, refresh_live
from .sources import federal_register, uk_eu_tariff, usitc_hts
from .sources.http import FetchError, get
from .util import CURATED, SNAPSHOTS, canonical, read_json, write_json

SOURCES = {
    "us": ("US tariff schedule", usitc_hts.SOURCE_ID),
    "uk": ("UK tariff", uk_eu_tariff.SOURCE_ID["UK"]),
    "eu": ("EU tariff", uk_eu_tariff.SOURCE_ID["EU"]),
    "fr": ("US Federal Register", federal_register.SOURCE_ID),
}
NOTICE_DAYS = 60  # how far back the notices in the feed go; the app names the tariff codes each of them lists
FORMAT = 1  # of latest.json: raised when an older app could no longer read it


def previous(where: str | None) -> dict[str, dict]:
    """overlay.json and hts.json of the last run, from an address or a folder. A missing file is left out."""
    out: dict[str, dict] = {}
    for name in ("overlay.json", "hts.json") if where else ():
        try:
            if str(where).startswith(("http://", "https://")):
                out[name] = get(f"{str(where).rstrip('/')}/{name}", "feed", timeout=60, cache=False).json()
            elif (Path(where) / name).is_file():
                out[name] = read_json(Path(where) / name)
        except (FetchError, ValueError) as e:
            print(f"feed: no earlier {name}: {e}", file=sys.stderr)
    return out


def newest(a: dict, b: dict) -> dict:
    """Two overlays as one: every rate, source and connector from the one that was read later (a, if on the same day)."""
    out = copy.deepcopy(a)
    for code, terrs in (b.get("rates") or {}).items():
        mine = out.setdefault("rates", {}).setdefault(code, {})
        for t, rec in terrs.items():
            if t not in mine or str(rec.get("retrieved") or "") > str(mine[t].get("retrieved") or ""):
                mine[t] = rec
    later = {sid for sid, rec in (b.get("sources") or {}).items()
             if str(rec.get("retrieved") or "") > str(((out.get("sources") or {}).get(sid) or {}).get("retrieved") or "")}
    for sid in later:
        out.setdefault("sources", {})[sid] = b["sources"][sid]
    for key, (_, sid) in SOURCES.items():
        if sid in later and key in (b.get("connectors") or {}):
            out.setdefault("connectors", {})[key] = b["connectors"][key]
    docs = {d["document_number"]: d for d in (b.get("federal_register") or []) + (a.get("federal_register") or [])}
    out["federal_register"] = sorted(docs.values(), key=lambda d: (d.get("publication_date") or "", d["document_number"]), reverse=True)
    out["refreshed_at"] = max(str(a.get("refreshed_at") or ""), str(b.get("refreshed_at") or "")) or None
    return out


def make(out: Path, prev: str | None = None, read=tuple(SOURCES), today: str | None = None, curated: Path = CURATED) -> dict:
    """Write the feed into `out` and return latest.json (still without the data file's checksum)."""
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    last = previous(prev)
    own = curated / "live_overlay.json"
    ov = newest(load_overlay(own), last.get("overlay.json") or empty_overlay())
    data = load_curated(curated, overlay=False)
    # With nothing to read this still drops the rates of codes that are no longer in the catalog.
    today = today or now[:10]
    since = (dt.date.fromisoformat(today) - dt.timedelta(days=NOTICE_DAYS)).isoformat()
    _, rep = refresh_live(data, today=today, connectors=tuple(read), overlay=ov, fr_since=since)
    ov = rep["overlay"]
    sched = rep.get("schedule")
    if not (sched and sched["complete"]):  # part of a schedule would look as if headings had disappeared
        sched = last.get("hts.json")

    with tempfile.TemporaryDirectory() as tmp:
        cur = Path(tmp) / "curated"
        shutil.copytree(curated, cur, ignore=shutil.ignore_patterns("wits_overlay.json"))  # own use only, never published
        write_json(cur / "live_overlay.json", ov)
        pulled = max(s["retrieved"] for s in load_curated(cur)["sources"])
        snap = build(pulled.replace("-", ".") + "-live", now, curated=cur, out_root=Path(tmp) / "snapshots", app_out=Path(tmp) / "app", quiet=True)
    index = read_json(SNAPSHOTS / "index.json")
    checked = next(s for s in index["snapshots"] if s["snapshot_id"] == index["latest"])  # what a person last went through
    snap["meta"]["feed"] = {"made_at": now, "reviewed": checked["snapshot_id"], "reviewed_on": checked["pulled_at"]}

    by_id = {s["id"]: s for s in snap["sources"]}
    conn = ov.get("connectors") or {}
    latest = {"format": FORMAT, "made_at": now, "sources": [
        {"id": key, "name": name, "read": by_id[sid]["retrieved"],
         **{k: v for k in ("lines", "documents", "edition") if (v := (conn.get(key) or {}).get(k)) is not None}}
        for key, (name, sid) in SOURCES.items() if sid in by_id], "errors": rep["errors"][:40]}
    out.mkdir(parents=True, exist_ok=True)
    write_json(out / "overlay.json", ov, indent=None)
    if sched:
        write_json(out / "hts.json", sched, indent=None)
    (out / "snapshot.json").write_text(canonical(snap), encoding="utf-8", newline="\n")
    write_json(out / "latest.json", latest)
    return latest


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", type=Path, required=True, help="folder to write the feed into")
    ap.add_argument("--prev", help="address or folder of the last feed")
    ap.add_argument("--read", default=",".join(SOURCES), help="sources to read now, of us,uk,eu,fr; none to read nothing")
    args = ap.parse_args(argv)
    read = tuple(x.strip() for x in args.read.split(",") if x.strip() and x.strip() != "none")
    if set(read) - set(SOURCES):
        ap.error("--read takes us, uk, eu, fr or none")
    latest = make(args.out, args.prev, read)
    for s in latest["sources"]:
        n = f"{s['lines']} lines" if "lines" in s else f"{s.get('documents', 0)} notices"
        print(f"feed: {s['name']}: read {s['read']}, {n}" + (f" ({s['edition']})" if s.get("edition") else ""))
    for e in latest["errors"]:
        print("feed:", e, file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
