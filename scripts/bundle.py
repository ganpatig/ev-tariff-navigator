#!/usr/bin/env python3
"""Build dist/ev-tariff-navigator.html: the whole app (CSS, scripts, data snapshot) in one file.

The single file opens straight from disk (double-click), can be e-mailed or put on a shared drive and needs no server.
It goes online only when its Refresh tariffs button is pressed, and its content security policy lets it reach two
addresses: the daily reading (evtn:feed) and the Federal Register. The development copy under app/ stays split into
plain files.

With --artifact it also writes dist/artifact/index.html, the entry page for hosting app/ as a Claude artifact: it is
app/index.html with the vendored three.js swapped for the identical npm file on jsDelivr, pinned by a
subresource-integrity hash computed from app/vendor/three.min.js (a changed CDN file is refused by the browser).

The links "Get the newest version" and "Report an error" in the app come from package.json (homepage, bugs.url) or
from the environment variables EVTN_HOME and EVTN_ISSUES; without them the app leaves the links out. The daily reading
is the folder feed/ under that homepage, or EVTN_FEED.

Usage:  python3 scripts/bundle.py [--out dist/ev-tariff-navigator.html] [--artifact] [--full]
  --full   the private full edition: private/app/snapshot.js (evtariff.build_snapshot --full) into
           private/ev-tariff-navigator.html, for your own use only
"""
from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import re
import sys
from html import escape
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
DEFAULT_OUT = ROOT / "dist" / "ev-tariff-navigator.html"
ARTIFACT_INDEX = ROOT / "dist" / "artifact" / "index.html"
PRIVATE = ROOT / "private"
CSP_RE = re.compile(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n')
FEED_RE = re.compile(r'<meta name="evtn:feed" content="([^"]*)">\n')
THREE_TAG = '<script src="vendor/three.min.js"></script>'
ARTIFACT_SEARCH = ("EV Tariff Navigator: a free tariff planning tool for EV supply managers. Pick your automaker to load its public factory list (20 automakers, about 150 plants), choose a main factory and one to compare, "
                   "and see the HTS tariff code and the tariff % for every system, subsystem and part from every sourcing country, the lowest-tariff "
                   "supplier countries, and the total tariff on the car in each market. "
                   "Look up more than 750 parts by any of 12,000 names, abbreviations or codes, pick systems on an exploded 3D EV, run what-if "
                   "scenarios and export a report. Percentages and codes only; not legal advice; not endorsed by any automaker.")

SCRIPT_RE = re.compile(r'<script src="([^"]+)"></script>')
STYLE_RE = re.compile(r'<link rel="stylesheet" href="(css/[^"]+)">')


def _inline_js(text: str) -> str:
    # A literal "</script" inside a script would end the element early.
    return text.replace("</script", "<\\/script").replace("<!--", "<\\!--")


def _inline_css(text: str) -> str:
    return text.replace("</style", "<\\/style")


def links() -> dict[str, str]:
    """Where this build lives, where errors are reported and where the daily reading is: meta tags the app reads."""
    pkg = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
    bugs = pkg.get("bugs")  # package.json allows both forms: {"url": …} and a plain address
    home = (pkg.get("homepage") or "").rstrip("/")
    return {"evtn:home": os.environ.get("EVTN_HOME") or pkg.get("homepage") or "",
            "evtn:issues": os.environ.get("EVTN_ISSUES") or (bugs.get("url") if isinstance(bugs, dict) else bugs) or "",
            "evtn:feed": os.environ.get("EVTN_FEED") or (home + "/feed/" if home else "")}


def with_links(html: str) -> str:
    """The tags of this build. Its feed replaces the one in app/index.html, also in the list of addresses the page may read."""
    got = links()
    feed = FEED_RE.search(html)
    if not feed:
        raise SystemExit("bundle: no evtn:feed tag in app/index.html")
    was, now = (urlsplit(u) for u in (feed.group(1), got["evtn:feed"]))
    if now.scheme not in ("https", "") or re.search(r"[\s;'\"]", got["evtn:feed"]):
        raise SystemExit("bundle: EVTN_FEED must be an https address")
    old, new = f" {was.scheme}://{was.netloc}", f" https://{now.netloc}" if now.netloc else ""
    html = CSP_RE.sub(lambda m: m.group(0).replace(old, new), FEED_RE.sub("", html))
    tags = "".join(f'<meta name="{k}" content="{escape(v, quote=True)}">\n' for k, v in got.items() if v)
    return html.replace('<meta name="theme-color"', tags + '<meta name="theme-color"', 1)


def build(full: bool = False) -> str:
    html = with_links((APP / "index.html").read_text(encoding="utf-8"))
    missing: list[str] = []

    def css(m: re.Match) -> str:
        path = APP / m.group(1)
        if not path.exists():
            missing.append(m.group(1))
            return m.group(0)
        return "<style>\n" + _inline_css(path.read_text(encoding="utf-8")) + "\n</style>"

    def js(m: re.Match) -> str:
        src = m.group(1)
        if src.startswith(("http://", "https://", "//")):
            return m.group(0)
        path = PRIVATE / "app" / "snapshot.js" if full and src == "js/data/snapshot.js" else APP / src
        if not path.exists():
            missing.append(src)
            return m.group(0)
        return "<script>/* " + src + " */\n" + _inline_js(path.read_text(encoding="utf-8")) + "\n</script>"

    html = STYLE_RE.sub(css, html)
    html = SCRIPT_RE.sub(js, html)
    if missing:
        raise SystemExit("bundle: missing files: " + ", ".join(missing))

    snaps = (PRIVATE if full else ROOT / "data") / "snapshots"
    index = json.loads((snaps / "index.json").read_text(encoding="utf-8"))
    manifest = json.loads((snaps / index["latest"] / "manifest.json").read_text(encoding="utf-8"))
    stamp = (
        "<!-- EV Tariff Navigator single-file build | snapshot " + manifest.get("snapshot_id", index["latest"])
        + " | snapshot sha256 " + manifest.get("snapshot_hash", "")[:16]
        + " | generated by scripts/bundle.py from app/ (edit the files under app/, not this one) -->\n"
    )
    return html.replace("<!DOCTYPE html>\n", "<!DOCTYPE html>\n" + stamp, 1)


def build_artifact_index() -> str:
    """app/index.html with three.js loaded from jsDelivr (same bytes as the vendored copy, SRI-pinned). The artifact
    viewer sets its own content security policy, so the page's own is left out."""
    html = CSP_RE.sub("", with_links((APP / "index.html").read_text(encoding="utf-8")))
    html = html.replace('<link rel="stylesheet"', f'<meta name="claude:search" content="{ARTIFACT_SEARCH}">\n<link rel="stylesheet"', 1)
    lib = (APP / "vendor" / "three.min.js").read_bytes()
    # The UMD build opens with `"use strict";const <v>="149"` and later exports `REVISION=<v>`.
    m = re.search(rb'"use strict";const (\w+)="(\d{3})"', lib[:2000])
    version = "0." + m.group(2).decode() + ".0" if m and b"REVISION=" + m.group(1) + b"," in lib else None
    if not version or html.count(THREE_TAG) != 1:
        raise SystemExit("bundle: cannot derive the three.js version or find its script tag in app/index.html")
    sri = "sha384-" + base64.b64encode(hashlib.sha384(lib).digest()).decode()
    tag = (f'<script src="https://cdn.jsdelivr.net/npm/three@{version}/build/three.min.js" integrity="{sri}" '
           'crossorigin="anonymous"></script>')
    return html.replace(THREE_TAG, tag)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path)
    ap.add_argument("--artifact", action="store_true", help="also write dist/artifact/index.html")
    ap.add_argument("--full", action="store_true", help="the private full edition, for your own use only")
    args = ap.parse_args(argv)
    args.out = args.out or (PRIVATE / DEFAULT_OUT.name if args.full else DEFAULT_OUT)
    html = build(args.full)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(html, encoding="utf-8")
    if args.artifact:
        ARTIFACT_INDEX.parent.mkdir(parents=True, exist_ok=True)
        ARTIFACT_INDEX.write_text(build_artifact_index(), encoding="utf-8")
        print(f"bundle: wrote {ARTIFACT_INDEX.relative_to(ROOT)} (artifact entry page, three.js from jsDelivr with SRI)")
    digest = hashlib.sha256(html.encode("utf-8")).hexdigest()[:12]
    print(f"bundle: wrote {args.out.relative_to(ROOT) if args.out.is_relative_to(ROOT) else args.out} "
          f"({len(html.encode('utf-8')) / 1024:.0f} KiB, sha256 {digest})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
