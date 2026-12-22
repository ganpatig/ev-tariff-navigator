"""Load a built snapshot into Postgres (schema: db/schema.sql).

    python -m evtariff.db_load 2026.12.19-r1 --emit-sql /tmp/load.sql     # no database needed
    python -m evtariff.db_load 2026.12.19-r1 --dsn postgresql://user@host/db --schema   # needs `pip install psycopg[binary]`

Loading is idempotent: the snapshot's rows are deleted (cascade) and re-inserted inside one transaction.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from .util import ROOT, SNAPSHOTS, read_csv, read_json

SCHEMA = ROOT / "db" / "schema.sql"


def lit(v) -> str:
    """SQL literal with safe quoting (used for --emit-sql; the DSN path uses bound parameters)."""
    if v is None or v == "":
        return "NULL"
    if isinstance(v, bool):
        return "TRUE" if v else "FALSE"
    if isinstance(v, (int, float)):
        return repr(v)
    if isinstance(v, (dict, list)):
        return "'" + json.dumps(v, ensure_ascii=False).replace("'", "''") + "'::jsonb"
    return "'" + str(v).replace("'", "''") + "'"


def _date(v):
    return v if isinstance(v, str) and len(v) == 10 and v[4] == "-" else None


def rows_for(snapshot: dict, records: list[dict]) -> list[tuple[str, list[str], list[tuple]]]:
    m = snapshot["meta"]
    sid = m["snapshot_id"]
    out: list[tuple[str, list[str], list[tuple]]] = []
    out.append(("snapshot", ["snapshot_id", "version", "label", "pulled_at", "built_at", "snapshot_hash", "mode", "schema_version", "meta"],
                [(sid, m["version"], m["label"], m["pulled_at"], m["built_at"], m["snapshot_hash"], m["mode"], m["schema_version"], m)]))
    out.append(("source", ["snapshot_id", "source_id", "jurisdiction", "agency", "title", "url", "published", "retrieved", "verification", "notes"],
                [(sid, s["id"], s["jurisdiction"], s["agency"], s["title"], s.get("url"), s.get("published"), s["retrieved"], s["verification"], s.get("notes"))
                 for s in snapshot["sources"]]))
    out.append(("hs_line", ["snapshot_id", "hts_code", "hs6", "description", "eu_cn", "us_301", "us_301_list", "us_232_auto", "us_232_metal", "us_cert", "us_338_ca", "us_br301_ex", "us_fl301_ex", "conf_us", "conf_eu", "note"],
                [(sid, r["code"], r["hs6"], r["desc"], r.get("eu_cn"), r.get("us_301", 0), r.get("us_301_list"), r["us_232_auto"], r.get("us_232_metal"),
                  r.get("us_cert"), r.get("us_338_ca"), r.get("us_br301_ex"), r.get("us_fl301_ex"), r.get("conf_us"), r.get("conf_eu"), r.get("note"))
                 for r in snapshot["hs_catalog"]]))
    out.append(("mfn_rate", ["snapshot_id", "hts_code", "territory", "rate_pct", "basis"],
                [(sid, r["code"], t, v, r["basis"].get(t)) for r in snapshot["hs_catalog"] for t, v in r["rates"].items() if v is not None]))
    out.append(("measure", ["snapshot_id", "measure_id", "dest", "scope", "category", "label", "status", "conf", "effective", "expires", "stacking", "spec"],
                [(sid, x["id"], x["dest"], x["scope"], x["category"], x["label"], x["status"], x["conf"], _date(x.get("effective")), _date(x.get("expires")), x.get("stacking"), x)
                 for x in snapshot["measures"]["measures"]]))
    out.append(("agreement", ["snapshot_id", "agreement_id", "name", "status", "in_force", "expires", "conf", "spec"],
                [(sid, a["id"], a["name"], a["status"], a.get("in_force"), a.get("expires"), a.get("conf"), a) for a in snapshot["agreements"]["agreements"]]))

    def f(v):
        try:
            return float(v) if v not in (None, "") else None
        except ValueError:
            return None
    out.append(("rate_record", ["snapshot_id", "hts_code", "origin", "dest", "base_rate", "additional_duty_code", "add_rate", "stacking_rule", "effective_date",
                                "expiration_date", "source_id", "source_agency", "source_url", "verification", "record_hash"],
                [(sid, r["hts_code"], r["origin"], r["dest"], f(r["base_rate"]), r.get("additional_duty_code") or None, f(r.get("add_rate")), r.get("stacking_rule") or None,
                  _date(r.get("effective_date")), _date(r.get("expiration_date")), r.get("source_id") or None, r.get("source_agency") or None, r.get("source_url") or None,
                  r.get("verification") or None, r["snapshot_hash"]) for r in records]))
    return out


def emit_sql(snapshot: dict, records: list[dict], with_schema: bool = False) -> str:
    sid = snapshot["meta"]["snapshot_id"]
    parts = []
    if with_schema:
        parts.append(SCHEMA.read_text(encoding="utf-8"))
    parts += ["BEGIN;", f"DELETE FROM snapshot WHERE snapshot_id = {lit(sid)};"]
    for table, cols, rows in rows_for(snapshot, records):
        for i in range(0, len(rows), 500):
            chunk = rows[i:i + 500]
            if not chunk:
                continue
            values = ",\n  ".join("(" + ", ".join(lit(v) for v in row) + ")" for row in chunk)
            parts.append(f"INSERT INTO {table} ({', '.join(cols)}) VALUES\n  {values};")
    parts.append("COMMIT;")
    return "\n".join(parts) + "\n"


def load_dsn(dsn: str, snapshot: dict, records: list[dict], with_schema: bool = False) -> None:
    import psycopg  # optional dependency
    from psycopg.types.json import Jsonb

    sid = snapshot["meta"]["snapshot_id"]
    with psycopg.connect(dsn) as conn, conn.cursor() as cur:
        if with_schema:
            cur.execute(SCHEMA.read_text(encoding="utf-8"))
        cur.execute("DELETE FROM snapshot WHERE snapshot_id = %s", (sid,))
        for table, cols, rows in rows_for(snapshot, records):
            if not rows:
                continue
            ph = ", ".join(["%s"] * len(cols))
            cur.executemany(f"INSERT INTO {table} ({', '.join(cols)}) VALUES ({ph})",
                            [tuple(Jsonb(v) if isinstance(v, (dict, list)) else v for v in row) for row in rows])
        conn.commit()


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("snapshot_id", nargs="?", help="defaults to data/snapshots/index.json latest")
    ap.add_argument("--dsn")
    ap.add_argument("--emit-sql")
    ap.add_argument("--schema", action="store_true", help="also create the schema")
    args = ap.parse_args(argv)
    sid = args.snapshot_id or read_json(SNAPSHOTS / "index.json")["latest"]
    d = SNAPSHOTS / sid
    snapshot = read_json(d / "snapshot.json")
    records = read_csv(d / "rate_records.csv")
    if args.emit_sql:
        Path(args.emit_sql).write_text(emit_sql(snapshot, records, args.schema), encoding="utf-8")
        print(f"wrote {args.emit_sql}")
    if args.dsn:
        load_dsn(args.dsn, snapshot, records, args.schema)
        print(f"loaded {sid}")
    if not args.emit_sql and not args.dsn:
        ap.error("give --emit-sql PATH and/or --dsn DSN")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
