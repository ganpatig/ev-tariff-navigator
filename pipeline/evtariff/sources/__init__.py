"""Source connectors. Each returns {catalog code: record}; refresh.py writes the results to the overlay files.

| module             | source                                                                   | read              |
|--------------------|--------------------------------------------------------------------------|-------------------|
| usitc_hts          | US Harmonized Tariff Schedule, JSON export (hts.usitc.gov)                | every refresh     |
| uk_eu_tariff       | UK tariff and EU tariff (Northern Ireland feed), Online Trade Tariff API  | every refresh     |
| federal_register   | US Federal Register API: new tariff notices (alerts only)                 | every refresh     |
| national           | Canada, Mexico, Japan, China: whole schedules published as files           | on demand         |
| wits               | Saudi Arabia, Korea, Morocco, Thailand, India: UNCTAD TRAINS data          | own use only      |
"""
