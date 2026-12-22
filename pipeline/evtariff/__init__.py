"""EV Tariff Navigator data pipeline.

Builds versioned tariff snapshots from curated files (data/curated) and, where the
network allows, refreshes them from official sources (USITC HTS, Federal Register,
UK Trade Tariff API, national tariff schedules). See docs/ARCHITECTURE.md.
"""
__version__ = "1.0.0"
