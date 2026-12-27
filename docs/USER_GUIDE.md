# User guide

EV Tariff Navigator answers one question for every part of an EV: **which country should it come from to pay the least tariff?** It shows tariff percentages and tariff codes only, no prices.

- [Open it](#open-it)
- [Your first five minutes](#your-first-five-minutes)
- [Find a part under any name](#find-a-part-under-any-name)
- [Get the newest tariffs](#get-the-newest-tariffs)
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

1. **Pick your automaker.** 20 that build in the US are listed with their public plants. Yours is missing, or you prefer not to say? Choose **Not listed** or **Skip for now**. The company never changes a tariff: it only fills in the factories.
2. **Pick the factories.** The **main factory** is where the car is built. If you like, add a second one to compare. Then choose where the car is sold, and click **Show my tariffs**.
3. **Read the Overview.** It says what tariff the parts carry on average, what it would be with every part from its lowest-tariff supplier country, which parts carry the most, and the total tariff on a car in each market.
4. **Open My parts.** Every part has its tariff code, today's tariff and the lowest-tariff country that already makes it. Click **Use** to switch a part to that country and watch the average change.
5. **Click any part or percentage** to see how it adds up: the normal rate, each extra duty, the law behind it and what does not apply.

The line at the top of most pages shows the company and its factories. **Change** opens the choices, at any time. **Start over**, at the bottom of the page, clears everything.

## Find a part under any name

Type into the search field at the top of any page: a name, a nickname, an abbreviation, a code, even a misspelling. "BECM", "octovalve", "gas pedal", "8507.60" and "transister" all work. Pick a part from the list, or press Enter to see every match.

The app knows 768 parts under more than 12,000 names: names in general use, and names that belong to one company, such as Tesla's, Volkswagen's or Bosch's. A part's own page has **What companies call it**, where each company name links to the page it was read on. The [whole list of company names](PART_NAMES.md) is in this folder.

If nothing matches exactly you get the closest parts, marked as such. A name that is missing? **Report an error**, at the bottom of the page, or [add it yourself](PART_NAMES.md#add-a-name).

## Get the newest tariffs

Press **Refresh tariffs**, at the top of every page. In a few seconds the app

1. takes over the newest reading of the official US, UK and EU tariffs, which the project's website makes every day;
2. asks the US Federal Register for new tariff notices;
3. tells you what changed, and what it does to the parts in your list.

The button shows the date of the tariffs in use. Nothing you entered is sent, and the app goes online at no other time. Without a connection it says so and keeps the tariffs it has.

**What changes by itself, and what does not.** The plain figures of the official tariffs do: the normal rate of a tariff line, and the percentage of an extra duty such as Section 232 or 301. What takes a person to read does not: a new duty, a changed list of goods, a new exemption. These are listed with a link, so you know about them, but the numbers stay as they are until they have been reviewed. Until then a refresh is marked as a daily reading that no person has gone through. **Go back to the reviewed data** undoes it.

**Canada, Mexico, Japan and China** publish their tariffs as large files, a few times a year. They come with the reviewed data, not with the button.

**If the US tariff could not be read** (its site does not always answer computers), the app says how old it is. You can take it from the official site yourself: under *Rules & updates → What's new*, open **Take the US tariff from the official file yourself**. It needs one download from hts.usitc.gov, which you then open in the app.

## Use your own parts list

The parts list you see first is a typical EV with typical supplier countries: 69 parts in six systems. To use yours, open **My parts → Import or export**:

1. Take the **template**, or any CSV file with a column of part names. Only the name is required:

   | Part name | Tariff code (if you know it) | Supplier country | Quantity | Value per piece (optional: only weights the averages) |
   |---|---|---|---|---|
   | Traction inverter | 8504.40.9578 | Germany | 1 | |
   | Hex bolt M8 | | China | 120 | |
   | Brake caliper | | Mexico | 4 | |

2. Fill in the names your company uses, and save the file as **CSV**.
3. **Open a CSV file**.

What the import does with gaps:
- **No tariff code**: it takes the code of the part your name matches, and marks the row "please confirm".
- **No supplier country**: it uses the usual one for that part, and says so.
- **A part or country it does not know**: the row is left out and named in the report. It is never counted as 0%.
- **An old tariff code** that has been replaced: it uses the current one.
- **No value**: it uses a typical value for that part. Values only decide how much a part counts in the averages, so any currency works and the app never shows them.

Your list stays in your browser. It is not sent anywhere.

## The pages

### Overview
Your plan in one paragraph: the average tariff on the parts, and what it would be from the lowest-tariff countries. Below it, the parts with the highest tariff, the total tariff on a car per market and factory, alerts, and what changes next.

### Find a part
- **Parts**: the search, with the tariff code and the lowest tariff into your factories for every match, or browse a vehicle system. Click a part for its codes, its names at different companies, its tariff from every usual supplier country, and what changes when it is **bought alone or inside an assembly**: a component bought on its own has its own code; built into a unit that crosses the border, it takes the unit's code. **Add** puts it in your parts list.
- **Tariff codes**: any of the 375 tariff lines, by code or words, with the normal rate in each importing country and the total rate from every supplier country.

### My parts
**Parts list** is the main table, by system and subsystem.

| Column | Shows |
|---|---|
| **Part** | The name and the tariff code in the country of your factory: 10 digits in the US and UK, 8 in the EU, the first 6 elsewhere. Click it for every detail |
| **Buy from** | The supplier country. Change it here |
| **Tariff today** | The total rate, with the agreement or the duties behind it |
| **Into …** | The same part from the same supplier into the second factory, if it is in another country |
| **Lowest-tariff country** | The best country that already makes the part, and the percentage points it saves. **Use** switches to it |

**Import or export** also offers other lists to start from: battery and e-powertrain only, battery only, a cell plant, or the most granular one, where every subassembly is split into its components. Every change that replaces something has an **Undo**.

**Vehicle systems (3D)** is an exploded EV. Drag to turn it, pinch or Ctrl + scroll to zoom, click a part or a button to pick a system. Colour it by system, by today's tariff or by the result of a scenario. Below the model, five ways to lower the tariff of the chosen system are worked out for you: buy nearby, buy from allies, make it locally, a phased mix, or buy the complete unit from a supplier. Each shows the tariff before and after, the moves, and a roadmap over 36 months. **Apply to my parts list** puts one into your plan.

### Factories & markets
- **Company & factories**: the company, its factories, the markets and the factory that supplies each. Click a car duty to see the breakdown and the rules of origin. **Compare locations** sets the countries side by side with the same parts list. Further down, every public site of the company with its source, and all 23 countries where a factory can stand, ranked.
- **Routes to market**: which of the two factories should supply which market, whether the duty on parts comes back when the car is exported, and what happens to a part's tariff when the car is built in the other factory.
- **Vehicle & assumptions**: the car (battery-electric or hybrid, passenger car or light truck, battery size and chemistry), the date the tariffs are worked out for, and the policy options that change the result, each a switch: quotas, export refunds, factory exemptions, CBAM. Only the options of your countries are shown.

### What-if
Click a question (buying or building elsewhere, a duty that goes up or is struck down) and its answer appears next to your plan, for every system and market. Click it again to take it away. **Build your own** combines a factory country, supplier countries per system and a tariff that does not exist yet.

### Report
A brief for reviews and supplier talks: the bottom line, systems, parts with the largest reduction, markets, risks and actions. Export it as **PDF**, **Excel**, **Markdown** or **JSON**, or copy it for an e-mail.

### Rules & updates
- **What's new**: the same as the panel behind **Refresh tariffs**: how old each official tariff is, what changed, what it does to your parts, and the new US notices.
- **Dates & roadmap**: a calendar of 75 tariff events, past and coming, and for each vehicle system what to do about it and when.
- **Data & sources**: every source with its link and how far it was checked, every duty, every agreement, the method and its limits. The **audit trail** shows the data version and its fingerprint (hash), so two people can check they use the same data.

## Reading the labels

**Colours**: green under 3%, amber under 10%, orange under 25%, red from 25%. "Local" means no border is crossed.

**pts** (percentage points): the difference between two rates. From 52.7% to 15% is 37.7 pts less.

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
| Which country should we buy this part from? | My parts: the row, or click it for every country |
| Is this still the current rate? | **Refresh tariffs**, at the top of every page |
| What does Hyundai or Bosch call this part? | Search it and open it: **What companies call it** |
| What is the tariff on an M8 bolt, a SiC MOSFET, a choke? | The search at the top of every page |
| Is it better to buy the inverter whole or in pieces? | Open it from the search: **bought whole or as its parts** |
| Which system carries the highest tariff? | My parts → Vehicle systems, coloured by *Duty today* |
| Which of our factories gives the lowest tariff? | Factories & markets → Company & factories: Compare locations |
| Which factory should supply which market? | Factories & markets → Routes to market |
| Do we get the parts duty back when we export the car? | Routes to market: each route shows the refund and the rule |
| A car built abroad with Chinese parts is sold in the US: what happens to those parts' tariffs? | Routes to market: market United States. The car pays the US car duty on its whole value; the parts' own US duties no longer apply |
| Does our Mexican plant meet USMCA? | Make it the main factory, then click the US market: all four tests are shown |
| What if a duty falls in court, or a new one comes? | What-if |
| What changes in the coming months? | Rules & updates → Dates & roadmap |
| Which rates should we check first? | The report's risk list, and every "estimate" or "verify" label |

## Your data

Everything you enter stays in this browser, on this computer. There is no account and no tracking. The app goes online only when you press **Refresh tariffs**, to read public tariff data; nothing you entered is part of that. To move your work, export the parts list as CSV and import it on the other computer.

**Before you act on a number**, confirm the code, the origin and the rate with your customs broker. This is a planning tool, not legal or customs advice.
