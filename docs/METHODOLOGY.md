# Methodology: how EV Tariff Navigator works out the tariffs it shows

This is the reference for every number in the app. The code is `app/js/engine.js`, a set of pure functions over one data snapshot, and `app/js/sourcing.js`, which turns its results into the percentages on screen. The tests in `tests/` check the formulas.

> **A planning tool, not a customs ruling.** Customs authorities decide the classification, the origin and the final rate of an entry. Confirm them with a licensed customs broker before you file. Every rate and duty layer in the app cites its source and says how sure it is (official, secondary, curated, estimate) and whether it is in force, in court or to be checked.

**Percentages only.** The app shows tariff percentages and tariff codes, never money. The engine does use values internally: they weight the averages, drive the rules-of-origin tests and decide which moves are worth making. Sections 2 to 7 describe those internals.

## 0. What the app shows

- **A part's tariff** is its total duty rate: the normal (MFN) rate or the free-trade rate, plus every extra duty that applies after exemptions, in % of the customs value. Processing fees (MPF, HMF, DTA) are listed in the breakdown but are not part of the rate.
- **The tariff code** is the importing country's own code where the data holds it: the 10-digit US HTS code, the 8-digit EU code, or the 10-digit UK code. Elsewhere it is the international 6-digit HS subheading, marked "confirm national digits".
- **The rate from each supplier country** comes from pricing the same part again from that country into the factory. The table shows the countries that usually make the part, the factory region's usual hubs, today's supplier country and the factory's own country. The part panel can list every supplier country (34).
- **The recommendation** is the lowest-tariff country that already makes the part. Known makers come from the parts library and the component catalog. A cheaper country that is not a known maker is shown as "check capability" and is never recommended; without this rule a free-trade partner would win for parts it does not make.
- **System, subsystem and program rates** are weighted by part value: Σ(rate × value) ÷ Σ value. Local parts count at 0%. The values are the library's typical shares, or the values in an imported parts list; they are not displayed. Without any values the average is a simple one.
- **The car's duty** is the finished-car rate into each market after the rule-of-origin test (§3 and §4).
- **"Percentage points"** (pts) are differences between two rates.

## 1. Building blocks

| Term | Meaning |
|---|---|
| **Country** | A place to buy from, build in or sell to (35 in the snapshot), e.g. `DE`, `MX`. |
| **Customs territory** | The tariff schedule that applies. All EU countries share `EU`. A part bought inside the factory's own territory crosses no border and pays no duty. |
| **Factory countries** | The 23 countries whose part tariffs are in the data (§8.1). India, Thailand and Morocco are supplier countries and markets, not factory countries, because their part tariffs are not available as open data. |
| **Tariff line** | One of 375 US HTS 10-digit lines (289 international subheadings) that cover an EV, with the EU and UK codes where they are known. Each holds the normal rate per importing territory and the US lists it is on. Each rate records how it was obtained. |
| **Measure** | An extra duty on top of the normal rate (24 in the snapshot): US Section 232, 301 and 338, anti-dumping and countervailing duties, surtaxes, counter-tariffs, CBAM, import taxes. |
| **Agreement** | A free-trade agreement, customs union or one-sided preference (48 in the snapshot, 6 of them not yet in force), with its members, cumulation, treatment of parts and rule of origin for cars. |
| **Evaluation date** | The date at which measures and agreements are tested (default: the date of the data). Anything that starts later or has expired is skipped. |

## 2. Importing a part

### 2.1 Same territory
If the supplier and the factory are in the same customs territory, there is no duty.

### 2.2 The normal rate
1. **MFN rate** of the tariff line in the importing territory.
2. **Preference.** If an agreement between the two territories is in force and covers parts, the rate is 0% under that agreement. The engine assumes the supplier certifies origin. Agreements that cover only some parts (RCEP, AJCEP, AKFTA, AIFTA, IN-JP, IN-KR) show the MFN rate and a note. Agreements not yet in force are listed but never applied.
3. **Relief for factories**, each an option under *Factories & markets → Vehicle & assumptions*:
   - *Canada*: parts for building cars enter duty-free under tariff item 9958.00.00, tyres excluded (on by default).
   - *Mexico*: PROSEC caps rates above 5% at 5%, simplified (off by default).
   - *Saudi Arabia*: the industrial customs exemption, or duty suspension in a special economic zone (both off by default).

### 2.3 Which extra duties apply
A measure applies when the importing territory, the scope (part or car), the dates, the supplier country and the tariff line all match, and its option under *Vehicle & assumptions* is on.

| How the rate is set | Example |
|---|---|
| Fixed rate | Section 301, forced-labor duty at 10% or 12.5% |
| By line, from an official list | China Section 301 (7.5%, 25%, 50% or 100%); Section 232 metals (50%, 25%, or 15% in total) |
| Listed lines only | Section 232 car parts; Section 338 on goods of Canada |
| By year | EU CBAM |
| By exporter | EU countervailing duty on electric cars from China |

A supplier country can have its own treatment:

| Mode | Extra duty | Used for |
|---|---|---|
| add | the rate | most measures |
| cap | `max(0, cap − normal rate)`, so the total equals the cap | "15% in total" for car parts and cars from the EU, Japan and Korea, and car parts from Taiwan; the forced-labor caps of 10% (EU, Taiwan) and 12.5% (Japan, Korea, Switzerland) |
| quota | in-quota or out-of-quota rate, chosen by an option | UK-built cars into the US; Chinese EVs into Canada |

A layer with no rate for the case, such as a company-specific anti-dumping duty, is shown as **not quantified**. It is never shown as zero.

### 2.4 Order, exemptions and exclusions
Section 232 car duties come first, then Section 232 metals, then the rest. For each layer in turn:
1. **Exempt** if it does not apply under the agreement claimed. Parts that qualify under USMCA are exempt from the Section 232 car-parts duty and the forced-labor duty.
2. **Excluded** if an earlier layer replaces it. The car-parts duty replaces the metals duty, the forced-labor duty and the Brazil duty; the metals duty replaces the forced-labor and Brazil duties.
3. **Not applied** if the line is on that measure's official list of exempt goods.
4. Otherwise it is added.

Layers that do not apply stay visible in the breakdown with the reason. The China Section 301 duty stacks on everything.

**A choice the importer has.** A US factory can certify that certain metal parts are for building vehicles; they then pay the car-parts duty instead of the metals duty (heading 9903.94.07). The engine works out both and uses the lower one, and the breakdown says so. The option can be switched off under *Vehicle & assumptions*.

**Worked example** (tested): a battery cell (8507.60.0010) from China into the US pays 3.4% + 25% Section 232 car parts + 25% Section 301 = **53.4%**. The forced-labor duty is dropped because Section 232 replaces it. The same cell from Korea pays **15% in total**, and from Mexico, when it qualifies under USMCA, **0%**.

### 2.5 The US lists
`data/curated/us_lists.json` holds the codes as read from the official notices, and `pipeline/evtariff/us_flags.py` works out which catalog lines are on which list.

| Duty | Lines on it | Notice |
|---|---|---|
| Section 232 car parts, 25% (15% in total from some countries) | 76 | 90 FR 14705, and later inclusions |
| Section 232 metals, 50% / 25% / 15% in total | 41 / 23 / 6 | 91 FR 34085 |
| Parts that can be certified for vehicle production | 25 | 90 FR 48451 |
| China Section 301, 7.5% / 25% / 50% | 27 / 315 / 23 | 83 FR 28710, 83 FR 40823, 83 FR 47974, 84 FR 43304, 89 FR 76581 |
| Section 338 on listed goods of Canada, 50% | 42 | 91 FR 68861 |
| Forced-labor Section 301: exempt lines | 53 | 91 FR 47318 |
| Brazil Section 301, 25%: exempt lines | 55 | 91 FR 45516 |

Section 232 metals on goods outside chapters 72, 73, 74 and 76 applies only when the listed metal is at least 15% of the weight. The tool assumes it is. The 10% rate for goods made with at least 85% US metal is not modelled.

### 2.6 Fees
| Fee | Rate | Notes |
|---|---|---|
| US merchandise processing fee | 0.3464% | With its minimum and maximum per entry, turned into a rate for a typical entry. Waived for US free-trade claims. |
| US harbor maintenance fee | 0.125% | Ocean freight only |
| Mexico DTA | 0.8% | Waived with preference |

### 2.7 Customs value and Incoterms
US, Canadian and Australian duties are charged on the FOB value; everywhere else on the CIF value (with freight and insurance). The engine turns each line's price at its Incoterm into both. With `P` the price, `f` the freight share, `i` insurance 0.3%, `oc` origin charges 1%, `dc` destination charges 1.5%, `r` the duty rate, `φ` the fee rate and `v` = 1 for FOB territories or `(1 + f)(1 + i)` for CIF territories:

| Incoterm | FOB value |
|---|---|
| EXW | `P × (1 + oc)` |
| FCA, FOB | `P` |
| CPT, CFR | `P / (1 + f)` |
| CIP, CIF | `P / ((1 + f)(1 + i))` |
| DAP | `P / ((1 + f)(1 + i) + dc)` |
| DDP | `P / ((1 + f)(1 + i) + dc + (r + φ) × v)`: the supplier's price already contains the duty |

**Who carries tariff changes.** Under DDP the supplier pays the duty, but it is inside the price and comes back at the next negotiation. Under every other Incoterm the buyer pays it. The part panel shows this per line.

Freight shares are indicative: 0.5% within a country, 2% within a region, 15% by air, 2.5% to 6% between regions by sea.

## 3. Importing the finished car
- **Normal rate**: the car duty of the market for the vehicle class (passenger car or light truck), by value where a market has tiers. If an agreement is in force and the car **meets its rule of origin** (§4), the rate is 0%. Agreements can exclude vehicle classes; KORUS excludes light trucks.
- **Extra duties**: chosen and stacked as for parts. Some are charged on part of the value only:
  - US Section 232 on cars that qualify under USMCA falls on the non-US content.
  - Canada's counter-tariff on qualifying US cars falls on the content from outside Canada and Mexico.
- **UK-built cars** pay 10% into the US within the 100,000-car quota. The reduced rate is for cars, not for UK parts.
- **Customs value**: a share of the retail price (default 85%), FOB or CIF by market.

## 4. Rules of origin for the car
Each part's value counts as **originating** when its country is in the agreement's zone. The factory's own work counts when the factory is in a member country.

| Rule | Test | Agreements |
|---|---|---|
| Customs union | Free circulation: always met | EU–Türkiye |
| Non-preferential | Assembly confers origin (option) | EU 0% on US-built cars |
| Maximum foreign content | Non-originating materials ÷ ex-works price ≤ the limit; for EVs, also a limit for the battery where the agreement has one | EU–UK: 60% car and 70% battery in 2026, 45% and 30% from 2027. EU–Japan, EU–Korea, EU–Mexico, CETA, PEM and UK agreements: 45% to 55% |
| Regional value content | Net cost or build-down method at or above the threshold | KORUS 35% / 55%; CPTPP 45% / 55%; US–Morocco 35%; others per agreement |
| USMCA | All four: (1) regional content ≥ 75%; (2) core parts ≥ 75%; (3) labour value content ≥ 40% (passenger car) or 45% (light truck), including credits; (4) ≥ 70% of steel and aluminium bought in North America | USMCA |

When a car misses a rule, the app names the rule and the gap, for example "labour value 39.6%, needs 40%". A car built in Mexico with a US and Asian supply base often misses the labour rule.

Simplified on purpose: a part's origin is its supplier country (no tracing below tier 1); core parts are pooled without super-core averaging; tolerance rules are not modelled.

## 5. The whole program
For each market, with the car's ex-works value as the base:

```
total tariff on the car = parts duty paid at the factory
                          − US Section 232 parts offset (3.75% of the retail price, US-built cars, until 30 Apr 2030)
                          − duty refunded on export (§9)
                          + duty on the finished car in that market
```

The offset is not counted on top of a refund that already returns the same duty. Averages across markets count every market equally.

**Flags** come from a curated list of 40 conditions (for example the US connected-vehicle rule, forced-labour screening, the EU battery passport, Canada's quota for Chinese EVs) and from the calculation itself (a rule of origin missed, a duty in court, a rate to be checked). A market is marked **blocked** when a rule bars the car: a China-built car cannot be sold in the US.

## 6. What-if scenarios
A scenario combines any of: moving assembly (with the same suppliers or the region's usual ones), moving a system to another supplier country, replacing China as a source, other Incoterms, a new hypothetical duty, and switching a measure off (for example if a court strikes it down). Each is a full re-run of the program, shown next to the current plan and split by duty layer.

## 7. Routes to a lower tariff for one system
`app/js/strategy.js` builds the scenarios in the 3D explorer. Every one is re-run through the whole program, so rules of origin, the offset and refunds stay consistent.

1. **Make in region, buy from allies, make local.** For each part of the system that pays duty, the cheapest candidate country is found. Moves are accepted one at a time, largest saving first, and only if the program as a whole improves.
2. **Best mix, phased.** First re-source to existing makers abroad; then localise in the factory's own country, only where that saves clearly more.
3. **Buy a complete unit** (battery pack, e-drive, charging module, thermal module) from a tier-1 supplier in another country. The unit's own content decides whether it qualifies for the free-trade rate. If it does not, it pays the full rate and never counts as originating in the car. If it is mostly Chinese inside, the app also shows the duty if customs treated it as Chinese.

Each move has an indicative lead time per subassembly (for example 18 months to re-source cells, 36 to localise them) and falls into a window: 0–6, 6–18 or 18–36 months. The lead times are planning values, not supplier quotes. The search finds good moves, not a proven optimum.

**Colours in the 3D view**: under 1%, 1–5%, 5–15%, 15–30%, 30% or more.

## 8. The data

### 8.1 Where the part tariffs come from
| Factory country | Source | Edition read |
|---|---|---|
| United States | USITC, Harmonized Tariff Schedule | 22 Dec 2026 |
| European Union | EU tariff (TARIC), as carried by the UK Trade Tariff service | 22 Dec 2026 |
| United Kingdom | UK Trade Tariff service | 22 Dec 2026 |
| Canada | CBSA, Customs Tariff T2026-3 | 1 Dec 2026 |
| Mexico | Law of the general import and export taxes (LIGIE) | as amended 13 Oct 2026 |
| Japan | Japan Customs, tariff schedule | 3 Dec 2026 |
| China | Ministry of Finance, 2026 tariff schedule | 2026 |
| Türkiye | The EU rate: customs union for industrial goods | as the EU |
| Saudi Arabia, South Korea | **Estimate**: the country's standard rate for every part (5% and 8%), and 0% on headings 8532, 8533, 8534, 8541 and 8542 (WTO Information Technology Agreement) | see below |

**Saudi Arabia and South Korea.** Neither publishes its full tariff as an open file that this tool may pass on. Most industrial goods pay the standard rate, but some parts pay less or more (up to 15% in Saudi Arabia). The app marks every one of these rates as an estimate. Check the code with ZATCA or the Korea Customs Service before you rely on it.

**India, Thailand and Morocco** have no part rates here, for the same reason. A missing rate must never look like 0%, so these countries cannot be picked as a factory.

### 8.2 One code, several national lines
A 6-digit subheading can hold several national lines. When they carry the same rate, that rate is used and marked official. When they differ, the line that fits the part is used if an analyst chose one (`data/curated/national_lines.csv`); otherwise the average of the lines, marked as an estimate. The tooltip gives the number of lines and their range.

Each rate says how it was obtained:

| Label in the app | Meaning |
|---|---|
| official | Read from the official tariff service or schedule |
| official · car assembly | The duty under authorised use for the industrial assembly of cars (EU and UK) |
| average of its lines | The national lines differ; their average is used (estimate) |
| standard rate | The country's standard rate, used for every part (estimate) |
| EU rate | Türkiye applies the EU rate |
| no label | Entered by an analyst; two lines where the official schedule gives an amount per unit, not a percentage |

### 8.3 Versions
Each snapshot in `data/snapshots/<id>/` holds `snapshot.json` (everything the engine reads), `rate_records.csv` (one flat record per rate, with dates, source and hash) and `manifest.json` (SHA-256 of every dataset, counts, and the report of the last pull). The id is `YYYY.MM.DD-rN`. The same input always gives the same hash. **Data & sources** in the app shows the version, the hash and every source.

### 8.4 Corrected codes
When a pull shows that a code is wrong or retired, it is corrected and recorded in `hs_code_changes.json` with the reason. The old code keeps working in saved programs and imported lists.

### 8.5 Updates
Two jobs read the official sources. **Every day** the website reads the US, UK and EU tariffs and the Federal Register, for the button *Refresh tariffs*. **Every week** a job builds a new snapshot and lists what changed, for a person to review before it goes live.

The daily reading takes over plain figures only: the normal rate of a tariff line, and the percentage of an extra duty whose heading in Chapter 99 of the US tariff the data names (`measures.json`, `headings`). Each figure it changes says so in its note. What a program cannot read for sure is listed and changes nothing: a heading that is new, gone or worded differently, a tariff code that has disappeared, a rate that is no longer a percentage, a new notice. The lists of goods behind an extra duty are in the legal notes, which no feed carries: a person reads the notice and updates `measures.json` and `us_lists.json`.

## 9. Two factories and routes to market
`app/js/plants.js` runs the program once per factory. The second factory buys each part from the main factory's supplier country, from its own region's usual suppliers, or from the country set for that part. Each market is worked out from both.

With `V` the car's ex-works value and `D` the parts duty paid at the factory:

| Figure | Definition |
|---|---|
| Parts tariff | Value-weighted duty on the parts into that factory, % of their customs value |
| Refund | The share of `D` returned when the car leaves the factory's customs territory |
| Parts duty kept | (`D` − refund − US offset) ÷ `V` |
| Car duty | Duty on the finished car in the market |
| Total | Parts duty kept + car duty, both as % of `V` |

**One part along a route.** Its own rate into the factory, less the refund, plus the car's duty. The car's duty also falls on the duty already kept in the part: `total = kept + car rate × (1 + kept)`. This is why a car's origin matters more than its parts' origins once it crosses a border. A Chinese part in a car built outside the US pays the *car's* US rate as part of the car, not its own US rate. That rate also falls on duty-free parts and on the assembly work.

**Refund of parts duty when the car is exported:**

| Factory | Rule used here |
|---|---|
| United States | Manufacturing drawback (19 U.S.C. 1313): 99% of the normal duty, of Section 301 (China, Brazil) and of the Section 232 car-parts duty. Not refunded here: Section 232 metals, anti-dumping duties, the forced-labor duty (not confirmed). On by default. |
| US, Canada, Mexico, to each other | None counted: USMCA limits drawback to the lower of the two duties. |
| Saudi Arabia | None. Gulf customs law refunds only goods re-exported as they came in; parts built into a car do not qualify. The industrial exemption or a special economic zone avoids the duty at import instead. |
| Elsewhere | Option, off by default: 99% of the normal duty (inward processing, IMMEX or national drawback). |

**Special economic zone in Saudi Arabia**: parts enter without duty; a car that leaves the zone for the Saudi market pays 5%, and does not count as a Gulf product.

**Which country a car comes from.** The US applies the substantial-transformation test. Body, paint, battery pack and final assembly normally give the car the origin of the factory's country. A car bolted together from a nearly complete Chinese kit can stay Chinese, and then the duties on Chinese EVs apply. The app raises a flag for this.

## 10. Components and search
**Components** (`data/curated/components.csv`, 684 rows): name, other names, system, US HTS code, usual supplier countries, and the subassemblies it goes into. **Teardowns** (`teardowns.csv`, 389 links) give each subassembly's split into components by share of its value: a typical teardown, not supplier data.

**Whole or in pieces.** A component bought alone has its own code. Built into a subassembly that is imported as a unit, it takes the unit's code. The comparison sets the unit's rate against the sum of its components' rates from the same country. Components shipped together as a kit for the unit are classified as the unit (General Rule 2(a)).

**Search** never comes back empty. It scores each item on the best of: the whole name, another name, an abbreviation spelt out ("BMS"), all words found, some words found, the same family of parts, and similar spelling. Words match across US and UK spelling, singular and plural, and one or two wrong letters. When nothing scores well, the closest names are shown and marked as closest matches, with a "did you mean". Digits search the codes.

**Your own parts list** (CSV or Excel's CSV export): a row needs a part name. The tariff code, supplier country, quantity and value are optional. A row without a code takes the code of the best clear match, and says so. Rows with an unknown part or country are left out and named, never counted as 0%.

## 11. Companies and factories
`data/curated/automakers.json` lists 20 automakers that build in the US and 146 of their sites worldwide: place, country, type, status and whether it builds plug-in cars or their batteries, from company pages and press. Sites that no cited page covers are marked "compiled from public sources".

**The company never changes a tariff.** Picking one only fills in its factories and usual markets. A factory counts as its country, so any site in the same country gives the same rates. The parts list stays the generic EV. The one exception is the EU countervailing duty on cars built in China, which differs by maker group.

**Compare locations** takes the same parts list to each candidate country with the same supplier countries, and shows the parts tariff today, the parts tariff with every part from its lowest-tariff country, and the total tariff on the car per market.

## 12. Known limits
- Rates are those of the data date. Tariffs change often: check the code on the day you ship.
- Anti-dumping and countervailing duties are country-wide rates. Your supplier may have its own rate. Scope rulings are not modelled.
- The parts list is a typical EV with typical supplier countries, not any company's. Averages depend on its value shares.
- Known makers are typical countries, not a survey. "Check capability" means exactly that.
- Four lines are new codes for which the China list is assumed to carry over from the old code; the app marks them.
- Rules of origin are simplified content tests (§4).
- The forced-labor Section 301 duty is being challenged in court. Refunds are possible if it falls.
- Section 232 battery duties, "excess capacity" Section 301 duties and other proposals are in the calendar but not in the rates.
- EU CBAM is an indicative estimate, not a certificate price.
- Incentives (US 45X, UK grant, China and India schemes) appear as information only.
- VAT, GST and similar taxes are not tariffs and are left out.

## 13. The full edition, for your own use
The World Bank's WITS service gives access to the UNCTAD TRAINS database, which holds applied part rates for Saudi Arabia, South Korea, India, Thailand and Morocco. Its terms let you use the data but not pass it on inside another tool without written permission. So it is not in this project, but you can add it to your own copy:

```bash
cd pipeline
python3 -m evtariff.refresh --connectors wits      # downloads the rates to data/curated/wits_overlay.json
python3 -m evtariff.build_snapshot --full          # builds private/snapshots/ and private/app/snapshot.js
cd ..
python3 scripts/bundle.py --full                   # writes private/ev-tariff-navigator.html
```

The file and the `private/` folder are in `.gitignore`. Please do not publish them. See [DATA_LICENSES.md](../DATA_LICENSES.md).
