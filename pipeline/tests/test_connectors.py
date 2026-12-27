import json

import pytest

from evtariff.sources import federal_register, national, uk_eu_tariff, usitc_hts
from evtariff.sources.http import FetchError
from evtariff.util import CURATED, read_json


def test_usitc_parse_walks_up_to_rate_line(fixtures):
    items = json.loads((fixtures / "usitc_export_synthetic.json").read_text())
    out = usitc_hts.parse_items(items, ["8507.60.0010", "8507.90.8000", "8507.10.0000"])
    cell = out["8507.60.0010"]
    assert cell["general"] == 3.4 and cell["rate_line"] == "8507.60.00"
    assert "KR" in cell["special_programs"] and "S" in cell["special_programs"]
    assert cell["chapter99"] == ["9903.88.03", "9903.91.01", "9903.94.06"]
    assert out["8507.90.8000"]["general"] == 3.5
    assert "8507.10.0000" not in out  # not in the export: no guess


def test_special_programs():
    assert usitc_hts.special_programs("Free (A+,AU,B) 2.1% (JO)") == ["A+", "AU", "B", "JO"]
    assert usitc_hts.special_programs("") == []


def test_federal_register_parse_and_hts_extraction(fixtures):
    data = json.loads((fixtures / "fr_documents_synthetic.json").read_text())
    docs = federal_register.parse_results(data)
    assert [d["document_number"] for d in docs] == ["TEST-0001", "TEST-0002"]
    assert docs[0]["hts_codes"] == ["8507.60.00", "8504.40.95"]
    assert federal_register.extract_hts("see 9903.94.06 and 8708.99.81 and 8507.60.0010") == ["9903.94.06", "8708.99.81", "8507.60.0010"]


def test_notices_are_sorted_out_and_their_tariff_codes_read_from_the_archive(monkeypatch):
    def doc(n, title, date="2027-01-04"):
        return {"document_number": n, "title": title, "publication_date": date, "hts_codes": []}
    found = {"duties": [doc("1", "Implementing Duties on Wiring"), doc("2", "Foreign-Trade Zone (FTZ) 9; Notification")],
             "remedies": [doc("1", "Implementing Duties on Wiring"), doc("3", "Frozen Warmwater Shrimp From India"),
                          doc("4", "Certain Brake Drums From Türkiye", "2027-01-05"), doc("5", "Steel Wheels From China", "2027-01-06")]}
    ask = read_json(CURATED / "notices.json")
    by_term = {q["term"]: found[q["id"]] for q in ask["queries"]}
    asked, wanted = [], {"1": "8544.30.00 and 9903.94.05", "4": "8708.30.5020"}

    def get(url, source, **kw):
        asked.append(url)
        number = url.rsplit("/", 1)[1][:-4]
        if number not in wanted:
            raise FetchError("HTTP 404")
        return type("R", (), {"body": f"<pre>\xa7 subheading {wanted[number]}</pre>".encode("latin-1")})
    monkeypatch.setattr(federal_register, "search", lambda since, term=None, agencies=(): [dict(d) for d in by_term[term]])
    monkeypatch.setattr(federal_register, "get", get)
    docs, errs = federal_register.refresh("2027-01-01")
    assert [(d["document_number"], d["query"], d["hts_codes"], d["full_text_read"]) for d in docs] == [
        ("5", "remedies", [], False), ("4", "remedies", ["8708.30.5020"], True), ("1", "duties", ["8544.30.00", "9903.94.05"], True)]
    assert "https://www.govinfo.gov/content/pkg/FR-2027-01-05/html/4.htm" in asked
    assert len(errs) == 1 and "1 of 3" in errs[0]  # the archive has a notice a day later

    # What an earlier run read is not fetched again; what it could not read is tried again.
    asked.clear()
    again, _ = federal_register.refresh("2027-01-01", read={d["document_number"]: d for d in docs})
    assert [u.rsplit("/", 1)[1] for u in asked] == ["5.htm"] and again[1]["hts_codes"] == ["8708.30.5020"]


# ---------------------------------------------------------------- UK and EU tariffs, one heading at a time

def _heading(code, commodities, own=()):
    """A heading document of the Online Trade Tariff. commodities: (code, leaf, description, [(measure type, duty)])."""
    inc, rel = [], []

    def measure(mid, kind, duty, area="1011", add=None):
        rels = {"measure_type": {"data": {"id": kind, "type": "measure_type"}}, "geographical_area": {"data": {"id": area, "type": "geographical_area"}},
                "duty_expression": {"data": {"id": mid + "-d", "type": "duty_expression"}}}
        if add:
            rels["additional_code"] = {"data": {"id": add, "type": "additional_code"}}
        inc.extend([{"id": mid, "type": "measure", "relationships": rels}, {"id": mid + "-d", "type": "duty_expression", "attributes": {"base": duty}}])
        return {"id": mid, "type": "measure"}

    for n, (c, leaf, desc, duties) in enumerate(commodities):
        refs = [measure(f"m{n}-{k}", kind, duty) for k, (kind, duty) in enumerate(duties)]
        inc.append({"id": f"c{n}", "type": "commodity", "relationships": {"overview_measures": {"data": refs}},
                    "attributes": {"goods_nomenclature_item_id": c, "producline_suffix": "80" if leaf else "10", "leaf": leaf, "declarable": leaf, "description": desc}})
    for k, (kind, area, duty, add) in enumerate(own):
        rel.append(measure(f"own{k}", kind, duty, area, add))
    return {"data": {"id": "1", "type": "heading", "attributes": {"goods_nomenclature_item_id": code, "description": "test"},
                     "relationships": {"import_measures": {"data": rel}}}, "included": inc}


def test_heading_duties_skip_groups_and_read_both_duty_types():
    d = uk_eu_tariff.commodity_duties(_heading("8541000000", [
        ("8541210000", False, "Transistors", [("305", "20.00 %")]),              # the group carries the same code as its item
        ("8541210000", True, "Below 1 W", [("103", "0.00 %"), ("305", "20.00 %")]),
        ("8541290000", True, "Other", [("103", "<span>2.50</span> %")]),
        ("8541300010", True, "For assembly", [("105", "3.00 %")]),
        ("8541300090", True, "Per item", [("103", "1.00 GBP / kg")])]))
    assert {c: (x["rate"], x["measure"]) for c, x in d.items()} == {
        "8541210000": (0.0, "third country duty"), "8541290000": (2.5, "third country duty"),
        "8541300010": (3.0, "duty under authorised use"), "8541300090": (None, "")}


def test_heading_without_subdivisions_uses_its_own_general_duty():
    doc = _heading("2803000000", [], own=[("103", "1011", "2.00 %", None), ("103", "1080", "0.00 %", None),  # 1080 = Channel Islands
                                          ("103", "1011", "0.00 %", "2600"), ("119", "1011", "0.00 %", None)])   # special cases
    assert uk_eu_tariff.commodity_duties(doc) == {"2803000000": {"rate": 2.0, "measure": "third country duty", "desc": "test"}}


def test_uk_eu_rate_of_a_catalog_line():
    general, use = "third country duty", "duty under authorised use"
    d = {"8507600010": {"rate": 0.0, "measure": use, "desc": "For use in civil aircraft"},
         "8507600015": {"rate": 1.3, "measure": general, "desc": "Cylindrical cells of 2 Ah"},
         "8507600090": {"rate": 2.7, "measure": general, "desc": "Other"}}
    got = uk_eu_tariff.pick(d, "8507.60", "8507 60 00")
    assert (got["rate"], got["basis"], got["codes"]) == (2.7, "official-live", ["8507600090"])   # the general "Other" line
    parts = {"8708942010": {"rate": 3.0, "measure": use, "desc": "For the industrial assembly of cars"},
             "8708942070": {"rate": 0.0, "measure": use, "desc": "A special gear"}, "8708942090": {"rate": 3.0, "measure": use, "desc": "Other"},
             "8708943500": {"rate": 4.5, "measure": general, "desc": "Steering wheels"}}
    got = uk_eu_tariff.pick(parts, "8708.94")
    assert (got["rate"], got["basis"]) == (3.0, "official-live-enduse")                            # what a carmaker pays
    mixed = {"3907300010": {"rate": 0.0, "measure": general, "desc": "Resin A"}, "3907300050": {"rate": 6.5, "measure": general, "desc": "Resin B"}}
    got = uk_eu_tariff.pick(mixed, "3907.30")
    assert (got["rate"], got["basis"], got["min"], got["max"]) == (3.25, "derived-live-avg", 0.0, 6.5)
    assert uk_eu_tariff.pick({}, "3907.30") is None


def test_uk_eu_refresh_reads_each_heading_once_and_fails_soft():
    asked = []

    def fake(h):
        asked.append(h)
        if h == "8542":
            raise FetchError("offline")
        return _heading("8507000000", [("8507600000", True, "Lithium-ion", [("103", "2.70 %")]), ("8507900000", True, "Parts", [("103", "2.70 %")])])

    cat = [{"code": "8507.60.0010", "hs6": "8507.60"}, {"code": "8507.90.8000", "hs6": "8507.90"}, {"code": "8542.31.0025", "hs6": "8542.31"}]
    out, errors = uk_eu_tariff.refresh(cat, "EU", fetch=fake, workers=1)
    assert sorted(asked) == ["8507", "8542"] and set(out) == {"8507.60.0010", "8507.90.8000"} and len(errors) == 1
    with pytest.raises(FetchError):
        uk_eu_tariff.refresh(cat, "EU", soft=False, fetch=fake, workers=1)


# ---------------------------------------------------------------- national schedules published as files

def test_canada_reads_the_mfn_column():
    import io
    import openpyxl
    wb = openpyxl.Workbook()
    ws = wb.active
    for row in (["TARIFF", "EFF", "DESC1", "UOM", "MFN", "UST"], ["8507.60", "", "Lithium-ion", "", "", ""],
                ["8507.60.10", "", "For electric vehicles", "", "Free", "Free"], ["8507.60.10.00", "", "same", "NMB", "", ""],
                ["8507.60.90", "", "Other", "", "7%", "Free"], ["2710.19.99", "", "Oils", "", "$2.20/l", ""]):
        ws.append(row)
    b = io.BytesIO()
    wb.save(b)
    lines = national.parse_ca(b.getvalue())
    assert {k: v["rate"] for k, v in lines.items()} == {"85076010": 0.0, "85076090": 7.0, "27101999": None}


def test_mexico_reads_amended_lines_and_ignores_code_lists():
    text = """
8507.60        -          De iones de litio.
8507.60.01                De iones de litio.                                           Kg      Ex.               Ex.
                                    Arancel modificado con vigencia temporal DOF 22-04-2024
7318.16.06                                                                 (antes Imp. Ex.)
                                                                                 Kg     35               Ex.
8708.99.99                Los demás.                                              Pza    Ex.              Ex.
    5804.21.01                    8507.60.01                     6203.12.01
"""
    assert {k: v["rate"] for k, v in national.parse_mx(text).items()} == {"85076001": 0.0, "73181606": 35.0, "87089999": 0.0}


def test_japan_takes_the_lowest_applied_rate_and_inherits_parent_rows():
    def tr(*cells):
        return "<tr>" + "".join(f"<td>{c}</td>" for c in cells) + "</tr>"
    page = (tr("8544.30", "", "Wiring sets", "Free", "", "", "") + tr("", "010", "- For motor vehicles", "", "", "(Free)", "") +
            tr("", "090", "- Other", "", "", "(4.8%)", "") + tr("3824.99", "100", "Blends", "3.8%", "", "2.6%", "") +
            tr("7502.10", "000", "Nickel", "11.7% or 72.90 yen/kg, whichever is the less", "", "", ""))
    lines = national.parse_jp([page])
    assert {k: v["rate"] for k, v in lines.items()} == {"854430010": 0.0, "854430090": 0.0, "382499100": 2.6, "750210000": None}


def test_china_uses_the_provisional_rate_where_one_applies():
    text = """
7356 8507.6000 -锂离子蓄电池              10       0    东盟AS,智CL
7360 8507.9090 ---其他                  8∆5       0    东盟AS,智CL
     ex85079090 某些零件                 ∆1
"""
    assert {k: (v["rate"], v["text"]) for k, v in national.parse_cn(text).items()} == {"85076000": (10.0, "10"), "85079090": (5.0, "8∆5")}


def test_national_line_choice_is_official_and_a_spread_is_an_average():
    lines = {"85076010": {"code": "8507.60.10", "rate": 0.0}, "85076090": {"code": "8507.60.90", "rate": 7.0}, "87089500": {"code": "8708.95.00", "rate": 6.0}}
    assert national.pick(lines, "8507.60", "8507.60.10") == {"rate": 0.0, "basis": "official-national", "code": "8507.60.10", "lines": 1}
    assert national.pick(lines, "8507.60") == {"rate": 3.5, "basis": "derived-national-avg", "code": "", "lines": 2, "min": 0.0, "max": 7.0}
    assert national.pick(lines, "8708.95")["basis"] == "official-national"
    assert national.pick(lines, "8507.60", "8507.60.20") is None and national.pick(lines, "9999.99") is None


def test_chosen_national_lines_belong_to_their_catalog_line(curated):
    from evtariff.refresh import load_choices
    codes = {r["code"]: r for r in curated["hs_catalog"]}
    for (code, terr), line in load_choices().items():
        assert terr in national.TERRITORIES and code in codes, (code, terr)
        assert national.digits(line).startswith(national.digits(codes[code]["hs6"])), (code, terr, line)


# ---------------------------------------------------------------- WITS (Saudi Arabia)
from evtariff.sources import wits


def _wits_xml(rows):
    series = "".join(
        f'<Series FREQ="A" DATATYPE="Reported" PRODUCTCODE="{h}" PARTNER="000" REPORTER="682">'
        f'<Obs TIME_PERIOD="{y}" OBS_VALUE="{avg}" TARIFFTYPE="MFN" TOTALNOOFLINES="{n}" MIN_RATE="{lo}" MAX_RATE="{hi}" NOMENCODE="H6" /></Series>'
        for h, y, avg, lo, hi, n in rows)
    return ('<?xml version="1.0" encoding="utf-8"?><message:StructureSpecificData '
            'xmlns:message="http://www.sdmx.org/resources/sdmxml/schemas/v2_1/message"><message:DataSet>'
            + series + "</message:DataSet></message:StructureSpecificData>").encode()


def test_wits_uses_the_newest_year_with_data_and_flags_ranges():
    catalog = [{"code": "8507.60.0010"}, {"code": "8708.91.5000"}, {"code": "9401.20.0000"}]
    asked = []

    def fake(url):
        asked.append(url)
        if "/year/2026/" in url or "/year/2025/" in url or "/year/2024/" in url:
            raise FetchError(url + ": HTTP 404")
        return _wits_xml([("850760", "2023", 5, 5, 5, 4), ("870891", "2023", 13.67, 7, 15, 6)])

    out, msgs, year = wits.refresh(catalog, fetch=fake, today="2026-12-19")
    assert year == "2023" and "/reporter/682/" in asked[-1]
    assert out["8507.60.0010"] == {"rate": 5.0, "basis": "official-wits-2023", "year": "2023", "hs6": "850760", "lines": 4, "min": 5.0, "max": 5.0, "avg": 5.0}
    assert out["8708.91.5000"]["rate"] == 15.0 and out["8708.91.5000"]["basis"] == "derived-wits-max-2023"
    assert "9401.20.0000" not in out
    assert any("range from 7% to 15%" in m for m in msgs) and any("940120" in m and "curated rate is kept" in m for m in msgs)


def test_wits_batches_long_lists_and_fails_soft():
    codes = [f"{8500 + i}.10.0000" for i in range(30)]
    seen = []

    def fake(url):
        seen.append(url.split("/product/")[1].split("/")[0].count(";") + 1)
        return _wits_xml([("850010", "2023", 5, 5, 5, 1)])

    wits.refresh([{"code": c} for c in codes], fetch=fake, today="2026-12-19")
    assert max(seen) <= wits.BATCH and sum(seen) == 30

    def down(url):
        raise FetchError(url + ": HTTP 404")

    out, msgs, year = wits.refresh([{"code": "8507.60.0010"}], fetch=down, today="2026-12-19")
    assert out == {} and year is None and "no SA tariff data" in msgs[0]
    with pytest.raises(FetchError):
        wits.refresh([{"code": "8507.60.0010"}], fetch=down, today="2026-12-19", soft=False)


def test_wits_cell_rules():
    from evtariff.refresh import _wits_adjust
    rec = {"year": "2023", "hs6": "870829", "lines": 2, "min": 3.0, "max": 4.5, "avg": 3.75}
    one = {**rec, "min": 15.0, "max": 15.0, "avg": 15.0}
    assert (_wits_adjust("KR", one)["rate"], _wits_adjust("KR", one)["basis"]) == (15.0, "official-wits-2023")   # one rate: official
    assert (_wits_adjust("SA", rec)["rate"], _wits_adjust("SA", rec)["basis"]) == (4.5, "derived-wits-max-2023")  # Saudi Arabia: the highest
    assert (_wits_adjust("TH", rec)["rate"], _wits_adjust("TH", rec)["basis"]) == (3.75, "derived-wits-avg-2023")
    assert (_wits_adjust("IN", one)["rate"], _wits_adjust("IN", one)["basis"]) == (16.5, "derived-wits-sws-2023")  # plus the 10% surcharge


def test_wits_goes_to_its_own_file_and_reads_hs2017_for_new_lines():
    from evtariff.refresh import WITS_TERRS, refresh_wits
    data = {"hs_catalog": [{"code": "8541.49.1050", "rates": {}, "basis": {}}]}

    def fake(url):
        if "/year/2023/" not in url:
            raise FetchError(url + ": HTTP 404")
        if "854140" in url:  # the HS 2017 subheading the new HS 2022 line came from
            return _wits_xml([("854140", "2023", 0, 0, 0, 3)])
        return _wits_xml([("850760", "2023", 5, 5, 5, 1)])  # 2023 has data, but not under the HS 2022 subheading

    ov, report = refresh_wits(data, today="2026-12-21", fetch=fake)
    assert set(ov["rates"]["8541.49.1050"]) == set(WITS_TERRS) and "own use only" in ov["_comment"]
    rec = ov["rates"]["8541.49.1050"]["KR"]
    assert (rec["rate"], rec["basis"], rec["hs6"]) == (0.0, "derived-wits-hs2017-2023", "854140")
    assert not report["errors"], report["errors"]


def test_the_open_edition_holds_no_wits_figure():
    """Saudi Arabia and Korea use their published standard rate, marked as an estimate. A missing rate must never look
    like 0%, so India, Morocco and Thailand are no place to import parts into. Nothing cites WITS."""
    from evtariff.build_snapshot import load_curated
    from evtariff.refresh import WITS_TERRS
    from evtariff.validate import validate
    d = load_curated()
    none = ("IN", "MA", "TH")
    assert not any(r["rates"].get(t) is not None for r in d["hs_catalog"] for t in none)
    for c in d["countries"]["countries"]:
        if c["territory"] in WITS_TERRS:
            assert ("assembly" in c["roles"]) == (c["territory"] not in none) and "origin" in c["roles"], c["code"]
    for t, std in (("SA", 5.0), ("KR", 8.0)):
        assert {r["basis"][t] for r in d["hs_catalog"]} == {"derived-standard"} and {r["rates"][t] for r in d["hs_catalog"]} == {0.0, std}
        assert "Estimate" in d["countries"]["territories"][t]["parts_note"]
    leaks = [k for k, v in d.items() if any(w in json.dumps(v, ensure_ascii=False) for w in ("WITS", "TRAINS", "reported to the WTO", "WTO data"))]
    assert not leaks, leaks
    assert validate(d).ok
    others = [t for t in ("US", "EU", "UK", "TR", "CA", "MX", "JP", "CN")]
    assert all(r["rates"].get(t) is not None for r in d["hs_catalog"] for t in others)
