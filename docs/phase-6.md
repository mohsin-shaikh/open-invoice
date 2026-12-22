# Phase 6 contract

Reports, in the core. The plan: [app-plan.md](app-plan.md). What it builds on: [phase-0.md](phase-0.md) to
[phase-5.md](phase-5.md); their rules still hold.

Done when: **every figure opens the records behind it, and they add up to it exactly.**

## Rules for every report

1. A report is worked out from **entries**: one flat list of dated, signed amounts, each from one record. A figure is the
   sum of the entries under its key, and its records are those same entries. So they can't disagree. No figure is stored.
2. Nothing changes money already fixed: amounts come from issued documents' stored totals, lines and `line_taxes`, never
   worked out again from rates. Integers and decimal text only.
3. Drafts and void documents count nowhere, nor do reversed payments and their reversals, nor movements taken back.
4. Sales are **net**: after discounts, before sales tax, with shipping charged. Sales tax is never income.
5. Each report is in one currency, chosen among those in use, the business's first. Nothing is converted.
6. A period is two dates, both included. The presets are statements' plus last year and last quarter.
7. A report whose module is off isn't listed, except that figures a core report needs are always counted: profit includes
   expenses and cost of goods even with Expenses and Stock off. Records whose page is off are shown without a link.

## Basis

`basis` is `invoiced` or `cash`, from the setting `report_basis` (starts as `invoiced`), changed for one look in the address.

- **Invoiced:** invoices, sales receipts and credit notes (minus), whole, on their issue date.
- **Cash:** money on the day it was paid. A payment's part applied to an invoice or receipt is split over that document's
  lines and tax parts in proportion. To keep cents exact, the split is of the running total paid: the parts of what's been
  paid after, less the parts of what had been paid before, in order of date paid, then recorded. A document paid in full
  gives exactly its own amounts.
- Money not applied to anything is income too, on the day it came in, as **Not yet applied to an invoice**, with no tax
  known. Once applied it moves to the invoice, on the same date. Refunding it takes it away on the refund's date.
- Refunding a credit note is minus the refund, split over the note's lines and tax. Applying one moves no money, so
  it counts nowhere.
- So cash income plus sales tax for any period is payments less refunds, to the cent. Tests hold it to that.
- Expenses count on their date, and cost of goods on the sale's issue date, on both bases.

## The reports

1. **Profit and loss.** Income: sales of services, sales of products, sales without an item, shipping, returns and
   credits (minus, on the invoiced basis; refunds of credit notes on cash), not yet applied (cash). **Cost of goods sold**: the
   stored `unit_cost` × quantity of sales, less returns put back, rounded once per movement. Costs are in the business's
   currency, so all of them count there, those of sales in other currencies too, and the note says so; other currencies'
   reports have none. A sale whose cost is unknown is counted as such and said. Gross profit. Expenses by category. **Profit.**
   With cost of goods, one note says buying stock shouldn't also be recorded as an expense. Counts and adjustments aren't
   in profit; the note says so.
2. **Who owes what (aging).** As of today, by client and how late, as home's figures and with the same buckets. No period.
3. **Sales by client.** Invoiced basis: documents, sales, credits, net. No customer is a row.
4. **Sales by item.** Invoiced basis: quantity, net sales; and for tracked items cost and gross profit. Lines without an
   item are one row, shipping another. Only the cost of the shown currency's sales counts. Quantities are returned ones less.
5. **Time by project** (Time): minutes in all, billable, billed, unbilled; and what's unbilled is worth, as billing works it out,
   which opens the bill page. Running timers are left out.
6. **Stock value** (Stock): each item's on hand, average cost and value **on a date**, today first, from movements recorded up
   to the end of that day, local time. A value's records are what each movement changed it by, those taken back too. A year-end return needs it for December 31.
7. **Sales tax.** On either basis.
   - By rate, under state, county, city and other: name, rate, taxable sales, exempt sales, tax. A rate is its stored name,
     jurisdiction and rate, so a changed rate is its own row.
   - By state: where it went (the ship-to state, else the billing one; for a sales receipt and its credit notes, the
     business's), with sales, taxable, exempt, not taxable and tax. A credit note takes its source's state. States are compared
     trimmed and in capitals; none is "State not given".
   - Tax on all rates adds up to the documents' tax.
8. **Year-end.** One calendar year, the business's currency, either basis.
   - Schedule C: gross receipts (line 1), returns (line 2), cost of goods sold (line 4), then expenses by their
     category's line, in the form's order, with categories under each; those without a line last. Miles driven are added up
     beside line 9. Amounts are whole: what part of meals and the like is deductible is for the accountant.
   - Contractors: suppliers marked for 1099, what was paid them in the year from expenses, by payment method. What went by
     card or a payment app (method containing card, PayPal, Venmo, Stripe, Square or Cash App) is separate, as those are
     reported by the processor. Those at or over the threshold on the rest are marked: $600 up to 2025, $2,000 for 2026.
     Later years use the last known and say it's adjusted each year. The app keeps no tax IDs; it says to get a W-9.
   - Both say once that these are figures for an accountant, not a filing.

## Exports

- Every report and every list of records has **Export CSV**, with what's shown, as decimal numbers, dates as YYYY-MM-DD, and
  its currency, period and basis in columns or the file's name.
- **Everything for an accountant**: one ZIP for a period, made in the browser without a new dependency: CSVs of
  documents, their lines, line taxes, payments, what payments and credit notes went to, expenses, stock movements, clients and suppliers, items; and of each
  report. Records are those dated in the period; clients, suppliers and items are all of them. Receipt files stay in their folder:
  the expenses list names them, and the page says so.

## Home

Months and top clients become the same figures as Sales by client: net sales less credits, by issue date.
Each links to its report. A month below zero shows as such.

## Data

`SCHEMA_VERSION` stays 6: only a setting is added, and files without it start as `invoiced`.

```ts
// repos/reports.ts (split by report if long); a pure reader
type Basis = "invoiced" | "cash"
type Period = { from: string; to: string }
type ReportSpec =
  | { report: "profit" | "tax"; currency: string; basis: Basis } & Period
  | { report: "clients" | "items"; currency: string } & Period
  | { report: "aging"; currency: string; today: string }
  | { report: "time" } & Period
  | { report: "stock"; on: string }
  | { report: "year"; year: number; basis: Basis }
type ReportRecord = { key: string; date: string; type: DocumentType | "payment" | "refund" | "expense" | "movement" | "time"
  id: string; number: string | null; party_id: string | null; party_name: string | null; detail: string | null
  parent_id?: string /* a movement's item, a time entry's project */
  /** In the unit of the figure: money, minutes, or decimal text for a quantity. */ amount: number | string }
profitQuery(spec), agingQuery, clientSalesQuery, itemSalesQuery, timeQuery, stockValueQuery, taxQuery, yearQuery
recordsQuery(spec, figure: string): Query<{ label: string; records: ReportRecord[]; total: number | string } | null>
reportCurrenciesQuery                                    // in use, the business's first
exportQuery(period, basis, today): Query<{ name: string; rows: string[][] }[]>
```

Every row of a report carries the `figure` key of each of its amounts, and `recordsQuery` answers for each of those. Keys are
plain text, escaped, so they fit in an address; screens take them from the report and never build them. Totals have keys too.

## Layout

`src/core/reports`: `reports` (the list, by what they answer), `reports/profit`, `/aging`, `/clients`, `/items`, `/time`, `/stock`,
`/tax`, `/year-end`, `/export`, and `reports/records?report=…&figure=…&…` for any figure. Period, basis, currency and year are in the
address, carry over between reports, and Back returns to them. Each has a title, its period in words, Export CSV and
Print; printing leaves out the app around it.
