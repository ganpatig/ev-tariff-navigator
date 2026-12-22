"""Webhook alerts: tell the owner of a saved BOM when a data change or a new Federal Register notice
touches one of its HTS lines, origins, plant or sales markets, or when one of its HTS codes is corrected.

Saved BOMs are the files the app exports: the brief's JSON export ("tariff-results-*.json") or the BOM CSV.

    python -m evtariff.alerts --old 2026.12.19-r1 --new 2027.01.05-r1 --bom saved/program-a.json \\
        --webhook https://hooks.example.com/... [--refresh-report report.json] [--dry-run]
    python -m evtariff.alerts --old ... --new ... --config alerts.json

alerts.json: {"subscriptions": [{"bom": "saved/program-a.json", "webhook_url_env": "EVTN_WEBHOOK_URL", "secret_env": "EVTN_WEBHOOK_SECRET"}]}
(use webhook_url_env so the URL stays in CI secrets; a literal "webhook_url" also works for local runs)

The POST body is JSON with a Slack/Teams-compatible "text" field plus structured "findings". When a secret is
configured the body is signed: header X-EVTN-Signature: sha256=<hex HMAC of the raw body>.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import hmac
import json
import os
import re
import urllib.request
from pathlib import Path

from .diff import diff_snapshots, load


def _d(code: str) -> str:
    return re.sub(r"\D", "", code or "")


def load_bom(path: str | Path) -> dict:
    p = Path(path)
    if p.suffix.lower() == ".csv":
        with open(p, encoding="utf-8", newline="") as fh:
            rows = list(csv.DictReader(fh))
        lines = [{"id": r.get("id") or r.get("part") or str(i), "name": r.get("part") or r.get("name") or "",
                  "hs": r.get("hs") or r.get("hs_code") or "", "origin": r.get("resolved_origin") or r.get("origin") or ""}
                 for i, r in enumerate(rows)]
        return {"name": p.stem, "assembly": None, "markets": [], "lines": lines}
    j = json.loads(p.read_text(encoding="utf-8"))
    prog = j.get("program") or {}
    lines = j.get("lines") or [{"id": b.get("id"), "name": b.get("name"), "hs": b.get("hs"), "origin": b.get("origin")} for b in j.get("bom", [])]
    return {"name": prog.get("name") or p.stem, "assembly": prog.get("assembly"),
            "markets": [m.get("code") for m in prog.get("markets", [])], "lines": lines}


def _territory(snapshot: dict, code: str | None) -> str | None:
    if not code:
        return None
    for c in snapshot["countries"]["countries"]:
        if c["code"] == code:
            return c["territory"]
    return code if code in snapshot["countries"]["territories"] else None


def _measure_hits_line(m: dict, line: dict, catalog: dict) -> bool:
    match = m.get("match") or {}
    hs = line.get("hs") or ""
    if match.get("hs_prefix"):
        pre = match["hs_prefix"] if isinstance(match["hs_prefix"], list) else [match["hs_prefix"]]
        if not any(_d(hs).startswith(_d(p)) for p in pre):
            return False
    if match.get("hs_flag"):
        row = catalog.get(hs)
        col, vals = match["hs_flag"].get("col"), match["hs_flag"].get("values", [])
        if not row or str(row.get(col)) not in [str(v) for v in vals]:
            return False
    origins = m.get("origins") or ["*"]
    if "*" not in origins and line.get("origin") not in origins:
        return False
    return True


def find_impacts(bom: dict, diff: dict, new: dict, fr_docs: list[dict] | None = None) -> list[dict]:
    plant = _territory(new, bom.get("assembly"))
    markets = {_territory(new, m) for m in bom.get("markets", [])}
    territories = ({plant} | markets) - {None}
    catalog = {r["code"]: r for r in new["hs_catalog"]}
    measures = {m["id"]: m for m in new["measures"]["measures"]}
    out: list[dict] = []
    for c in diff.get("hs_code_changes", []):
        lines = [l for l in bom["lines"] if l.get("hs") == c["old"]]
        if not lines:
            continue
        moves = [m for m in c["rates"] if not plant or m["territory"] == plant]
        what = "; ".join(f"{m.get('field') or 'rate'} into {m['territory']}: {m['old']} → {m['new']}" for m in moves)
        out.append({"kind": "hs_code", "severity": "serious", "hs": c["old"], "new_hs": c["new"],
                    "detail": f"HS code corrected: {c['old']} → {c['new']}. {c['reason']}".strip()
                              + (f" ({what})" if what else (f" (rate into {plant} unchanged)" if plant else "")),
                    "lines": [l["name"] for l in lines]})
    for r in diff["rates"]:
        lines = [l for l in bom["lines"] if l.get("hs") == r["code"]]
        if lines and (not plant or r["territory"] == plant):
            out.append({"kind": "rate", "severity": "serious", "hs": r["code"], "territory": r["territory"],
                        "detail": f"{r['code']} {r.get('field') or 'rate'} into {r['territory']}: {r['old']} → {r['new']}",
                        "lines": [l["name"] for l in lines]})
    for kind in ("added", "changed"):
        for m in diff["measures"][kind]:
            spec = measures.get(m["id"])
            if not spec or (territories and spec["dest"] not in territories):
                continue
            hit = [l["name"] for l in bom["lines"] if _measure_hits_line(spec, l, catalog)] if spec.get("scope") in ("part", "both") else []
            if hit or spec.get("scope") in ("vehicle", "both"):
                what = ", ".join(f"{k} {json.dumps(v['old'])} → {json.dumps(v['new'])}" for k, v in m.get("changes", {}).items()) or "new measure"
                out.append({"kind": "measure_" + kind, "severity": "critical" if kind == "added" else "serious", "measure": m["id"],
                            "detail": f"{spec['label']} ({spec['dest']}): {what}", "lines": hit[:20]})
    for kind in ("added", "changed", "removed"):
        for a in diff["agreements"][kind]:
            out.append({"kind": "agreement_" + kind, "severity": "warning", "agreement": a["id"], "detail": f"{a.get('label') or a['id']} {kind}", "lines": []})
    for v in diff["vehicle_rates"]:
        if v["territory"] in markets:
            out.append({"kind": "vehicle_rate", "severity": "serious", "territory": v["territory"], "detail": f"Vehicle duty data changed for {v['territory']}", "lines": []})
    for doc in fr_docs or []:
        cited = [_d(c) for c in doc.get("hts_codes", []) if len(_d(c)) >= 6 and not _d(c).startswith("99")]
        hits = sorted({l["name"] for l in bom["lines"] if l.get("hs") and any(_d(l["hs"]).startswith(c) for c in cited)})
        if hits:
            out.append({"kind": "federal_register", "severity": "warning", "document": doc.get("document_number"),
                        "detail": f"{doc.get('publication_date')}: {doc.get('title')} {doc.get('url') or ''}".strip(), "lines": hits[:20]})
    return out


def build_payload(bom: dict, impacts: list[dict], diff: dict) -> dict:
    head = f"EV Tariff Navigator: {len(impacts)} change(s) affect '{bom['name']}' (data {diff['from']} → {diff['to']})."
    body = [f"• [{i['severity']}] {i['detail']}" + (f" — lines: {', '.join(i['lines'][:5])}" if i.get("lines") else "") for i in impacts[:25]]
    return {"text": "\n".join([head] + body), "bom": bom["name"], "from": diff["from"], "to": diff["to"],
            "to_hash": diff["to_hash"], "findings": impacts}


def sign(body: bytes, secret: str) -> str:
    return "sha256=" + hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()


def send(url: str, payload: dict, secret: str | None = None, timeout: float = 15) -> int:
    body = json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json", "User-Agent": "evtariff-alerts/1.0"}
    if secret:
        headers["X-EVTN-Signature"] = sign(body, secret)
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status


def run(old_ref: str, new_ref: str, subscriptions: list[dict], fr_docs: list[dict] | None = None, dry_run: bool = False) -> list[dict]:
    old, new = load(old_ref), load(new_ref)
    diff = diff_snapshots(old, new)
    if fr_docs is None:  # a live build stores the Federal Register scan in the snapshot's refresh report
        fr_docs = ((new.get("meta") or {}).get("refresh") or {}).get("federal_register") or []
    results = []
    for sub in subscriptions:
        bom = load_bom(sub["bom"])
        impacts = find_impacts(bom, diff, new, fr_docs)
        res = {"bom": bom["name"], "impacts": len(impacts), "sent": False, "status": None}
        if impacts:
            payload = build_payload(bom, impacts, diff)
            res["payload"] = payload
            url = sub.get("webhook_url") or os.environ.get(sub.get("webhook_url_env") or "EVTN_WEBHOOK_URL")
            if not dry_run and url:
                secret = os.environ.get(sub.get("secret_env") or "EVTN_WEBHOOK_SECRET")
                res["status"] = send(url, payload, secret)
                res["sent"] = True
        results.append(res)
    return results


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--old", required=True)
    ap.add_argument("--new", required=True)
    ap.add_argument("--bom", action="append", default=[])
    ap.add_argument("--webhook", default=os.environ.get("EVTN_WEBHOOK_URL"))
    ap.add_argument("--config")
    ap.add_argument("--refresh-report", help="refresh report JSON (adds Federal Register documents)")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    if args.config:
        cfg = Path(args.config)
        subs = json.loads(cfg.read_text())["subscriptions"]
        for sub in subs:  # BOM paths in the config are relative to the config file, wherever the job runs
            if sub.get("bom") and not Path(sub["bom"]).is_absolute():
                sub["bom"] = str((cfg.resolve().parent / sub["bom"]).resolve())
    else:
        subs = [{"bom": b, "webhook_url": args.webhook} for b in args.bom]
    fr = json.loads(Path(args.refresh_report).read_text()).get("federal_register") if args.refresh_report else None
    for r in run(args.old, args.new, subs, fr, args.dry_run):
        print(json.dumps({k: v for k, v in r.items() if k != "payload"}), "\n" + (r.get("payload", {}).get("text", "") if args.dry_run else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
