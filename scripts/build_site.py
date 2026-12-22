#!/usr/bin/env python3
"""Build the website: the app as one page, plus the picture shown when its link is shared.

    python3 scripts/build_site.py --url https://<owner>.github.io/<repo>/ [--out _site]

The GitHub Pages workflow runs this on every push to the main branch. Link previews (LinkedIn, Slack, Teams) need
absolute addresses, which is why the address is passed in.
"""
from __future__ import annotations

import argparse
import shutil
import sys
from html import escape
from pathlib import Path

import bundle

PREVIEW = bundle.ROOT / "docs" / "images" / "link-preview.png"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--url", required=True, help="where the site will live, e.g. https://name.github.io/ev-tariff-navigator/")
    ap.add_argument("--out", type=Path, default=bundle.ROOT / "_site")
    args = ap.parse_args(argv)
    url = args.url.rstrip("/") + "/"
    page = bundle.build()
    tags = {"og:url": url, "og:image": url + PREVIEW.name, "og:image:width": "1200", "og:image:height": "627",
            "og:image:alt": "An exploded electric car with each system coloured by its tariff"}
    head = "".join(f'<meta property="{k}" content="{escape(v, quote=True)}">\n' for k, v in tags.items())
    head += '<meta name="twitter:card" content="summary_large_image">\n' + f'<link rel="canonical" href="{escape(url, quote=True)}">\n'
    site = page.replace('<link rel="icon"', head + '<link rel="icon"', 1)
    if site == page:
        raise SystemExit("build_site: no place for the preview tags in app/index.html")
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "index.html").write_text(site, encoding="utf-8")
    (args.out / bundle.DEFAULT_OUT.name).write_text(page, encoding="utf-8")  # the copy to download and use offline
    shutil.copyfile(PREVIEW, args.out / PREVIEW.name)
    (args.out / ".nojekyll").write_text("", encoding="utf-8")
    print(f"build_site: wrote {args.out} for {url}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
