"""Minimal HTTP client for the connectors (stdlib only).

- Generic User-Agent (no personal contact details are sent).
- Retries with exponential backoff on network errors and 429/5xx.
- Every successful response is cached under data/raw/<source>/<YYYY-MM-DD>/ with a SHA-256,
  so a snapshot can always be traced back to the exact bytes it was built from.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from pathlib import Path

from ..util import ROOT

RAW = ROOT / "data" / "raw"
USER_AGENT = "evtariff-pipeline/1.0 (tariff snapshot builder)"


@dataclass
class Fetched:
    url: str
    status: int
    body: bytes
    sha256: str
    fetched_at: str
    cache_path: str | None = None
    headers: dict = field(default_factory=dict)

    def json(self):
        return json.loads(self.body.decode("utf-8"))

    def text(self) -> str:
        return self.body.decode("utf-8", errors="replace")


class FetchError(RuntimeError):
    pass


def _slug(url: str) -> str:
    p = urllib.parse.urlparse(url)
    s = re.sub(r"[^A-Za-z0-9._-]+", "_", (p.path + ("_" + p.query if p.query else "")).strip("/"))
    return s[:150] or "index"


def get(url: str, source: str, params: dict | None = None, timeout: float = 30, retries: int = 4,
        cache: bool = True, accept: str = "application/json") -> Fetched:
    """GET `url` (with optional query params). Raises FetchError after the last retry."""
    if params:
        url = url + ("&" if "?" in url else "?") + urllib.parse.urlencode(params, doseq=True)
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                body = resp.read()
                status = resp.status
                headers = dict(resp.headers.items())
            digest = hashlib.sha256(body).hexdigest()
            now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
            cache_path = None
            if cache:
                d = RAW / source / now[:10]
                d.mkdir(parents=True, exist_ok=True)
                f = d / (_slug(url) + "." + digest[:10])
                f.write_bytes(body)
                (d / (f.name + ".meta.json")).write_text(json.dumps({"url": url, "status": status, "sha256": digest,
                                                                     "fetched_at": now}, indent=1))
                cache_path = str(f.relative_to(ROOT))
            return Fetched(url, status, body, digest, now, cache_path, headers)
        except urllib.error.HTTPError as e:  # 4xx are final except 429
            last_err = e
            if e.code not in (429, 500, 502, 503, 504):
                raise FetchError(f"{url}: HTTP {e.code}") from e
        except (urllib.error.URLError, TimeoutError, ConnectionError, OSError) as e:
            last_err = e
            # A proxy or firewall refusal (e.g. "Tunnel connection failed: 403") will not succeed on retry.
            if "403" in str(getattr(e, "reason", e)) or "Forbidden" in str(getattr(e, "reason", e)):
                raise FetchError(f"{url}: blocked ({getattr(e, 'reason', e)})") from e
        time.sleep(min(2 ** attempt, 8))
    raise FetchError(f"{url}: {last_err}")
