# Phase 1 contract

Invoicing in the new app. The plan: [app-plan.md](app-plan.md). What it builds on: [phase-0.md](phase-0.md).

## Layout

Each area is a folder in `src/core` with its pages, tests and own CSS file (`nx-` class names), and exports its
routes. `src/next/NextApp.tsx` only joins them.

| Folder | Routes under `/next` |
| --- | --- |
| `src/core/home` | index |
| `src/core/invoices` | `invoices`, `invoices/new`, `invoices/:id`, `invoices/:id/edit`, `invoices/:id/print` |
| `src/core/clients` | `clients`, `clients/new`, `clients/:id`, `clients/:id/edit` |
| `src/core/items` | `items`, `items/new`, `items/:id/edit` |
| `src/core/settings` | `settings`, `settings/<section>` |
| `src/core/fields` | Shared inputs, no routes |
| `src/core/paper` | The printed document, no routes |

Shared inputs: `DecimalInput` (a text field that keeps the exact decimal string, never a float, and says what's
wrong on blur), `AddressFields` (US states as a list when the country is US, free text otherwise),
`CurrencySelect`, `DateField` (ISO string), `PartyPicker` and `ItemPicker` (search, plus "Create …").
Forms that don't save themselves warn before leaving with unsaved changes.

Archiving and deleting a draft happen at once with an Undo in the toast. Voiding, and reversing a payment, ask
first. Anything that removes or voids carries `data-agent-confirm`.

## Data added in `src/db`

- **images**: id, organization_id, data (a data URL of a PNG, JPEG or WebP, at most 300 KB). Only ever added to.
  `organizations.logo` becomes `logo_image_id`, and `organization_snapshot` keeps that ID, so an issued invoice
  keeps the logo it was issued with and the picture is stored once.
- **settings**: `accent_color` (`#rrggbb`), `layout` (`classic` or `modern`), both copied into
  `organization_snapshot` with `paper_size`.

```ts
// repos/settings.ts
saveLogo(db, dataUrl | null, actor?): void
getImage(db, id): string | null;  imageQuery(id)
listSequences(db): { document_type, prefix, next_value, min_digits }[];  sequencesQuery
saveSequence(db, { document_type, prefix, next_value, min_digits }, actor?): void  // refuses a next number already used
// repos/documents.ts
newInvoice(db, { party_id?, today }): DocumentDraft      // not saved; default terms, notes, currency, tax
draftOf(details: DocumentDetails): DocumentDraft         // for editing
previewDraft(db, draft): DocumentDetails                 // totals and taxes of an unsaved draft, never writes
copyDocument(db, id, today, actor?): string              // a new draft, with new line IDs and today's dates
restoreDraft(db, draft, actor?): string                  // undo of a delete, under new IDs
checkIssue(db, id): Problem[]                            // what issueDocument would refuse, plus warnings
documentEventsQuery(id)
// repos/payments.ts
recordPayment(db, { document_id, amount, paid_on, method, reference?, notes? }, actor?): string
reversePayment(db, id, actor?): string
documentPaymentsQuery(document_id)                       // each with whether it was reversed
// repos/taxes.ts
suggestTaxGroup(db, party_id): TaxGroup | null
// repos/home.ts
homeQuery(today)   // by currency: owed, overdue, drafts, received this month, aging, invoiced by month, top clients
```

- `Problem` gains `level: "error" | "warning"`. Issuing also requires a business name and a name on every line.
  An exempt client whose certificate is missing or expired is a warning, as is a due date before the issue date.
- **Suggested tax:** none for an exempt client; else the client's default; else the tax on the last invoice
  issued to the same ship-to state, city and ZIP code; else none. The person can always change it.
- **Payments in phase 1** settle one invoice, up to its balance. Mark paid records one for the balance, dated
  today. Taking a payment back adds a reversal. Splitting, credit and refunds are phase 2.
- An invoice with payments can't be voided until they're reversed.

## Screens

- **First run:** business name, state, kind of business and an optional first sales tax, then straight to a
  first invoice.
- **Invoice editor:** the form beside a live preview (below it on narrow screens). A draft saves itself shortly
  after typing stops, and before leaving. Issuing shows the final document and every problem, linked to its
  field. Lines can be reordered by keyboard. Shipping is a line of its own kind.
- **Invoice page:** the document, its actions, then payments and history beside it.
- **Paper:** `classic` and `modern`, Letter or A4, logo and accent color (text on it always readable), exempt
  certificate, tax by part, PO number, amount paid and balance. It takes a `DocumentDetails` and draws only
  what that holds. Saving a PDF is the browser's print dialog. Long invoices repeat the table header and never
  split a row or the totals.
- **Invoice list:** row actions, a total column, and CSV of what's shown. Cells that would start a formula in a
  spreadsheet are escaped.

## Done when

Everything today's app does works in the new one, except recurring invoices and the assistant. The old pages
are deleted only after the owner agrees.
