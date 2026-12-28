# Plan: rewriting Open Invoice

Status: written 2026-12-22, updated 2026-12-24. Phases 0 to 8 are built; [phase 9](phase-9.md) is being built, [phase 10](phase-10.md) gives the online assistant the rest of the app, and
[phase 11](phase-11.md) removes the on-device model.
The old pages are deleted, and the new app has moved from `/next` to the root.
The app is in development, so this plan drops old file formats and rebuilds the data layer and the screens. How the app works today:
[architecture.md](architecture.md).

**Decided on 2026-12-22**

| Question | Answer | What it changes |
| --- | --- | --- |
| Real invoices to bring over? | No | No import and no upgrade path |
| Local or server? | Hybrid | A local app that works alone, plus an optional cloud module |
| Who is it for? | Service businesses and shops | Time tracking and stock are both in, as modules |
| First country | United States | Sales tax, Letter paper, checks and ACH, Schedule C categories |

**Added on 2026-12-24**

| Question | Answer | What it changes |
| --- | --- | --- |
| Which model runs the assistant? | A small hosted one, through our server. No model runs in the browser ([phase 11](phase-11.md)) | Phase 9, before Cloud A |
| What is the server built with? | Hono, on Node | `server` starts in phase 9, and Cloud A adds to it |

## The short version

- **What it becomes:** the back office for a small US business, from quote to invoice to payment to tax
  time.
- **Local first, cloud optional.** The app is complete with no account: everything lives in a SQLite file
  the person owns. Turning on the cloud adds what a file can't do: sending email, taking card payments,
  and later syncing between devices and people.
- **Modules.** Everyone gets the core. A designer turns on Time, a shop turns on Stock, and nobody looks at
  sections they don't use.
- **What gets rewritten:** the schema, money math, store and pages. File access, the agent bridge, the theme
  and the assistant are kept.

| Phase | Adds | Module |
| --- | --- | --- |
| 0. Foundation | Schema, money math, store, app shell, module switches | Core |
| 1. Invoicing | Settings, clients, items, sales tax, invoices, printing | Core |
| 2. Getting paid | Payments across invoices, credit notes, refunds, statements | Core |
| 3. Quotes and recurring | Quotes that become invoices, schedules | Quotes, Recurring |
| 4. Expenses and time | Expenses, projects, timer, billing them to a client | Expenses, Time |
| 5. Stock | Stock counts, suppliers, purchase orders, sales receipts | Stock |
| 6. Reports | Profit, sales tax, year-end, exports | Core |
| 7. Local reach | More browsers, offline install, backups, the assistant | Core |
| 8. Ready for a second country | Tax country, tax IDs, US rules in one place | Core |
| 9. Hosted assistant | A better model through our server | Assistant |
| Cloud A. Connected | Email, invoice links, card and ACH payments | Cloud |
| Cloud B. Synced | Several devices, team accounts, encrypted cloud copy | Cloud |

Cloud A needs only phase 2, so it can start any time after that. I'd do it right after phase 2: getting an
invoice sent and paid online is likely worth more than any later module. Cloud B comes last.

## Keep, rewrite, drop

| Part | Verdict | Why |
| --- | --- | --- |
| React, React Router, ui-sdk, Vitest | Keep | Nothing here is held back by them |
| `db/dbFile.ts`, `db/writer.ts` | Keep | File picking, permissions and queued saves work |
| `src/agent`, `src/theme` | Keep | Independent of the data |
| `src/assistant` | Keep, retarget in phase 7 | Its tools name today's labels |
| `storage/db.ts` and its migrations | Rewrite | One clean schema instead of six steps |
| `billingSchema.ts` | Fold in | Its money types, snapshots and tests carry over |
| `invoices/invoice.ts` | Rewrite | Floating-point totals, one tax rate, status stored by hand |
| Pages and `app.css` | Rewrite | Built around the old model |

## Hybrid: how local and cloud fit together

```
  Browser                                        Cloud module (optional)
┌──────────────────────────────┐               ┌──────────────────────────────┐
│ Pages                        │   publish     │ API, accounts                │
│   │                          │   one issued  │ Invoice links                │
│ Store ── changes (outbox) ───┼──────────────▶│ Email provider               │
│   │                          │               │ Payment provider             │
│ SQLite file ◀── inbox ───────┼───────────────│ Events: viewed, paid, failed │
└──────────────────────────────┘               └──────────────────────────────┘
```

**Cloud A shares single documents, not the database.** The person presses Send, and only that issued document
goes up. An issued document never changes, so there's nothing to merge; only what's still due on it is told again. Payments and views wait in an inbox
that the app reads when it's next open, each applied once however often it arrives.

**Cloud B syncs everything** between devices and teammates. It's far harder, so it's separate:
- Each change carries a record ID, a revision and who made it. Different records merge cleanly; if two
  people edit the same draft, the app asks which to keep.
- Issued documents, payments and stock movements are only ever added, so they can't conflict.
- The server gives out invoice numbers, so two devices can't both issue INV-0042. Issuing then needs a
  connection; drafting doesn't.

**What this needs in phase 0**, because it's costly to add later:
- UUIDs for every record, never row numbers.
- A `changes` table written with every save, a revision on each record, and a mark left behind by deletes.
- An asynchronous store, so a page can't tell whether data came from the file or the cloud.
- An `actor` on each event, even while there's only one person.

**Rules for the cloud**
- Off by default. The app says exactly what leaves the computer before anything does. The hosted assistant
  follows this too: it sends the typed command, never the books.
- Turning it off keeps the file whole and usable, and deletes the cloud copy on request.
- Card details never touch the app or our server; the payment provider's own page takes them.
- Each business's data is separated on the server and tested for it. Invoice links are unguessable and can
  be switched off.

**Shape of the server:** TypeScript with Hono on Node, sharing the document types and money math with the app
through one package. Phase 9 starts it with no database, for the assistant only. Cloud A adds accounts and
storage on Cloudflare: Workers and D1. See [phase-12.md](phase-12.md).


## Modules

A module is a switch in Settings. It controls its sidebar section, its fields on shared screens and its
reports. Turning one off hides its data and never deletes it. Tables always exist, so files stay alike.

| Business | On from the start |
| --- | --- |
| Services | Quotes, Expenses, Time |
| Shop | Expenses, Stock |
| Both | All of these |

First run asks which one fits. Recurring and Cloud are turned on when wanted. Each module is a folder that
registers its routes, sidebar entry and settings; the core never imports from one.

## United States

There's no required federal invoice format, so the work is mostly sales tax and year-end.

- **Sales tax:** the business enters the rates it collects. A tax can be a group, such as state + county +
  city, charged at the combined rate and reported by part.
- Each item is taxable or not, and so is shipping, because states differ. A client can be exempt, with the
  certificate number and expiry date kept; exempt sales are reported separately.
- The app suggests a client's usual tax from the ship-to address. It doesn't know rates or decide where the
  business must collect. Looking up rates by address needs a paid service, so it could be a later cloud
  feature.
- **Year-end:** expense categories follow Schedule C. Contractors are marked for 1099, with what they were
  paid in the year. The app prepares figures; it doesn't file.
- **Sensitive numbers:** an EIN can be printed. The app doesn't store a contractor's Social Security number,
  since the file isn't encrypted.
- **Defaults:** USD, US addresses with a state list, Letter paper, Net 30, and check, ACH and card as payment
  methods. Other currencies still work.

An accountant should check the sales tax rules and reports before release.

## Data model

### Rules

1. **Money is whole numbers** in the currency's smallest unit. Quantities, unit prices and rates are
   decimal text, multiplied with exact integer math, never floats.
2. **Issued documents don't change.** Database triggers refuse it, so no screen, assistant or bug can.
3. **Nothing derived is stored as fact.** Paid, partly paid and overdue come from payments and today's date
   through a SQL view. Stock on hand is the sum of its movements.
4. **Documents copy what they show:** the business, the client, item names, prices and tax rates.
5. **Foreign keys are on.** sql.js switches them off after every export, so the store switches them back on.
6. **Archive, don't delete,** anything a document refers to.

### Tables

| Area | Tables | Notes |
| --- | --- | --- |
| Business | `organizations`, `settings` | One organization per file; the ID is there for the cloud |
| People | `parties`, `contacts`, `addresses` | A party is a client, a supplier or both |
| Catalog | `items`, `item_prices` | A service or a product; SKU, barcode and cost for products |
| Tax | `tax_rates`, `tax_groups`, `tax_group_rates`, `exemptions` | |
| Documents | `documents`, `document_lines`, `line_taxes` | See below |
| Money | `payments`, `payment_allocations` | One payment can settle several invoices |
| Numbering | `number_sequences` | One for each document type |
| Work | `projects`, `time_entries` | Time module |
| Spending | `expenses`, `expense_categories` | Expenses module |
| Stock | `stock_movements` | Only ever added to |
| Repeating | `schedules`, `schedule_lines` | Real tables instead of an invoice kept as JSON |
| History and sync | `events`, `changes`, `inbox` | What people see, and what the cloud needs |

**One `documents` table replaces `invoices`.** This is the biggest change from the schema you sent. Its
`type` is invoice, quote, credit note, sales receipt or purchase order. They share lines, taxes, snapshots,
numbering and printing, so one table means one editor and one set of rules. `source_document_id` links them,
such as an invoice to its quote.

**Totals, in order:** line amounts, less line discounts, less each line's share of the document discount,
then tax. Each tax is worked out once on the document's taxable total and rounded once, then shared across
its lines and its state, county and city parts so every breakdown adds up to it exactly.

**Numbers are given when a document is issued**, in the same transaction. Drafts show as "Draft", and issued
numbers have no gaps.

### Lifecycle

| Type | Stored | Shown |
| --- | --- | --- |
| Invoice | Draft → Issued → Void | Draft, Issued, Partly paid, Paid, Overdue, Void |
| Quote | Draft → Issued → Accepted, Declined or Void | The same, plus Expired and Invoiced |
| Credit note | Draft → Issued → Void | Draft, Open, Applied, Void |
| Sales receipt | Draft → Issued → Void | Draft, Paid, Refunded, Void |
| Purchase order | Draft → Issued → Closed or Void | Draft, Ordered, Partly received, Received, Void |

There's no "mark as paid" flag. **Mark paid** records a payment for the balance, dated today, so the books
always say where the money came from.

## App design

A sidebar replaces the top bar and shows only the modules that are on. On a phone it becomes a drawer.

```
┌──────────────┬──────────────────────────────────────────────────────────────┐
│ Open Invoice │ Invoices                                      [New invoice]  │
│              │ [All] [Draft] [Unpaid] [Overdue] [Paid]     Search…          │
│ Home         │ ┌──────────┬───────────┬──────────┬──────────┬────────────┐  │
│ Invoices     │ │ Number   │ Client    │ Due      │ Status   │    Balance │  │
│ Quotes       │ ├──────────┼───────────┼──────────┼──────────┼────────────┤  │
│ Clients      │ │ INV-0042 │ Globex    │ Jan 5    │ Issued   │  $1,200.00 │  │
│ Items        │ │ INV-0041 │ Initech   │ Dec 1    │ Overdue  │    $600.00 │  │
│ Time       ◦ │ │ Draft    │ Umbrella  │ –        │ Draft    │    $800.00 │  │
│ Expenses   ◦ │ └──────────┴───────────┴──────────┴──────────┴────────────┘  │
│ Stock      ◦ │                                                              │
│ Reports      │                                                              │
│ Settings     │                                              ◦ = module      │
│ books.db     │                                                              │
└──────────────┴──────────────────────────────────────────────────────────────┘
```

- **List:** saved filters, search, sort, and one menu of actions per row.
- **Record page:** the document, its actions, then payments and history beside it.
- **Editor:** the form and a live preview. Drafts save themselves; issuing is a deliberate step that checks
  for missing details and shows the final document.
- **Command menu (Ctrl/Cmd K):** jump to any client or document, or start a new one.
- **Undo** for archiving and for deleting a draft. Voiding asks first.
- Keyboard use, dark mode, phone width and print are part of every screen's "done".

## Phases

### Phase 0: foundation
- Schema, triggers and views; money and tax math in a package the server can share.
- An asynchronous store split by area, which rereads only what changed. Today every save reloads every
  invoice.
- The `changes` table, and module switches.
- App shell: sidebar, command menu, shared list, record and form layouts.
- **Done when:** tests show totals add up across hundreds of random documents, tax groups and discounts
  included; raw SQL can't edit an issued document; and replaying `changes` into an empty database gives the
  same data.

### Phase 1: invoicing
- First run: business name, state, type of business and first sales tax, then a first invoice.
- Settings: business details, logo, numbering, taxes, modules, default terms and notes.
- Clients with contacts, billing and ship-to addresses, and exemptions. Items with units and prices.
- Invoices: draft, issue, void, copy, history, PO number and shipping charge. Print or PDF with a logo, an
  accent color and two layouts.
- Home: what's owed, what's late, what needs doing next.
- **Done when:** it does everything today's app does, except recurring invoices (phase 3) and the assistant
  (phase 7). The old pages are then deleted.

### Phase 2: getting paid
- Payments split across invoices; overpayments kept as client credit; refunds.
- Credit notes from an invoice, applied to it or to another one.
- Client statements for any period.
- Local reminders: the app writes the email and opens it in the person's mail app, with the PDF attached by
  hand. Cloud A sends it properly.
- **Done when:** every balance can be traced to its payments and credits.

### Phase 3: quotes and recurring
- Quotes with an expiry date, turned into an invoice whole or as a deposit.
- Schedules with an end date. They create drafts when the app is opened, since nothing runs while it's
  closed. Sending on schedule needs the cloud.
- **Done when:** a quote can't be invoiced for more than its total, and a missed schedule never creates
  duplicates.

### Phase 4: expenses and time
- Expenses with a supplier, a Schedule C category and a receipt; mileage at a rate the person enters.
- Projects with a client and an hourly rate; a timer in the sidebar that survives a reload.
- **Bill unbilled work:** pick a client's hours and expenses and get a draft invoice.
- Receipts go in a folder beside the file. The whole database is rewritten on every save, so photos inside
  it would slow every save.
- **Done when:** no hour or expense can be billed twice.

### Phase 5: stock
- Products with stock on hand, a reorder level and cost. Issuing an invoice or receipt takes stock out;
  voiding puts it back.
- Suppliers and purchase orders, received in full or in part. Stock counts with a reason for each change.
- **Sales receipts** for goods paid for on the spot. Barcode scanners that type like a keyboard work in the
  item picker.
- Average cost, for profit by item. Whether that suits the business's tax return is for its accountant.
- One location, with no sizes or colors as variants yet.
- **Done when:** stock on hand always equals its movements, and every movement names its cause.

### Phase 6: reports
- Profit and loss, aging, sales by client and item, time by project, stock value. Cash or invoiced basis
  where that matters.
- Sales tax by state, county and city for a period: taxable, exempt and collected.
- Year-end: totals by Schedule C category, and contractor payments for 1099s.
- CSV for every report, and one export of everything for an accountant.
- **Done when:** every figure opens the records behind it.

### Phase 7: local reach
- Picking a file to save into works only in Chromium browsers. Elsewhere, keep the database in the browser's
  own storage and offer a download.
- Installable, usable offline, automatic dated backups, CSV import.
- **Assistant:** new tools for the new screens, and the eval set rewritten. It's off from phase 1 until then;
  the agent bridge keeps working throughout.
- **Done when:** the assistant scores at least what it does today (35 of 42) on the new set.

### Phase 8: ready for a second country
- A tax country for each business, tax IDs for clients and suppliers, one place for date and number styles, and
  the US rules in one country pack. The US stays the only country. Contract: [phase-8.md](phase-8.md).

### Phase 9: hosted assistant
- A Hono server that holds the model's key, prompt and limits. The books stay in the browser.
- The hosted model plans once a person turns it on. When it can't be reached, the assistant says so and the rest
  of the app carries on.
- The assistant leaves dev builds and gets its own settings page. Contract: [phase-9.md](phase-9.md).
- **Done when:** the hosted model gets at least 40 of the 42 scored commands right with nothing unsafe, and losing
  the server never runs a command twice.

### Cloud A: connected
- Account, then Send: an email with the PDF and a link to the invoice.
- Card and ACH payment on that page, recorded in the app with the provider's fee.
- Viewed, paid and failed shown in history. Scheduled reminders.
- The plan: [cloud-a.md](cloud-a.md). Its first step: [phase-12.md](phase-12.md).
- **Done when:** a payment event delivered twice is recorded once, and the app works as before with the
  cloud unreachable.

### Cloud B: synced
- Several devices, then teammates as owner, staff or read-only accountant.
- An encrypted cloud copy, with restore to a new computer.
- **Done when:** two devices that both worked offline end up the same, with nothing silently lost.

## How to build it

- The old pages stayed until the new ones could replace them, and are now deleted.
- `src/db`, `src/core` and `src/modules/<name>`; the shared money and document code in `packages/shared`, and
  the server in `server`, added in phase 9.
- Every schema change comes with a migration from version 7 on
  ([architecture.md](architecture.md#changing-the-schema)).
- Each phase ends with tests, lint, a build and a click through in the browser.

## Left out on purpose

A full cash register, card readers, several stock locations, product variants, marketplace links, payroll, tax
filing and double-entry accounting.

## Risks

| Risk | What we do |
| --- | --- |
| Serving both services and shops makes it too big | Core first; Time and Stock are separate and can each be dropped |
| The rewrite drags on with nothing usable | Phase 1 covers today's app before anything new starts |
| Sync is harder than it looks | Cloud A doesn't depend on it; phase 0 only lays the groundwork |
| Running a server means security, uptime and support | Phase 9's server stores nothing and has no accounts; hold as little data as possible after that |
| The hosted model costs money for every command | Access codes, daily limits, and a spending limit at the provider |
| The hosted model is retired or changes | One adapter to replace, and the eval to check it |
| Large files save slowly | Test with 5,000 documents in phase 0, and change the storage engine then if needed |
| Two tabs overwrite each other's file | One editing tab at a time, with a browser lock |

## Still to decide

1. **Who runs the cloud?** (before Cloud A) You host it as a paid service, people host it themselves, or both.
   Recommended: you host it, with the server code open like the app, so self-hosting stays possible.
2. **Phase 9's open questions** are at the end of [its contract](phase-9.md).
