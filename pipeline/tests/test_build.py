import json

from evtariff.build_snapshot import build, flatten_rate_records, load_curated
from evtariff.util import num, parse_hts_rate, read_csv, ukgt_from_eu
from evtariff.validate import validate


def test_rate_helpers():
    assert num("Free") == 0.0 and num("3.4%") == 3.4 and num("") is None
    assert parse_hts_rate("Free (A,AU,KR)") == 0.0
    assert parse_hts_rate("2.5%") == 2.5
    assert parse_hts_rate("4.4¢/kg + 6%") == 6.0
    assert parse_hts_rate("") is None
    # UK Global Tariff simplification of the EU CET
    assert ukgt_from_eu(1.7) == 0.0
    assert ukgt_from_eu(2.7) == 2.0
    assert ukgt_from_eu(4.5) == 4.0
    assert ukgt_from_eu(10.0) == 10.0
    assert ukgt_from_eu(22.0) == 22.0


def test_curated_data_validates(curated):
    rep = validate(curated)
    assert rep.ok, rep.errors
    assert len(curated["hs_catalog"]) >= 70
    assert len(curated["measures"]["measures"]) >= 20


def test_build_outputs_and_meta(built):
    snap, tmp = built
    m = snap["meta"]
    assert m["label"] == "Data v2026.12.19" and m["snapshot_id"] == "2026.12.19-test"
    assert m["pulled_at"] == max(s["retrieved"] for s in snap["sources"])
    assert len(m["snapshot_hash"]) == 64
    out = tmp / "snapshots" / "2026.12.19-test"
    for f in ("snapshot.json", "rate_records.csv", "manifest.json"):
        assert (out / f).is_file()
    js = (tmp / "app" / "snapshot.js").read_text()
    assert js.startswith("/* Generated") and "window.EVTN_SNAPSHOT" in js
    idx = json.loads((tmp / "snapshots" / "index.json").read_text())
    assert idx["latest"] == "2026.12.19-test"


def test_hash_is_deterministic(tmp_path):
    a = build("x-r1", "2026-12-19T00:00:00Z", out_root=tmp_path / "a", app_out=tmp_path / "a", quiet=True)
    b = build("x-r1", "2027-01-01T00:00:00Z", out_root=tmp_path / "b", app_out=tmp_path / "b", quiet=True)
    assert a["meta"]["snapshot_hash"] == b["meta"]["snapshot_hash"], "build time must not change the data hash"


def test_rate_records_have_plan_fields(built):
    snap, tmp = built
    recs = read_csv(tmp / "snapshots" / "2026.12.19-test" / "rate_records.csv")
    assert len(recs) > 500
    r = recs[0]
    for k in ("hts_code", "origin", "dest", "base_rate", "additional_duty_code", "add_rate", "stacking_rule",
              "effective_date", "expiration_date", "source_id", "source_agency", "source_url", "verification", "snapshot_hash"):
        assert k in r
    # every record cites a source
    assert all(x["source_id"] for x in recs)
    # China Section 301 on EV cells is present
    assert any(x["hts_code"] == "8507.60.0010" and x["additional_duty_code"] == "US-301-CN" for x in recs)


def test_flatten_matches_curated():
    data = load_curated()
    recs = flatten_rate_records(data)
    mfn = [r for r in recs if r["additional_duty_code"] == "" and r["dest"] == "US" and r["hts_code"] == "8507.60.0010"]
    assert mfn and float(mfn[0]["base_rate"]) == 3.4


def test_automaker_plants_are_checked(curated):
    import copy
    am = curated["automakers"]
    assert len(am["companies"]) >= 20
    assert all(any(p["country"] == "US" for p in c["plants"]) for c in am["companies"])
    bad = copy.deepcopy(curated)
    plant = bad["automakers"]["companies"][0]["plants"][0]
    plant["country"], plant["status"], plant["sources"] = "ZZ", "closed?", ["SRC-NOPE"]
    bad["automakers"]["companies"][1]["plants"][0]["id"] = bad["automakers"]["companies"][0]["plants"][1]["id"]
    errs = " | ".join(validate(bad).errors)
    for want in ("unknown country 'ZZ'", "bad status 'closed?'", "unknown source SRC-NOPE", "duplicate plant id"):
        assert want in errs, want
