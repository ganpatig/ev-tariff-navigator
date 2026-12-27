"""Minimal HTTP client for the connectors (stdlib only).

- Generic User-Agent (no personal contact details are sent).
- Retries with exponential backoff on network errors and 429/5xx.
- Tries a server's IPv4 addresses first and gives each address a few seconds: one address that does not answer would
  otherwise cost 20 seconds on every request (seen with hts.usitc.gov).
- Asks for gzip, which makes the US tariff schedule about a tenth of the size. The SHA-256 is that of the plain content.
- Every successful response is cached under data/raw/<source>/<YYYY-MM-DD>/ with a SHA-256,
  so a snapshot can always be traced back to the exact bytes it was built from.
"""
from __future__ import annotations

import datetime as dt
import gzip
import hashlib
import http.client
import json
import re
import socket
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


def _connect(address, timeout=None, source_address=None, **_):
    """socket.create_connection with IPv4 first and at most 6 seconds per address."""
    limit = timeout if isinstance(timeout, (int, float)) else 30
    last: OSError | None = None
    for family, kind, proto, _name, addr in sorted(socket.getaddrinfo(*address, type=socket.SOCK_STREAM), key=lambda i: i[0] != socket.AF_INET):
        s = socket.socket(family, kind, proto)
        try:
            s.settimeout(min(limit, 6))
            if source_address:
                s.bind(source_address)
            s.connect(addr)
            s.settimeout(limit)
            return s
        except OSError as e:
            last = e
            s.close()
    raise last or OSError(f"no address found for {address[0]}")


class _Connection(http.client.HTTPSConnection):
    def __init__(self, *a, **kw):
        super().__init__(*a, **kw)
        self._create_connection = _connect


class _Https(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_Connection, req, context=self._context)


_OPENER = urllib.request.build_opener(_Https())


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
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept, "Accept-Encoding": "gzip"})
            with _OPENER.open(req, timeout=timeout) as resp:
                body = resp.read()
                status = resp.status
                headers = dict(resp.headers.items())
            if body[:2] == b"\x1f\x8b" and str(headers.get("Content-Encoding", "")).lower() == "gzip":
                body = gzip.decompress(body)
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
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, ConnectionError, OSError, EOFError) as e:
            last_err = e
            # A proxy or firewall refusal (e.g. "Tunnel connection failed: 403") will not succeed on retry.
            if "403" in str(getattr(e, "reason", e)) or "Forbidden" in str(getattr(e, "reason", e)):
                raise FetchError(f"{url}: blocked ({getattr(e, 'reason', e)})") from e
        time.sleep(min(2 ** attempt, 8))
    raise FetchError(f"{url}: {last_err}")
