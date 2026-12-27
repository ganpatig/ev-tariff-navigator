import copy
import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest

from evtariff import alerts, refresh
from evtariff.diff import diff_snapshots, to_markdown
from evtariff.sources import federal_register, national, uk_eu_tariff, usitc_hts
from evtariff.sources.http import FetchError


def _offline(*args, **kw):
    raise FetchError("offline")


def _file(items):
    class F:
        url, sha256, fetched_at, cache_path = "fixture://usitc", "0" * 64, "2027-01-05T00:00:00Z", None

        def json(self):
            return items
    return F()


def _fake_usitc(fixtures, monkeypatch, general="3.4%"):
    items = json.loads((fixtures / "usitc_export_synthetic.json").read_text())
    items[1]["general"] = general

    def fake_heading(h):
        if h != "8507":
            raise FetchError("not in fixture")
        return _file(items)
    monkeypatch.setattr(usitc_hts, "fetch_all", _offline)
    monkeypatch.setattr(usitc_hts, "fetch_heading", fake_heading)
    monkeypatch.setattr(usitc_hts, "fetch_release", lambda: "2027 HTS Revision 1")


def test_refresh_applies_official_rates_and_reports_changes(curated, fixtures, monkeypatch):
    _fake_usitc(fixtures, monkeypatch, general="4.4%")   # pretend the cell rate changed
    data, rep = refresh.refresh_live(curated, today="2027-01-05", connectors=("us",))
    row = next(r for r in data["hs_catalog"] if r["code"] == "8507.60.0010")
    assert row["rates"]["US"] == 4.4 and row["basis"]["US"] == "official-live" and row["conf_us"] == "official"
    assert row["us_chapter99"] == ["9903.88.03", "9903.91.01", "9903.94.06"]
    assert {"code": "8507.60.0010", "territory": "US", "old": 3.4, "new": 4.4, "source": "SRC-USITC-HTS"} in rep["changes"]
    src = next(s for s in data["sources"] if s["id"] == "SRC-USITC-HTS")
    assert src["retrieved"] == "2027-01-05" and src["verification"] == "official"
    # headings not in the fixture fail soft: curated values kept, errors listed
    assert rep["errors"] and rep["connectors"]["us"]["lines"] >= 2 and rep["connectors"]["us"]["edition"] == "2027 HTS Revision 1"
    assert rep["schedule"]["rows"] and not rep["schedule"]["complete"]  # Chapter 99 is not in the fixture


def test_the_whole_us_schedule_is_one_request(curated, fixtures, monkeypatch):
    rows = json.loads((fixtures / "usitc_export_synthetic.json").read_text())
    rows += [{"htsno": c, "general": ""} for c in sorted({r["code"][:4] for r in curated["hs_catalog"]} | {"9903.94.05"})]
    monkeypatch.setattr(usitc_hts, "fetch_all", lambda: _file(rows))
    monkeypatch.setattr(usitc_hts, "fetch_heading", lambda h: pytest.fail("one request is enough"))
    _, rep = refresh.refresh_live(curated, today="2027-01-05", connectors=("us",))
    assert rep["errors"] == [] and len(rep["fetch_log"]) == 1
    assert rep["schedule"]["complete"] and rep["schedule"]["rows"] == rows and rep["schedule"]["read_at"].endswith("Z")


def test_a_us_site_that_does_not_answer_does_not_hold_up_the_rest(curated, monkeypatch):
    tried = []

    def slow(h):
        tried.append(h)
        raise FetchError("timed out")
    monkeypatch.setattr(usitc_hts, "fetch_heading", slow)
    monkeypatch.setattr(usitc_hts, "PATIENCE", -1)
    before = {"connectors": {"us": {"lines": 374, "errors": 0}}, "rates": {}, "sources": {}}
    _, rep = refresh.refresh_live(curated, today="2027-01-05", connectors=("us",), overlay=before)
    assert tried == [] and any("too slow" in e for e in rep["errors"]) and rep["schedule"] is None
    assert rep["overlay"]["connectors"]["us"] == {"lines": 374, "errors": 0}  # where the figures in use are from


def test_refresh_fail_soft_keeps_curated(curated, monkeypatch):
    before = copy.deepcopy(curated["hs_catalog"])
    monkeypatch.setattr(usitc_hts, "fetch_heading", lambda h: (_ for _ in ()).throw(FetchError("offline")))
    monkeypatch.setattr(uk_eu_tariff, "get", _offline)
    monkeypatch.setattr(national, "get", _offline)
    monkeypatch.setattr(federal_register, "search", lambda since, term=None, agencies=(): (_ for _ in ()).throw(FetchError("offline")))
    data, rep = refresh.refresh_live(curated, today="2027-01-05", connectors=("us", "uk", "eu", "fr", "national"))
    assert data["hs_catalog"] == before
    assert rep["changes"] == [] and len(rep["errors"]) > 10
    assert all(rep["connectors"][t] == {"lines": 0, "errors": 1} for t in ("ca", "mx", "jp", "cn"))


def test_refresh_flags_federal_register_hits(curated, fixtures, monkeypatch):
    docs = federal_register.parse_results(json.loads((fixtures / "fr_documents_synthetic.json").read_text()))
    monkeypatch.setattr(federal_register, "search", lambda since, term=None, agencies=(): docs)
    _, rep = refresh.refresh_live(curated, today="2027-01-05", connectors=("fr",), fr_since="2026-12-01")
    hits = {d["document_number"]: d["catalog_hits"] for d in rep["federal_register"]}
    assert "8507.60.0010" in hits["TEST-0001"] and hits["TEST-0002"] == []
    assert rep["connectors"]["fr"]["touching_catalog"] == 1


@pytest.fixture
def two_snapshots(built):
    old, _ = built
    new = copy.deepcopy(old)
    new["meta"]["snapshot_id"], new["meta"]["snapshot_hash"] = "2027.01.05-test", "f" * 64
    cell = next(r for r in new["hs_catalog"] if r["code"] == "8507.60.0010")
    cell["rates"]["US"] = 4.4
    m = next(x for x in new["measures"]["measures"] if x["id"] == "US-FL301")
    m["status"] = "terminated"
    new["measures"]["measures"].append({"id": "US-TEST-NEW", "dest": "US", "scope": "part", "category": "hypothetical", "label": "Test duty on cells",
                                        "match": {"hs_prefix": "8507.60"}, "origins": ["*"], "rate": 10, "status": "in_force", "conf": "estimate",
                                        "sources": ["SRC-USITC-HTS"]})
    new["programs_flags"]["timeline"].append({"date": "2027-02-01", "jur": "US", "event": "Test event", "sources": []})
    return old, new


def test_diff_detects_rate_measure_and_timeline_changes(two_snapshots):
    old, new = two_snapshots
    d = diff_snapshots(old, new)
    assert {"code": "8507.60.0010", "territory": "US", "old": 3.4, "new": 4.4} == {k: d["rates"][0][k] for k in ("code", "territory", "old", "new")}
    assert [m["id"] for m in d["measures"]["added"]] == ["US-TEST-NEW"]
    ch = next(m for m in d["measures"]["changed"] if m["id"] == "US-FL301")
    assert ch["changes"]["status"] == {"old": "litigation", "new": "terminated"} or ch["changes"]["status"]["new"] == "terminated"
    assert d["summary"]["timeline_added"] == 1
    md = to_markdown(d)
    assert "8507.60.0010" in md and "US-TEST-NEW" in md


def test_corrected_hs_code_is_one_change_and_alerts_boms_with_the_old_code(two_snapshots, tmp_path):
    old, new = two_snapshots
    row = next(r for r in new["hs_catalog"] if r["code"] == "8507.60.0010")
    row["code"], row["rates"]["US"] = "8507.60.0099", 5.0
    new["hs_code_changes"] = [{"old": "8507.60.0010", "new": "8507.60.0099", "date": "2027-01-05", "source": "SRC-USITC-HTS",
                               "reason": "Test: the old suffix was retired."}]
    d = diff_snapshots(old, new)
    assert d["hs_added"] == [] and d["hs_removed"] == []
    [c] = d["hs_code_changes"]
    assert (c["old"], c["new"]) == ("8507.60.0010", "8507.60.0099")
    assert {"territory": "US", "old": 3.4, "new": 5.0} in c["rates"]
    assert d["summary"]["hs_code_changes"] == 1 and "HS codes corrected" in to_markdown(d)
    imp = alerts.find_impacts(alerts.load_bom(_bom_file(tmp_path)), d, new)
    hit = next(i for i in imp if i["kind"] == "hs_code")
    assert hit["lines"] == ["Li-ion cells"] and hit["new_hs"] == "8507.60.0099"
    assert "8507.60.0010 → 8507.60.0099" in hit["detail"] and "rate into US: 3.4 → 5.0" in hit["detail"]
    # Once both snapshots know the correction, it is not reported again.
    old2 = copy.deepcopy(new)
    old2["meta"]["snapshot_id"] = "2027.01.06-test"
    assert diff_snapshots(new, old2)["hs_code_changes"] == []


def _bom_file(tmp_path):
    bom = {"program": {"name": "Test program", "assembly": "US", "markets": [{"code": "US", "units": 1000}, {"code": "CA", "units": 100}]},
           "lines": [{"id": "BAT-CELL", "name": "Li-ion cells", "hs": "8507.60.0010", "origin": "CN"},
                     {"id": "BD-SEAT", "name": "Seats", "hs": "9401.20.0000", "origin": "MX"}]}
    p = tmp_path / "saved-bom.json"
    p.write_text(json.dumps(bom))
    return p


def test_alerts_match_bom_lines(two_snapshots, tmp_path, fixtures):
    old, new = two_snapshots
    d = diff_snapshots(old, new)
    bom = alerts.load_bom(_bom_file(tmp_path))
    fr_docs = federal_register.parse_results(json.loads((fixtures / "fr_documents_synthetic.json").read_text()))
    imp = alerts.find_impacts(bom, d, new, fr_docs)
    kinds = {i["kind"] for i in imp}
    assert {"rate", "measure_added", "measure_changed", "federal_register"} <= kinds
    rate = next(i for i in imp if i["kind"] == "rate")
    assert rate["lines"] == ["Li-ion cells"]
    added = next(i for i in imp if i["kind"] == "measure_added")
    assert added["lines"] == ["Li-ion cells"]  # seats are not 8507.60
    payload = alerts.build_payload(bom, imp, d)
    assert payload["text"].startswith("EV Tariff Navigator:") and payload["to"] == "2027.01.05-test"


def test_webhook_post_is_signed(two_snapshots, tmp_path, monkeypatch):
    received = {}

    class H(BaseHTTPRequestHandler):
        def do_POST(self):
            n = int(self.headers["Content-Length"])
            received["body"] = self.rfile.read(n)
            received["sig"] = self.headers.get("X-EVTN-Signature")
            self.send_response(204)
            self.end_headers()

        def log_message(self, *a):
            pass

    srv = HTTPServer(("127.0.0.1", 0), H)
    t = threading.Thread(target=srv.handle_request, daemon=True)
    t.start()
    old, new = two_snapshots
    (tmp_path / "old.json").write_text(json.dumps(old))
    (tmp_path / "new.json").write_text(json.dumps(new))
    monkeypatch.setenv("EVTN_WEBHOOK_SECRET", "s3cret")
    url = f"http://127.0.0.1:{srv.server_address[1]}/hook"
    res = alerts.run(str(tmp_path / "old.json"), str(tmp_path / "new.json"), [{"bom": str(_bom_file(tmp_path)), "webhook_url": url}])
    t.join(5)
    srv.server_close()
    assert res[0]["sent"] and res[0]["status"] == 204
    assert received["sig"] == alerts.sign(received["body"], "s3cret")
    assert json.loads(received["body"])["bom"] == "Test program"


def test_dry_run_sends_nothing(two_snapshots, tmp_path):
    old, new = two_snapshots
    (tmp_path / "old.json").write_text(json.dumps(old))
    (tmp_path / "new.json").write_text(json.dumps(new))
    res = alerts.run(str(tmp_path / "old.json"), str(tmp_path / "new.json"),
                     [{"bom": str(_bom_file(tmp_path)), "webhook_url": "http://127.0.0.1:9/never"}], dry_run=True)
    assert res[0]["impacts"] > 0 and not res[0]["sent"]


def test_live_overlay_makes_live_snapshots_reproducible(tmp_path, fixtures, monkeypatch):
    """--live writes live_overlay.json; a later offline build from the same files gives the same data hash."""
    import shutil
    from evtariff.build_snapshot import build
    from evtariff.util import CURATED
    cur = tmp_path / "curated"
    shutil.copytree(CURATED, cur)
    (cur / "live_overlay.json").unlink(missing_ok=True)
    (cur / "wits_overlay.json").unlink(missing_ok=True)
    _fake_usitc(fixtures, monkeypatch, general="4.4%")
    monkeypatch.setattr(uk_eu_tariff, "get", _offline)
    docs = federal_register.parse_results(json.loads((fixtures / "fr_documents_synthetic.json").read_text()))
    monkeypatch.setattr(federal_register, "search", lambda since, term=None, agencies=(): docs)
    live = build("live-r1", "2027-01-05T00:00:00Z", live=True, out_root=tmp_path / "s1", app_out=tmp_path / "a1", quiet=True,
                 fr_since="2026-12-01", curated=cur)
    assert (cur / "live_overlay.json").is_file()
    assert live["meta"]["mode"] == "live-refresh"
    cell = next(r for r in live["hs_catalog"] if r["code"] == "8507.60.0010")
    assert cell["rates"]["US"] == 4.4 and cell["basis"]["US"] == "official-live"
    assert any(s["id"] == "SRC-FR-API" and s["verification"] == "official" for s in live["sources"])
    assert live["meta"]["refresh"]["live_lines"]["US"] >= 2
    offline = build("live-r1", "2027-01-05T00:00:00Z", live=False, out_root=tmp_path / "s2", app_out=tmp_path / "a2", quiet=True, curated=cur)
    assert offline["meta"]["snapshot_hash"] == live["meta"]["snapshot_hash"]
    assert offline["meta"] == live["meta"]
