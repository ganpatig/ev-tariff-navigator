# EV Tariff Navigator

**See the tariff code and the tariff of every part of an EV, from any supplier country into your factory, and what changes when the car is built somewhere else.** Free, open source, nothing to install.

![An exploded electric car with each system coloured by its tariff](docs/images/link-preview.png)

**Open it: [ganpatig.github.io/ev-tariff-navigator](https://ganpatig.github.io/ev-tariff-navigator/)** (no sign-up, laptop or phone)

**Or download it:** [the newest release](../../releases/latest) has one file that works offline on any computer, and a Windows app.

For people in sourcing, trade compliance, logistics and product planning. It shows tariff percentages and codes, never prices. Nothing you enter leaves your browser.

**Up to date with one click:** the button **Refresh tariffs** brings in the newest official US, UK and EU tariffs, shows what changed for your parts, and lists new US tariff notices.

## What you can do with it

| | |
|---|---|
| **Find the lowest-tariff country for every part** | Each of the 69 parts of a typical EV with its HTS code, today's tariff layer by layer, and the supplier countries that pay less |
| **Compare factories** | Pick your automaker (20 listed, 146 public sites) or just two countries: parts tariff, duty on the finished car, refunds on export |
| **Look up any part, under any name** | 768 parts, down to bolts, chokes and transistors, under more than 12,000 names: what engineers, buyers and [34 companies](docs/PART_NAMES.md) call them. Abbreviations and typos are fine |
| **See it in 3D** | Click through an exploded EV, system by system, with ways to lower each one's tariff |
| **Ask "what if"** | Another assembly country, no parts from China, a new duty, a duty struck down |
| **Use your own parts list** | Import a CSV with your company's part names: the app finds the tariff codes. Then export a report to PDF or Excel |

<table>
<tr>
<td width="50%"><img src="docs/images/names.png" alt="One part, and what different companies call it, each name with its source"><br><b>Every name</b>: what each company calls a part, with the source</td>
<td width="50%"><img src="docs/images/refresh.png" alt="The refresh panel: tariffs updated, what changed, new US notices"><br><b>Every change</b>: the newest tariffs with one click</td>
</tr>
<tr>
<td width="50%"><img src="docs/images/parts.png" alt="Parts list with tariff codes, today's tariff and lower-tariff countries"><br><b>Every part</b>: code, tariff, lower-tariff countries</td>
<td width="50%"><img src="docs/images/breakdown.png" alt="The duties that make up one part's tariff, with their sources"><br><b>Every layer</b>: which duty, and which law</td>
</tr>
<tr>
<td><img src="docs/images/systems.png" alt="Exploded 3D EV, one colour per system"><br><b>Every system</b>: pick it on the 3D car</td>
<td><img src="docs/images/factories.png" alt="Factory countries compared by parts tariff and total tariff on the car"><br><b>Every factory country</b>, compared</td>
</tr>
</table>

New here? The [user guide](docs/USER_GUIDE.md) starts with your first five minutes.

## How good is the data?

Every rate and duty in the app names its source and says how sure it is. The button at the top right shows the date of the tariffs.

The website reads the official US, UK and EU tariffs every day, and **Refresh tariffs** takes that reading over. Plain figures change by themselves: the normal rate of a tariff line, the percentage of an extra duty. A new duty, or a changed list of goods, is listed but not applied until a person has read it.

| Built in | Part tariffs come from |
|---|---|
| United States | The official tariff (HTS), and the official notices for Sections 232, 301 and 338 |
| European Union, United Kingdom | The official tariffs, through the UK Trade Tariff service |
| Canada, Mexico, Japan, China | Their official 2026 tariff schedules |
| Türkiye | The EU rate (customs union) |
| Saudi Arabia, South Korea | **Estimate**: one standard rate for every part |
| India, Thailand, Morocco | Not available as open data: suppliers and markets only |

Also in: 24 extra duties, 48 trade agreements with their rules of origin, car duties in 16 markets, and a calendar of 75 tariff events. [Method and limits](docs/METHODOLOGY.md) · [All sources](docs/DATA_SOURCES.md) · [All codes and rates](docs/DATA_CATALOG.md)

> **For planning, not legal advice.** It starts from a typical EV, not any company's real parts list. Tariffs change often. Confirm the code, the origin and the rate with a customs broker before you act on a number.

## Help make it right

If a rate, a code or a plant is wrong, [open an issue](../../issues/new/choose) and add the source. You do not need to code. [How to contribute](CONTRIBUTING.md)

## For developers

No build step and no packages to install for the app.

```bash
python3 -m http.server 8080 --directory app
```

Then open http://localhost:8080. To run the tests (Node 22 and Python 3.10 or newer):

```bash
node --test tests/*.test.js
```

```bash
cd pipeline && python3 -m pip install -r requirements-dev.txt && python3 -m pytest -q
```

[Architecture](docs/ARCHITECTURE.md) shows the folders, the data pipeline, and how to run your own copy with GitHub Pages, a daily reading of the tariffs and weekly data updates. The engine also works on its own in Node, and the data is plain JSON and CSV.

## Licence

Code: [MIT](LICENSE). Data: official publications, each with its own terms, listed in [DATA_LICENSES.md](DATA_LICENSES.md).

An independent project, not endorsed by any automaker or government. Company names only identify public plant locations and the names companies use for parts.
