from evtariff.db_load import emit_sql, lit, rows_for
from evtariff.util import read_csv


def test_literals_escape_quotes_and_json():
    assert lit("O'Brien") == "'O''Brien'"
    assert lit(None) == "NULL" and lit("") == "NULL"
    assert lit(3.4) == "3.4" and lit(True) == "TRUE"
    assert lit({"a": "it's"}) == "'{\"a\": \"it''s\"}'::jsonb"


def test_emit_sql_covers_every_table(built):
    snap, tmp = built
    recs = read_csv(tmp / "snapshots" / "2026.12.19-test" / "rate_records.csv")
    sql = emit_sql(snap, recs, with_schema=True)
    assert sql.count("CREATE TABLE IF NOT EXISTS") >= 10
    for table in ("snapshot", "source", "hs_line", "mfn_rate", "measure", "agreement", "rate_record"):
        assert f"INSERT INTO {table} (" in sql
    assert sql.strip().endswith("COMMIT;")
    counts = {t: len(rows) for t, _, rows in rows_for(snap, recs)}
    assert counts["source"] == len(snap["sources"]) and counts["rate_record"] == len(recs)
