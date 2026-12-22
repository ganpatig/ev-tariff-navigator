"""The US duty flags must match the official lists in us_lists.json."""
import copy

from evtariff.build_snapshot import load_curated
from evtariff.us_flags import compare, official
from evtariff.validate import validate


def test_catalog_flags_match_the_official_lists():
    rows = load_curated(overlay=False)["hs_catalog"]
    assert compare(rows) == []


def test_flags_for_known_lines():
    f = official().flags
    bolt = f("7318.15.8085")    # steel bolt: 50% metals duty, List 3, cannot be certified (chapter 73)
    assert (bolt["us_232_metal"], bolt["us_301"], bolt["us_232_auto"], bolt["us_cert"]) == ("metal", "25", "N", "")
    motor = f("8501.53.8040")   # traction motor: a metals derivative that can be certified for vehicle production
    assert motor["us_232_metal"] and motor["us_cert"] == "Y" and motor["us_232_auto"] == "N"
    bms = f("8537.10.9170")     # control unit: on the car-parts list and on the list of Canadian goods at 50%
    assert (bms["us_232_auto"], bms["us_338_ca"], bms["us_cert"]) == ("Y", "Y", "")
    chip = f("8542.31.0050")    # processor: 50% since the 2024 review
    assert (chip["us_301"], chip["us_301_list"]) == ("50", "2024")


def test_a_wrong_flag_fails_the_build():
    data = copy.deepcopy(load_curated(overlay=False))
    row = next(r for r in data["hs_catalog"] if r["code"] == "7318.15.8085")
    row["us_232_metal"] = "deriv"
    rep = validate(data)
    assert not rep.ok and any("7318.15.8085: us_232_metal" in e for e in rep.errors)
