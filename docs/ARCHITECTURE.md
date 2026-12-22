# Architecture

A static web app, a small data pipeline, and scheduled jobs. No server, no accounts, no database needed.

```
official tariffs and notices ──► pipeline (Python) ──► data/snapshots/<id>/ ──► app (HTML + JavaScript)
   USITC, UK/EU tariff API,        curated files          versioned, hashed         runs in the browser,
   Federal Register, national      + official rates       and never changed         nothing leaves it
   schedules                       → checked → built      afterwards
```

**Principles**
1. **Every rate has a source and a version.** A result can be repeated later with the snapshot it used.
2. **The engine is pure.** The same data and inputs give the same result, in the browser and in the tests.
3. **People decide what the law says.** Rates come from tariff feeds. Duties set by notice or proclamation are read and entered by a person, with the source.
4. **A missing rate is never 0%.**
5. **Open data only** in the public build (see [DATA_LICENSES.md](../DATA_LICENSES.md)).

## Folders

| Folder | Contents |
|---|---|
| `app/` | The web app. No build step and no package to install: open it through any local server |
| `data/curated/` | The data people edit, plus `live_overlay.json`, which the pipeline writes |
| `data/snapshots/` | Built data versions. Each has `snapshot.json`, `rate_records.csv` and `manifest.json` |
| `pipeline/` | Python package `evtariff`: connectors, checks, build, comparison, alerts |
| `scripts/` | One-file build, website, Windows app, generated docs |
| `tests/` | App tests (Node's own test runner) |
| `launcher/` | Windows launcher (Go) that opens the one-file app |
| `db/` | Optional PostgreSQL schema for the snapshots |
| `.github/workflows/` | Tests, website, releases, weekly data update |

## The app

Plain JavaScript (ES5) in small files. Calculation modules run in Node as well, so they are tested without a browser.

| File | Role |
|---|---|
| `app/js/engine.js` | Duties, preferences, rules of origin, refunds, whole program |
| `app/js/sourcing.js` | Rate per supplier country, tariff codes, averages, recommendations |
| `app/js/plants.js` | Two factories and their routes to market |
| `app/js/companies.js` | Companies, plants and the comparison of locations |
| `app/js/finder.js` | Part search, whole against pieces, CSV import, granular list |
| `app/js/strategy.js` | Ways to lower one system's tariff, with a roadmap |
| `app/js/ev3d.js` | The exploded 3D model (three.js, in `app/vendor/`) |
| `app/js/files.js` | PDF and Excel writers, without libraries |
| `app/js/charts.js`, `util.js` | SVG charts; formatting, storage, downloads |
| `app/js/app.js` | State, navigation, drawers, first visit |
| `app/js/views/*.js` | One file per page |
| `app/js/data/snapshot.js` | The newest snapshot, written by the build |

**State.** One object (company, factories, vehicle, options, markets, parts list, scenarios), kept in the browser's local storage under `evtn.state.v2`. Every change re-runs the whole program, in a few milliseconds.

**Privacy.** The one-file build has a content security policy that blocks every network request.

## The data

A build takes the curated files, lays the official rates over them, checks the result and writes a new snapshot.

| File in `data/curated/` | Contents |
|---|---|
| `hs_catalog.csv` | 375 tariff lines with descriptions, EU and UK codes, and US list flags |
| `live_overlay.json` | Official rates as read, with date and national line. **Written by the pipeline** |
| `national_lines.csv` | The national line to use when a code has several |
| `us_lists.json` | Codes on the official US lists (Sections 232, 301, 338 and their exemptions) |
| `measures.json` | 24 extra duties: rate, scope, countries, dates, stacking, exemptions |
| `agreements.json` | 48 agreements with their rules of origin |
| `vehicle_rates.json` | Duty on finished cars in 16 markets |
| `countries.json` | Countries, territories, regions, roles, standard rates |
| `parts_library.csv`, `components.csv`, `teardowns.csv` | 84 parts, 656 components, 389 links between them |
| `search_terms.json` | Synonyms, abbreviations and part families for the search |
| `automakers.json` | 20 companies and 146 public plants |
| `programs_flags.json` | Options, fees, freight shares, flags, calendar |
| `roadmap.json` | Phases, actions, complete units, lead times |
| `hs_code_changes.json` | Corrected codes, old to new |
| `sources.json` | Every source with link, dates and verification |

### Commands

Run them from `pipeline/`. The build needs Python 3.10 or newer and nothing else.

```bash
python3 -m evtariff.validate                       # check the curated files
python3 -m evtariff.us_flags                       # compare the US flags with the official lists (--write to update)
python3 -m evtariff.build_snapshot                 # build a snapshot from the files as they are
python3 -m evtariff.build_snapshot --live          # read the US, UK and EU tariffs first
python3 -m evtariff.refresh --connectors national  # read the schedules of Canada, Mexico, Japan and China
python3 -m evtariff.diff OLD_ID NEW_ID             # what changed between two snapshots
```

The national schedules are large files that change a few times a year, so they are read on demand. That needs `openpyxl` and the `pdftotext` program (package `poppler-utils`). Canada and China publish each edition under a new address: set it in `pipeline/evtariff/sources/national.py`.

### Connectors

| Module | Source | Read |
|---|---|---|
| `usitc_hts` | US HTS, JSON export | every refresh |
| `uk_eu_tariff` | UK tariff, and EU tariff through the UK service's Northern Ireland feed | every refresh |
| `federal_register` | New US notices that cite catalog codes: a reading list, never applied by itself | every refresh |
| `national` | Canada (Excel), Mexico (PDF), Japan (web pages), China (PDF) | on demand |
| `wits` | UNCTAD TRAINS through the World Bank | your own use only |

A connector that cannot reach its source keeps the last values and reports it. It never guesses a code.

### Two editions
The normal build is the **open edition**: only data that may be passed on. `build_snapshot --full` adds UNCTAD TRAINS rates for five countries and writes to `private/`, which git ignores. [How to build it](METHODOLOGY.md#13-the-full-edition-for-your-own-use).

## Builds

```bash
python3 scripts/bundle.py          # dist/ev-tariff-navigator.html: the whole app in one file
python3 scripts/build_site.py --url https://NAME.github.io/REPO/    # _site/: the website with its link preview
python3 scripts/build_exe.py       # dist/EV-Tariff-Navigator.exe and the zip to hand out (needs Go 1.22+)
python3 scripts/gen_docs.py        # DATA_SOURCES.md, DATA_CATALOG.md and EV_ROADMAP.md from the data
```

`bundle.py` reads two optional settings: `EVTN_HOME` (address behind "Get the newest version") and `EVTN_ISSUES` (address behind "Report an error"). The workflows set both.

The Windows app is a small Go program that carries the one-file app, writes it to the user's local app folder and opens it in an Edge or Chrome window. It is not code-signed, so Windows asks on first start.

## Workflows

| File | When | What |
|---|---|---|
| `ci.yml` | every push and pull request | All tests; checks that the snapshot and the docs match the data |
| `pages.yml` | push to `main` | Builds the website and puts it on GitHub Pages |
| `release.yml` | a tag such as `v1.5.0`, or by hand | Builds the one-file app and the Windows zip and attaches them to a release |
| `refresh.yml` | Mondays, or by hand | Reads the official tariffs and opens a pull request with what changed |

**First-time setup of your own copy on GitHub**
1. *Settings → Pages → Source*: choose **GitHub Actions**. Then *Actions → Website → Run workflow*, once. After that every push updates the site.
2. *Settings → Actions → General*: tick **Allow GitHub Actions to create and approve pull requests**, for the weekly update.
3. *Actions → Release → Run workflow*: enter a version to publish the downloads.

## Tests

```bash
node --test tests/*.test.js                         # the app
cd pipeline && python3 -m pytest -q                 # the pipeline
```

The hand-worked examples run on the snapshot named in `tests/pin.js`, so new data cannot break them. `tests/latest.test.js` checks the newest snapshot.

## Optional: alerts and a database

For a private copy inside a company:
- `evtariff.alerts` compares two snapshots with saved parts lists (the app's JSON export or CSV) and posts to a Teams or Slack webhook when a change touches one of their codes or countries. Copy `alerts.example.json` to `alerts.json`. Keep webhook addresses in secrets. **Do not put your parts lists in a public repository.**
- `evtariff.db_load` loads a snapshot into PostgreSQL (`db/schema.sql`), with every rate keyed by data version.

## Using the data elsewhere

`data/snapshots/<id>/snapshot.json` is plain JSON; `rate_records.csv` opens in Excel. The engine works in Node:

```js
const engine = require("./app/js/engine.js").create(require("./data/snapshots/2026.12.22-r1/snapshot.json"));
const r = engine.partImport({ hs: "8504.40.9578", origin: "CN", assembly: "US", price: 100 });
console.log(r.totalRate);          // 37.5
```
