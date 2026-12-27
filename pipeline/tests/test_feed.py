"""The daily reading behind the app's update button (evtariff.feed)."""
import json

import pytest

from evtariff import feed
from evtariff.build_snapshot import load_curated
from evtariff.sources import federal_register, uk_eu_tariff, usitc_hts
from evtariff.util import CURATED, SNAPSHOTS, read_json

HARNESS = "8544.30.0000"
SCHEDULE = {"release": "2027 HTS Revision 1", "read_at": "2027-01-05T10:41:00Z", "complete": True, "rows": [{"htsno": "9903.94.05", "general": "25%"}]}


@pytest.fixture
def sources(monkeypatch):
    """What each source answers today: a rate for the wiring harness, or None when it does not answer."""
    says = {"US": None, "UK": None, "EU": None, "schedule": None, "notices": None, "asked": []}

    def us(cat, soft=True):
        if says["US"] is None:
            return {}, [], ["USITC whole schedule: timed out"], None
        return {HARNESS: {"general": says["US"], "general_text": f"{says['US']}%", "special_programs": [], "chapter99": [], "rate_line": "8544.30.00"}}, [], [], says["schedule"]

    def uk_eu(cat, territory, soft=True):
        rate = says[territory]
        return ({HARNESS: {"rate": rate, "basis": "official-live", "lines": 1, "min": rate, "max": rate}}, []) if rate is not None else ({}, [f"{territory}: timed out"])

    def fr(since, soft=True, read=None):
        says["asked"].append((since, sorted(read)))
        return ([dict(d) for d in says["notices"]], []) if says["notices"] is not None else ([], ["Federal Register: timed out"])
    monkeypatch.setattr(usitc_hts, "refresh", us)
    monkeypatch.setattr(uk_eu_tariff, "refresh", uk_eu)
    monkeypatch.setattr(federal_register, "refresh", fr)
    return says


def _rates(folder):
    snap = json.loads((folder / "snapshot.json").read_text(encoding="utf-8"))
    return snap, next(r for r in snap["hs_catalog"] if r["code"] == HARNESS)["rates"]


def _read(latest):
    return {s["id"]: s["read"] for s in latest["sources"]}


def test_a_source_that_does_not_answer_keeps_its_last_reading(sources, tmp_path):
    own = read_json(CURATED / "live_overlay.json")["sources"]
    sources.update(US=4.4, EU=3.1, schedule=SCHEDULE)
    one = feed.make(tmp_path / "one", today="2027-01-05")
    snap, rates = _rates(tmp_path / "one")
    assert _read(one) == {"us": "2027-01-05", "uk": own["SRC-UKGT"]["retrieved"], "eu": "2027-01-05", "fr": own["SRC-FR-API"]["retrieved"]}
    assert (rates["US"], rates["EU"], rates["TR"]) == (4.4, 3.1, 3.1)
    assert next(s for s in one["sources"] if s["id"] == "us")["edition"] == "2027 HTS Revision 1"
    assert snap["meta"]["snapshot_id"] == "2027.01.05-live"
    index = read_json(SNAPSHOTS / "index.json")
    assert snap["meta"]["feed"]["reviewed"] == index["latest"] and snap["meta"]["feed"]["reviewed_on"] in {s["pulled_at"] for s in index["snapshots"]}
    assert snap["meta"]["pulled_at"] == "2027-01-05" and snap["meta"]["edition"] == "open"

    # The next day only the UK answers: the US and EU figures, their dates and the US schedule stay as they were.
    sources.update(US=None, EU=None, UK=1.5)
    two = feed.make(tmp_path / "two", prev=str(tmp_path / "one"), today="2027-01-06")
    _, rates = _rates(tmp_path / "two")
    assert _read(two) == {"us": "2027-01-05", "uk": "2027-01-06", "eu": "2027-01-05", "fr": own["SRC-FR-API"]["retrieved"]}
    assert (rates["US"], rates["UK"], rates["EU"]) == (4.4, 1.5, 3.1)
    assert read_json(tmp_path / "two" / "hts.json")["read_at"] == SCHEDULE["read_at"]
    assert any("timed out" in e for e in two["errors"])


def test_part_of_a_schedule_does_not_replace_the_last_whole_one(sources, tmp_path):
    sources.update(US=4.4, schedule=SCHEDULE)
    feed.make(tmp_path / "one", today="2027-01-05")
    sources.update(US=4.6, schedule={**SCHEDULE, "read_at": "2027-01-06T10:41:00Z", "complete": False})
    feed.make(tmp_path / "two", prev=str(tmp_path / "one"), today="2027-01-06")
    assert _rates(tmp_path / "two")[1]["US"] == 4.6
    assert read_json(tmp_path / "two" / "hts.json")["read_at"] == SCHEDULE["read_at"]


def test_the_notices_name_the_tariff_codes_they_list(sources, tmp_path):
    note = {"document_number": "2027-00012", "title": "Adjusting Imports of Wiring Harnesses", "publication_date": "2027-01-04",
            "url": "https://example.invalid/n", "hts_codes": ["8544.30", "9903.94.05"], "full_text_read": True}
    sources.update(US=4.4, notices=[note])
    one = feed.make(tmp_path / "one", today="2027-01-05")
    assert sources["asked"][0][0] == "2026-11-06"  # the last 60 days
    got = _rates(tmp_path / "one")[0]["meta"]["refresh"]["federal_register"]
    assert [d["document_number"] for d in got] == ["2027-00012"] and HARNESS in got[0]["catalog_hits"]
    assert next(s for s in one["sources"] if s["id"] == "fr") == {"id": "fr", "name": "US Federal Register", "read": "2027-01-05", "documents": 1}

    # The next day: what was read is not read again, and when the service does not answer the notices stay.
    sources.update(notices=None)
    two = feed.make(tmp_path / "two", prev=str(tmp_path / "one"), today="2027-01-06")
    assert "2027-00012" in sources["asked"][1][1]
    assert _read(two)["fr"] == "2027-01-05"
    assert _rates(tmp_path / "two")[0]["meta"]["refresh"]["federal_register"][0]["document_number"] == "2027-00012"


def test_a_rebuild_asks_no_source(tmp_path, monkeypatch):
    for mod in (usitc_hts, uk_eu_tariff, federal_register):
        monkeypatch.setattr(mod, "refresh", lambda *a, **k: pytest.fail("nothing should be read"))
    latest = feed.make(tmp_path / "feed", prev=str(tmp_path / "missing"), read=())
    own = {s["id"]: s["retrieved"] for s in load_curated()["sources"]}
    assert _read(latest)["us"] == own["SRC-USITC-HTS"] and latest["errors"] == []
    assert not (tmp_path / "feed" / "hts.json").exists()  # no reading of the schedule yet, so nothing to compare


def test_the_later_reading_wins():
    a = {"rates": {"1": {"US": {"rate": 1, "retrieved": "2027-01-02"}, "UK": {"rate": 1, "retrieved": "2027-01-02"}}},
         "sources": {"SRC-USITC-HTS": {"retrieved": "2027-01-02"}, "SRC-UKGT": {"retrieved": "2027-01-02"}},
         "connectors": {"us": {"lines": 1}, "uk": {"lines": 1}}, "refreshed_at": "2027-01-02T00:00:00Z"}
    b = {"rates": {"1": {"US": {"rate": 2, "retrieved": "2027-01-03"}, "UK": {"rate": 2, "retrieved": "2027-01-02"}}, "2": {"US": {"rate": 9, "retrieved": "2026-01-01"}}},
         "sources": {"SRC-USITC-HTS": {"retrieved": "2027-01-03"}, "SRC-UKGT": {"retrieved": "2027-01-02"}},
         "connectors": {"us": {"lines": 2}, "uk": {"lines": 2}}, "refreshed_at": "2027-01-03T00:00:00Z"}
    m = feed.newest(a, b)
    assert {t: r["rate"] for t, r in m["rates"]["1"].items()} == {"US": 2, "UK": 1} and m["rates"]["2"]["US"]["rate"] == 9
    assert m["connectors"] == {"us": {"lines": 2}, "uk": {"lines": 1}} and m["refreshed_at"] == "2027-01-03T00:00:00Z"
    assert a["rates"]["1"]["US"]["rate"] == 1  # the inputs stay as they were


def test_the_feed_never_holds_the_wits_figures(tmp_path):
    from shutil import copytree
    cur = tmp_path / "curated"
    copytree(CURATED, cur)
    (cur / "wits_overlay.json").write_text(json.dumps({"rates": {HARNESS: {"IN": {"rate": 77.7, "retrieved": "2027-01-01"}}}, "sources": {}}))
    feed.make(tmp_path / "feed", read=(), curated=cur)
    assert "77.7" not in (tmp_path / "feed" / "snapshot.json").read_text(encoding="utf-8")
