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


def test_built_files_have_the_same_line_endings_on_every_computer(tmp_path):
    build("x-r1", "2026-12-19T00:00:00Z", out_root=tmp_path / "snapshots", app_out=tmp_path / "app", quiet=True)
    files = [p for p in tmp_path.rglob("*") if p.is_file()]
    assert len(files) == 5 and [p.name for p in files if b"\r" in p.read_bytes()] == []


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


def test_company_names_need_a_known_part_and_a_source(curated):
    import copy
    names = curated["part_names"]
    assert sum(len(p["names"]) for p in names.values()) > 5000 and sum(len(p["by"]) for p in names.values()) > 200
    bad = copy.deepcopy(curated)
    pid = next(iter(bad["part_names"]))
    bad["part_names"]["C-NOPE"] = {"names": ["nothing"], "brands": [], "by": []}
    bad["part_names"][pid]["names"].append(bad["part_names"][pid]["names"][0].upper())
    bad["part_names"][pid]["by"] += [{"who": "nobody", "name": "Thing", "url": "https://example.com"}, {"who": "tesla", "name": "Another thing", "url": ""}]
    errs = " | ".join(validate(bad).errors)
    for want in ("unknown part id 'C-NOPE'", "blank or repeated name", "'nobody' is neither an automaker id nor a company name", "'Another thing' is given to tesla without a source link"):
        assert want in errs, want


def test_the_rules_for_reading_the_official_sites_are_checked(curated):
    import copy
    bad = copy.deepcopy(curated)
    next(m for m in bad["measures"]["measures"] if m["id"] == "US-301-CN")["headings"]["9Z"] = "9903.88"
    bad["hts_reviewed"]["rates"]["10"].append("5.1")
    bad["notices"]["queries"][0].pop("term")
    bad["notices"]["skip"].append("(unclosed")
    errs = " | ".join(validate(bad).errors)
    for want in ("heading given for '9Z'", "'9903.88' is not a Chapter 99 heading", "bad or repeated heading '5.1'", "bad or duplicate query 'duties'", "'(unclosed' is not a valid pattern"):
        assert want in errs, want


def test_a_comparison_with_the_whole_us_schedule_dates_the_us_rates():
    from evtariff.build_snapshot import compared
    def data(**rec):
        return {"sources": [{"id": "SRC-USITC-HTS", "retrieved": "2026-12-22", "notes": "Read."}], "hts_reviewed": {"release": "Revision 24", "read": "2026-12-26", **rec}}
    d = data(same=375)
    compared(d)
    assert d["sources"][0] == {"id": "SRC-USITC-HTS", "retrieved": "2026-12-26", "notes": "Read. Compared on 2026-12-26 with Revision 24: all 375 rates agree."}
    for rec in ({"same": 0}, {}, {"same": 375, "read": "2026-12-20"}):  # a rate differed, not recorded, older than the last reading
        d = data(**rec)
        compared(d)
        assert d["sources"][0]["retrieved"] == "2026-12-22", rec
