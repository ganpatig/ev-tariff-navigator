"""scripts/bundle.py: which addresses a build of the app may read."""
import importlib.util
import re
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]


@pytest.fixture
def bundle(monkeypatch):
    for k in ("EVTN_HOME", "EVTN_ISSUES", "EVTN_FEED"):
        monkeypatch.delenv(k, raising=False)
    spec = importlib.util.spec_from_file_location("bundle", ROOT / "scripts" / "bundle.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _page():
    return (ROOT / "app" / "index.html").read_text(encoding="utf-8")


def _reads(html):
    return re.search(r"connect-src ([^;]*);", html).group(1).split(), re.findall(r'<meta name="evtn:feed" content="([^"]*)">', html)


def test_the_app_reads_its_own_website_and_the_federal_register_only(bundle):
    hosts, feed = _reads(bundle.with_links(_page()))
    assert hosts == ["'self'", "https://ganpatig.github.io", "https://www.federalregister.gov"]
    assert feed == ["https://ganpatig.github.io/ev-tariff-navigator/feed/"]


def test_a_copy_on_another_address_reads_its_own_feed(bundle, monkeypatch):
    monkeypatch.setenv("EVTN_FEED", "https://someone.github.io/copy/feed/")
    hosts, feed = _reads(bundle.with_links(_page()))
    assert hosts == ["'self'", "https://someone.github.io", "https://www.federalregister.gov"] and feed == ["https://someone.github.io/copy/feed/"]


def test_the_feed_must_be_encrypted(bundle, monkeypatch):
    monkeypatch.setenv("EVTN_FEED", "http://someone.github.io/copy/feed/")
    with pytest.raises(SystemExit):
        bundle.with_links(_page())
