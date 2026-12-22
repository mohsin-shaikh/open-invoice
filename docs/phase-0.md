# Phase 0 contract

The decisions every part of phase 0 shares. The plan and its reasons: [app-plan.md](app-plan.md).

## Layout

| Folder | Holds |
| --- | --- |
| `packages/shared/src` | Money, tax math and document types. No DOM, no React, no sql.js: the server will use it too |
| `src/db` | Schema, triggers, views, repositories, the async store |
| `src/core` | App shell, module registry, shared layouts, core screens |
| `src/modules/<name>` | One folder per module. `src/core` and `src/db` never import from here |
| `src/next` | Mounts the new app at `/next`: the one place that imports core, database and modules together |

The old app (`src/app`, `src/invoices`, `src/clients`, `src/dashboard`, `src/storage`) keeps working and
isn't edited. The new app mounts under `/next` until phase 1 replaces the old pages.

## Money (`packages/shared`)

- Money is an integer `number` in the currency's smallest unit, checked with `Number.isSafeInteger`.
- Quantities, unit prices, percentages and exchange rates are decimal strings such as `"1.5"`. They are
  parsed to `bigint` and a scale. No float ever touches them. `"8.875"` means 8.875%.
- Rounding is half away from zero, and happens once per amount named below.
- Quantities, prices and discounts can't be negative. Percent discounts are 0 to 100. A fixed discount is
  capped at what it applies to. Bad input throws `MoneyError` with a `field`.

```ts
type Discount = { type: "percent" | "fixed"; value: string } // fixed: in major units, such as "10.50"
type TaxPart = { id: string; name: string; rate: string }
type Tax = { id: string; name: string; parts: TaxPart[] } // a single rate is a tax with one part
type LineInput = {
  id: string
  kind: "item" | "shipping"
  quantity: string
  unitPrice: string
  discount: Discount | null
  tax: Tax | null // null: not taxable
}
type DocumentInput = { currency: string; lines: LineInput[]; discount: Discount | null; exempt: boolean }

function calculateTotals(input: DocumentInput): DocumentTotals
```

Order: line amount (quantity × price, rounded), less line discount, less the line's share of the document
discount, then tax. The document discount applies to `item` lines only, never shipping. Each distinct tax ID
is worked out once: its lines' net total × the sum of its part rates, rounded once. That amount is split
across parts by rate, and each part's amount across lines by net amount, both by largest remainder (ties to
the earlier one). A line's tax is the sum of its parts, so every breakdown adds up exactly both ways.
When `exempt`, the breakdown keeps the same entries with `taxable` and `amount` 0 and the net in `exempt`, so
exempt sales can be reported by state, county and city.

`DocumentTotals`: `subtotal` (item lines after line discounts), `discountTotal` (document discount),
`shippingTotal`, `taxableTotal`, `exemptTotal`, `nontaxableTotal`, `taxTotal`, `total`,
`lines: { id, amount, discount, documentDiscount, net, tax, taxParts: { taxId, partId, taxable, exempt, amount }[] }[]`,
`taxes: { id, name, taxable, exempt, amount, parts: { id, name, rate, amount }[] }[]`.
Always: `total = subtotal - discountTotal + shippingTotal + taxTotal`, and
`taxableTotal + exemptTotal + nontaxableTotal = subtotal - discountTotal + shippingTotal`.

## Schema (`src/db/schema.ts`)

All tables are `STRICT` and created together, unused modules included. `PRAGMA application_id` marks our
files and `user_version` is 1. There are no migrations before the first release.

Every table except `changes` and `inbox` has: `id TEXT PRIMARY KEY` (UUID), `organization_id` (except
`organizations`), `revision INTEGER NOT NULL DEFAULT 1`, `created_at`, `updated_at`, `updated_by TEXT NOT
NULL DEFAULT 'local'` (the actor). Things a document can refer to also have `archived_at`.

- **organizations**: name, legal_name, email, phone, website, ein, address columns, logo (data URL),
  default_currency 'USD'.
- **settings**: `key`, `value` (JSON), unique by organization and key. Enabled modules are the key `modules`.
- **parties**: name, email, phone, is_client, is_supplier (at least one), is_contractor_1099, currency,
  terms_days, default_tax_group_id, notes. **contacts**: party_id, name, email, phone, role, is_primary.
  **addresses**: party_id, kind billing or shipping, line1, line2, city, state, postal_code, country_code.
- **items**: type service or product, name, description, sku, barcode, unit_label, cost, is_taxable,
  tracks_stock, reorder_level. **item_prices**: item_id, currency, unit_price; unique by item and currency.
- **tax_rates**: name, rate, jurisdiction state, county, city or other. **tax_groups**: name.
  **tax_group_rates**: tax_group_id, tax_rate_id, sort_order. **exemptions**: party_id, state,
  certificate_number, expires_on.
- **documents**: type (invoice, quote, credit_note, sales_receipt, purchase_order), status (draft, issued,
  accepted, declined, closed, void), number, party_id, source_document_id, issue_date, due_date, expires_on,
  currency, exchange_rate, po_number, discount_type, discount_value, is_exempt, organization_snapshot and
  party_snapshot (JSON), the total columns named as in `DocumentTotals`, notes, terms, issued_at,
  accepted_at, declined_at, closed_at, voided_at.
- **document_lines**: document_id, sort_order, kind, item_id, name, description, quantity, unit_label,
  unit_price, discount_type, discount_value, tax_group_id, tax_name, amount, discount_amount,
  document_discount_amount, net_amount, tax_amount.
- **line_taxes**: document_line_id, tax_rate_id, name, jurisdiction, rate, taxable_amount, exempt_amount,
  amount.
- **payments**: kind (payment, refund, reversal), party_id, amount (positive), currency, method, reference,
  paid_on, reverses_payment_id, fee, notes. **payment_allocations**: exactly one of payment_id and
  credit_note_id, document_id, amount (negative when it undoes one).
- **number_sequences**: document_type, prefix, next_value, min_digits; unique by organization and type.
- **projects**, **time_entries**, **expenses**, **expense_categories**, **stock_movements**, **schedules**,
  **schedule_lines**: as the plan's phases 3 to 5 describe. A time entry and an expense each have a nullable
  `document_line_id` for the line that billed them. A stock movement has item_id, a signed decimal quantity,
  reason, document_line_id, unit_cost and note.
- **events**: document_id or party_id, type, actor, data (JSON).
- **changes**: `seq INTEGER PRIMARY KEY AUTOINCREMENT`, table_name, record_id, operation (insert, update or
  delete), revision, actor, data, created_at. `data` is JSON: an insert leaves out NULLs, an update holds only
  the columns that changed (NULL included), a delete has none. `revision` and `updated_by` aren't repeated in
  it. A change is identified across devices by its record and revision, so it has no ID of its own.
- **inbox**: external_id UNIQUE, type, data, received_at, applied_at.

Triggers:

1. **History.** Every insert, update and delete on every table but `changes` and `inbox` writes a `changes`
   row. Triggers are generated from the table list and its columns, so a new table can't be forgotten.
2. **Revision.** An update must set `revision = OLD.revision + 1`, or it's refused.
3. **Issued documents.** A document is inserted as a draft. Once it isn't one, only `status`, its timestamps
   (`accepted_at`, `declined_at`, `closed_at`, `voided_at`), `revision`, `updated_at` and `updated_by` can
   change, only along the lifecycle in the plan for its type. Its lines and line taxes can't be inserted,
   changed, moved or deleted. It can't be deleted. `INSERT OR REPLACE` and `UPDATE OR REPLACE` delete rows
   without firing delete triggers, so the BEFORE INSERT and BEFORE UPDATE triggers must refuse those too.
4. **Only added.** `payments`, `payment_allocations`, `stock_movements` and `events` refuse update, delete
   and replace.
5. A draft has no number; anything else has one, unique by organization and type.

No `ON DELETE CASCADE`: repositories delete a draft's children first, so each leaves its own mark.

Views: `document_balances` (document_id, total, paid, credited, balance) and `document_states` (document_id
and the `state` in the plan's "Shown" column, in snake_case, using today's local date), and `stock_on_hand`.

Settled while building it:

- `INSERT OR REPLACE`, `OR IGNORE` and `ON CONFLICT` are refused on every record table. Look a row up, then
  use `insert` or `update` from `query.ts`.
- `events.document_id` has no foreign key: events stay when a draft is deleted.
- A purchase order closed before everything arrived shows as `closed`, a state the plan's table leaves out.
- An invoice that is late and partly paid shows as `overdue`.

## Store (`src/db/store.ts`)

Everything is asynchronous. A write runs in one transaction. The areas it touched come from the `changes`
rows it wrote, and only queries that read those areas run again. `PRAGMA foreign_keys` is switched back on
after every `db.export()`. Pages use hooks, never the database.

```ts
type Area = "settings" | "parties" | "items" | "taxes" | "documents" | "payments" | "work" | "expenses" | "stock" | "schedules" | "events"
type Query<T> = { key: string; areas: readonly Area[]; read: (db: Database) => T }
type Store = {
  fileName: string
  query<T>(query: Query<T>): Promise<T>
  write<T>(run: (db: Database, actor: string) => T): Promise<T> // resolves once committed in memory
  subscribe(areas: readonly Area[], listener: () => void): () => void
  saveStatus: { get(): SaveStatus; subscribe(listener: () => void): () => void }
  flush(): Promise<boolean> // resolves once the file holds everything written so far
  close(): Promise<boolean>
}
useQuery<T>(query: Query<T>): { data: T | undefined; error: unknown }
useStore(): Store
useSaveStatus(): SaveStatus
```

Repositories (`src/db/repos/<area>.ts`) export queries and functions that take the database, so a page writes
`store.write((db, actor) => saveDraft(db, draft, actor))`. Saving to the file is merged: one write at a time,
and at most one more waiting, which exports the newest data when it starts.

## Modules (`src/core/modules.ts`)

```ts
type AppModule = {
  id: "quotes" | "recurring" | "expenses" | "time" | "stock"
  name: string
  description: string
  nav: NavItem[]
  routes: RouteObject[]
  settings?: ComponentType
}
```

Presets: services (quotes, expenses, time), shop (expenses, stock), both (quotes, expenses, time, stock).

## Measured on 2026-12-22

- `node scripts/bench-db.ts`, about 4 lines and a 3-part tax each: 20 MB at 1,040 documents and 94 MB at
  5,200, of which `changes` is about 62%. It took 149 MB before `changes` stored only what changed.
- In Chrome with 5,000 one-line invoices (27 MB): about 40 ms to save and 0.2 s to open the invoice list.
  That was the browser's own storage; a file on disk hasn't been timed.

`/next?file=browser` (dev only) uses the browser's own storage in place of a picked file. `window.books` then
has `seed(count)` and `timeSave()`.

## Left for phase 1

- Issuing checks for a client, a date and complete lines, but not for a business name or line names.
- The logo isn't in an issued document's copy of the business, so a new logo would show on old invoices.
- On phones, list values have no labels: a due date is a bare date, and empty ones show as dashes.
- Voiding a document that has payments is allowed for now. Phase 2 has to decide what happens to them.
