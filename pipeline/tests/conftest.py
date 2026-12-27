import sys
from pathlib import Path

import pytest

PIPELINE = Path(__file__).resolve().parents[1]
if str(PIPELINE) not in sys.path:
    sys.path.insert(0, str(PIPELINE))

FIXTURES = Path(__file__).parent / "fixtures"


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    """A connector that a test did not replace fails at once instead of going online."""
    from evtariff.sources import http

    class Blocked:
        def open(self, *a, **kw):
            raise OSError("403 Forbidden: the tests do not use the network")
    monkeypatch.setattr(http, "_OPENER", Blocked())


@pytest.fixture
def fixtures() -> Path:
    return FIXTURES


@pytest.fixture
def curated():
    from evtariff.build_snapshot import load_curated
    return load_curated()


@pytest.fixture
def built(tmp_path):
    """A snapshot built into a temp dir (never touches data/snapshots or app/js/data)."""
    from evtariff.build_snapshot import build
    snap = build("2026.12.19-test", "2026-12-19T12:00:00Z", out_root=tmp_path / "snapshots", app_out=tmp_path / "app", quiet=True)
    return snap, tmp_path
