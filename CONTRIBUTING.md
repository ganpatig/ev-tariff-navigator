# Contributing

Corrections from people who work with tariffs every day are what this project needs most. You do not have to write code.

## Report a wrong rate, code or plant
Open an issue and pick the form that fits. A link to the official source is what makes a fix fast. Please do not post company secrets: no prices, no supplier names, no internal parts lists. An issue is public.

## Change the data yourself
All data is in plain files under `data/curated/`:

| File | What it holds |
|---|---|
| `hs_catalog.csv` | Tariff lines and their US lists |
| `measures.json` | Extra duties: rate, countries, dates, exemptions, sources, and the US tariff heading behind each figure |
| `us_lists.json` | Codes on each official US list |
| `agreements.json` | Free-trade agreements and rules of origin |
| `vehicle_rates.json` | Duty on finished cars per market |
| `components.csv`, `teardowns.csv` | Components, and what each subassembly is made of |
| `part_names.csv` | More names for each part. A name that one company uses needs the company and the page where it says so |
| `parts_library.csv` | The parts of the typical EV |
| `automakers.json` | Companies and their public plants |
| `programs_flags.json` | Options, fees, flags and the calendar of coming changes |
| `sources.json` | Every source, with its link and how far it was checked |
| `national_lines.csv` | Which national line applies when a code has several |
| `notices.json` | What is asked of the Federal Register for new tariff notices |

Do not edit `live_overlay.json`, `hts_reviewed.json`, `data/snapshots/` or `app/js/data/snapshot.js` by hand: scripts write them.

After a change:

```bash
cd pipeline && python3 -m evtariff.validate && python3 -m evtariff.build_snapshot && cd ..
python3 scripts/gen_docs.py
node --test tests/*.test.js
```

Every rate, duty and plant needs a source in `sources.json`. Say how sure it is: `official` (read in the official text), `secondary` (law firm, press) or `curated` (compiled from several).

## Change the code
- The app is plain JavaScript (ES5), HTML and CSS in `app/`. There is no build step and nothing to install: open `app/index.html` through a local server and reload.
- The pipeline is Python 3.10 or newer and uses the standard library only.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) shows how the pieces fit. [docs/METHODOLOGY.md](docs/METHODOLOGY.md) has the formulas.

Run both test suites before you open a pull request:

```bash
node --test tests/*.test.js
cd pipeline && python3 -m pip install -r requirements-dev.txt && python3 -m pytest -q
```

## Ground rules
- **Neutral.** The tool favours no company. Company names appear only with public plant locations and with the names they use for parts.
- **Percentages and codes, no prices.**
- **A missing rate is never 0%.** If a rate is not known, the app says so.
- **Open data only.** Read [DATA_LICENSES.md](DATA_LICENSES.md) before you add a source. Data that may not be passed on (such as UNCTAD TRAINS) cannot go in.
- **Nothing the user enters leaves the browser.** No tracking and no accounts. The app goes online only when its user presses **Refresh tariffs**, and only to read public tariff data.
