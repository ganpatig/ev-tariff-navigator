# User guide

EV Tariff Navigator answers one question for every part of an EV: **which country should it come from to pay the least tariff?** It shows tariff percentages and tariff codes only, no prices.

- [Open it](#open-it)
- [Your first five minutes](#your-first-five-minutes)
- [Use your own parts list](#use-your-own-parts-list)
- [The pages](#the-pages)
- [Reading the labels](#reading-the-labels)
- [Typical questions](#typical-questions)
- [Your data](#your-data)

## Open it

| Where | How |
|---|---|
| **In the browser** | Open the web address on the project page. Nothing to install, no sign-up. It works on a phone too. |
| **Offline, any computer** | Download `ev-tariff-navigator.html` from the project's Releases and double-click it. It is the whole tool in one file: you can e-mail it or put it on a shared drive. |
| **Offline, Windows app** | Download `EV-Tariff-Navigator-Windows.zip`. Right-click it, choose **Extract All**, then double-click `EV-Tariff-Navigator.exe`. Windows may say it protected your PC, because the program is not code-signed: click **More info**, then **Run anyway**. If your company blocks unsigned programs, use the `.html` file in the same folder. |

## Your first five minutes

1. **Pick your company.** 20 automakers that build in the US are listed with their public plants. Not listed, or prefer not to say? Choose **My company is not listed** or **Skip for now**. The company never changes a tariff: it only fills in the factories.
2. **Pick the factories.** The **main factory** is where the car is built. If you like, add a second one to **compare**. Then tick the markets where the car is sold.
3. **Read the Overview.** It shows the average tariff on the parts, what it would be with every part from its lowest-tariff supplier country, the total tariff on a car per market, and the parts with the highest tariff.
4. **Open Parts & sourcing.** Every part has its tariff code, today's tariff and the countries that make it for less. Click **Use** to switch a part to another country and see the averages change.
5. **Click any percentage or part** to see how it is built: the normal rate, each extra duty, the law behind it and what does not apply.

The bar at the top of every page shows the company and both factories. Change them there at any time. **Start over**, at the bottom of the page, clears everything.

## Use your own parts list

The parts list you see first is a typical EV with typical supplier countries: 69 parts in six systems. To use yours:

1. In **Parts & sourcing**, click **Template**.
2. Open the file in Excel. One row per part. Only the name is required:

   | Part name | Tariff code (if you know it) | Supplier country | Quantity | Value per piece (optional: only weights the averages) |
   |---|---|---|---|---|
   | Traction inverter | 8504.40.9578 | Germany | 1 | |
   | Hex bolt M8 | | China | 120 | |
   | Brake caliper | | Mexico | 4 | |

3. Save it as **CSV** and click **Import CSV**.

What the import does with gaps:
- **No tariff code**: it takes the code of the part your name matches, and marks the row "please confirm".
- **No supplier country**: it uses the usual one for that part, and says so.
- **A part or country it does not know**: the row is left out and named in the report. It is never counted as 0%.
- **An old tariff code** that has been replaced: it uses the current one.
- **No value**: it uses a typical value for that part. Values only decide how much a part counts in the averages, so any currency works and the app never shows them.

Your list stays in your browser. It is not sent anywhere.

## The pages

### Overview
Your plan at a glance: parts tariff today and at best, the system with the highest tariff, the total tariff on a car per market, alerts, and shortcuts.

### Company & factories
- **The company's factories** by country, with what each makes, its status and the public source. **Make main** and **Compare** set the factories. **Use for cells** takes the battery cells from one of its battery plants.
- **Compare locations**: each country where the company builds cars, plus any you add. For each: the parts tariff today and at best, and the total tariff on a car in every market.
- **Markets and the factory that supplies each**: add markets and choose the factory. Click the car duty to see the breakdown and the rules of origin.
- **Every assembly country**: all 23 factory countries ranked with the same parts list.

### Vehicle & assumptions
The car (battery-electric or hybrid, passenger car or light truck, battery size and chemistry), the date the tariffs are worked out for, and the policy options that change the result, each a switch: quotas, export refunds, factory exemptions, CBAM. Only the options of your countries are shown.

### Parts & sourcing
The main table, grouped by system and subsystem.

| Column | Shows |
|---|---|
| **Part** | Click it for every detail |
| **Tariff code** | The code in the country of your factory: 10 digits in the US and UK, 8 in the EU, 6 elsewhere with "confirm national digits" |
| **Origin today** | The supplier country. Change it here. **Claim FTA** uses the free-trade rate where there is one |
| **Tariff today** | The total rate, with the agreement or the duties behind it |
| **Lowest-tariff alternatives** | Up to three countries that already make the part. "Check capability" marks a cheaper country that does not usually make it |
| **Saving** | Percentage points saved by the best country, with **Use** |

**Start from** offers other lists: battery and e-powertrain only, battery only, cell plant, or the most granular one, where every subassembly is split into its components.

### Vehicle systems (3D)
An exploded EV. Drag to turn it, pinch or Ctrl + scroll to zoom, click a part or a button to pick a system. **Colour by** shows the systems, today's tariff, or the result of a scenario.

Below the model, five ways to lower the tariff of the chosen system are worked out for you: buy nearby, buy from allies, make it locally, a phased mix, or buy the complete unit from a supplier. Each shows the tariff before and after, the moves, and a roadmap over 36 months. **Apply to my parts list** puts one into your plan.

### Routes to market
The two factories side by side: which one should supply which market, whether the duty on parts comes back when the car is exported, and what happens to a part's tariff when the car is built in the other factory.

### What-if scenarios
One click for common questions (assembly in another country, a supply base without China, a new 25% duty, a duty struck down in court) or build your own. The results stand side by side.

### Report
A brief for reviews and supplier talks: the bottom line, systems, parts with the largest reduction, markets, risks and actions. Export it as **PDF**, **Excel**, **Markdown** or **JSON**, or copy it for an e-mail.

### Part finder
656 components, from battery cells to bolts, chokes, transistors and raw materials. Type a name, a nickname, an abbreviation, a code or a misspelling: "BMS", "gas pedal", "transister", "8532". If nothing matches exactly, you get the closest parts, marked as such.

Click a part for its codes, its tariff from every usual supplier country, and **alone or inside its subassembly**: a component bought on its own has its own code; built into a unit that crosses the border, it takes the unit's code. **Add** puts it in your parts list.

### Tariff codes
Search any of the 375 tariff lines by code or words. See the normal rate in each importing country and the total rate from every supplier country.

### EV roadmap
The six systems in three phases (2027 to 2028), with actions, decision points and a calendar of 72 tariff events, past and coming.

### Data & sources
Every source with its link and how far it was checked, every duty, every agreement, the method and its limits. The **audit trail** shows the data version and its fingerprint (hash), so two people can check they use the same data.

## Reading the labels

**Colours**: green under 3%, amber under 10%, orange under 25%, red from 25%. "Local" means no border is crossed.

**pts** (percentage points): the difference between two rates. From 52.7% to 15% is −37.7 pts.

**How sure a rate is**

| Label | Meaning |
|---|---|
| official | Read in the official tariff or notice |
| secondary | From a law firm or the press, describing the official text |
| curated | Put together from several texts |
| estimate | Worked out: an average of several lines, or a country's standard rate. Saudi Arabia and South Korea are estimates throughout |
| in litigation | In force, but being challenged in court |
| verify | Check before you use it |

**Why can't I pick India, Thailand or Morocco as a factory?** Their part tariffs are not published as open data that this tool may pass on. You can still buy parts from there and sell cars there.

## Typical questions

| Question | Where |
|---|---|
| Which country should we buy this part from? | Parts & sourcing: the row, or click it for every country |
| Which system carries the highest tariff? | Vehicle systems, coloured by *Duty today* |
| What is the tariff on an M8 bolt, a SiC MOSFET, a choke? | Part finder |
| Is it better to buy the inverter whole or in pieces? | Part finder: open it, then **Whole unit** |
| Which of our factories gives the lowest tariff? | Company & factories: Compare locations |
| Which factory should supply which market? | Routes to market |
| Do we get the parts duty back when we export the car? | Routes to market: each route shows the refund and the rule |
| A car built abroad with Chinese parts is sold in the US: what happens to those parts' tariffs? | Routes to market: market United States. The car pays the US car duty on its whole value; the parts' own US duties no longer apply |
| Does our Mexican plant meet USMCA? | Make it the main factory, then click the US market: all four tests are shown |
| What if a duty falls in court, or a new one comes? | What-if scenarios |
| What changes in the coming months? | EV roadmap: calendar |
| Which rates should we check first? | The report's risk list, and every "estimate" or "verify" label |

## Your data

Everything you enter stays in this browser, on this computer. There is no account, no tracking and no server. To move your work, export the parts list as CSV and import it on the other computer.

**Before you act on a number**, confirm the code, the origin and the rate with your customs broker. This is a planning tool, not legal or customs advice.
