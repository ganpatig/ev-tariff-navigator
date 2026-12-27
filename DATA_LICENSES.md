# Where the data comes from, and what you may do with it

The code is under the [MIT licence](LICENSE). The tariff data comes from official publications, each with its own terms. The same terms apply when you reuse the data from this project, so keep this file with it.

| Data | Source | Terms |
|---|---|---|
| US tariff rates and codes | [Harmonized Tariff Schedule, USITC](https://hts.usitc.gov/) | US government work, public domain in the US |
| US extra duties, lists and dates | [Federal Register](https://www.federalregister.gov/) and [govinfo](https://www.govinfo.gov/) | US government work, public domain in the US |
| UK tariff rates and codes | [UK Trade Tariff service](https://www.trade-tariff.service.gov.uk/) | [Open Government Licence v3.0](https://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/), as listed on [api.gov.uk](https://api.gov.uk/hmrc/gov-uk-trade-tariff-api/). Contains public sector information licensed under the Open Government Licence v3.0. |
| EU tariff rates and codes | The EU tariff as carried by the same UK service, for Northern Ireland | As above |
| Canadian tariff rates | [Customs Tariff, CBSA](https://www.cbsa-asfc.gc.ca/trade-commerce/tariff-tarif/menu-eng.html) | Federal law. Anyone may reproduce it without asking, with due care for accuracy and not as an official version ([SI/97-5](https://laws-lois.justice.gc.ca/eng/regulations/SI-97-5/FullText.html)) |
| Mexican tariff rates | [Ley de los Impuestos Generales de Importación y de Exportación](https://www.diputados.gob.mx/LeyesBiblio/index.htm) | Text of a law, not protected by copyright (Ley Federal del Derecho de Autor, art. 14 VIII) |
| Japanese tariff rates | [Tariff schedule, Japan Customs](https://www.customs.go.jp/english/tariff/) | [Public Data License 1.0](https://www.customs.go.jp/copyright_e.htm). Source: Japan Customs website; processed for this project |
| Chinese tariff rates | [2026 tariff schedule, Ministry of Finance](https://gss.mof.gov.cn/) | Official document, outside copyright (Copyright Law of the PRC, art. 5) |
| Türkiye | Derived from the EU rate | As the EU rate |
| Saudi Arabia, South Korea | One standard rate for each country, entered by hand as an estimate | None |
| Plants and companies | Company pages and press, cited per plant | Facts with links to the source; the texts themselves are not copied |
| What a company calls a part | Company pages, service manuals and filings, parts shops and press, [cited per name](docs/PART_NAMES.md) | Facts with links to the source; the texts themselves are not copied |
| Components, teardowns, parts list, lead times, search words | Written for this project | MIT |
| 3D view | [three.js](https://threejs.org/) r149, in `app/vendor/` | MIT, © 2010–2023 three.js authors |

No government or authority named here endorses this project. The rates have been processed (matched to EV parts, averaged where national lines differ, rounded), so this is not an official version of any tariff. The links to every source are in [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md) and in the app under **Data & sources**.

Company names only identify public plant locations and the names companies use for parts. They belong to their owners.

## Not included: UNCTAD TRAINS

The World Bank's WITS service offers applied tariffs for many more countries from the UNCTAD TRAINS database. Its [terms](https://wits.worldbank.org/data/public/UNCTAD_TermsofUseandDisclaimer.pdf) allow researchers and businesses to use the data, but not to pass it on in another tool without written permission from UNCTAD. So this project contains none of it. That is why:

- Saudi Arabia and South Korea use a standard rate, marked as an estimate;
- India, Thailand and Morocco have no part tariffs and cannot be picked as a factory.

You can add the data to your own copy, for your own use: see [the full edition](docs/METHODOLOGY.md#13-the-full-edition-for-your-own-use). Please never commit `data/curated/wits_overlay.json` or the `private/` folder.
