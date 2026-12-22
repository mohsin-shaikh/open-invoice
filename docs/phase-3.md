# Phase 3 contract

Quotes and recurring invoices, each a module. The plan: [app-plan.md](app-plan.md). What it builds on:
[phase-0.md](phase-0.md), [phase-1.md](phase-1.md) and [phase-2.md](phase-2.md); their rules still hold.

## Quotes: rules

1. **A quote can't be invoiced for more than it quoted, before tax.** Tax isn't part of the limit: an invoice
   charges the rates of its own day, and splitting an amount can move a tax by a cent. "Net" below is
   `total - tax_total`.
2. What's **invoiced** is the net of its issued invoices. What's **left** also takes off its draft invoices, so
   two deposits can't both claim the same money. Issuing checks against the other issued ones, so it's the
   rule that can't be got round. Voiding or deleting an invoice frees its part. A credit note doesn't.
3. Work beyond the quote goes on an invoice of its own, and the refusal says so.
4. A quote can be invoiced while it's issued (expired or not) or accepted. Doing so accepts it, in the same
   write, and the dialog says so.
5. An accepted quote can still be voided. Neither can be while it has an invoice that isn't void, a draft
   included. Declined and void are final: copy the quote instead.
6. An invoice made from a quote keeps its client and currency; issuing checks both.

### Whole or in parts

- **Everything**, when nothing is invoiced yet: the quote's lines, discounts and all, with new line IDs.
- **A part** (a deposit, or any later stage) is a percentage of the quote's net or an amount before tax, up to
  what's left. **The rest** is a part of exactly what's left.
- A part is shared over the quote's lines by their net with `allocate`, so it adds up to the cent. Each line
  becomes quantity 1 at its share, no discount, its own tax group and kind, no item (a part of an item isn't one
  sold), the same name, and a description such as "30% of $100.00 quoted" or "Part of $100.00 quoted". Lines
  whose share is zero are left out.
- The invoice is a draft with today's date and the client's terms, open in the editor. Nothing is issued.

## Recurring: rules

1. **A schedule creates at most one invoice for each of its dates, ever.** `documents` gains `schedule_id` and
   `schedule_date`, unique together. Creating a draft and moving the schedule on are one write.
2. Dates are always counted from the start date, so the 31st becomes the 28th in February and the 31st again in
   March.
3. When the app opens, and when the day changes while it's open, it creates **one draft for every date that has
   come**, missed ones too: each is money someone owes. Nothing is ever issued by itself.
4. A date never comes twice: `next_date` is always after the last date it created one for, whatever is edited.
   Deleting a draft it made doesn't bring that draft back.
5. The end date is included. After the last date the schedule has ended.
6. **Paused** or archived creates nothing, and resuming or restoring skips the dates that passed. With the
   module off, or the client archived, nothing is created either, but it catches up afterwards.
7. A draft is dated with its schedule's date, so missed months can be told apart. Its due date uses the
   schedule's terms, else the client's, else the business's. Prices are the schedule's; taxes are the current ones.
8. One schedule that can't create its draft doesn't stop the others or the app, and it's shown as failed.
9. Opening the app writes nothing when nothing is due.

## Data

`SCHEMA_VERSION` becomes 4.

- **documents**: `schedule_id`, `schedule_date`, both or neither, invoices only, unique together. Copying a
  document drops them; restoring a deleted draft keeps them if the pair is free.
- **schedules**: `paused_at`. State: `archived`, `paused`, `ended` (no next date), else `active`.
- **State `invoiced`** compares net, and only when the quote's net is more than zero.
- **Lifecycle**: a quote also goes accepted → void, in `packages/shared` and the trigger.
- **Settings**: `quote_valid_days` (30), `quote_notes`, `quote_terms` (both empty).

```ts
// repos/quotes.ts
newQuote(db, { party_id?, today }): DocumentDraft                   // not saved
type QuotePart = { type: "all" } | { type: "percent"; value: string } | { type: "amount"; value: number }
quoteInvoice(db, quote_id, part, today): DocumentDraft               // for the preview, not saved
invoiceQuote(db, quote_id, part, today, actor?): string              // saves the draft, accepts the quote
quoteProgressQuery(quote_id)   // { net, invoiced, drafted, left, invoices: DocumentListItem[] }
// repos/schedules.ts
type ScheduleInput = { id?, name, party_id, frequency, interval_count, start_date, end_date, currency, terms_days,
  po_number, discount, is_exempt, notes, terms, lines: DraftLine[] }
occurrences(rule, { from, count }): string[]                         // pure; stops at the end date
newSchedule(db, { party_id?, today }): ScheduleInput                 // not saved
scheduleFromInvoice(db, invoice_id, today): ScheduleInput            // not saved; monthly, from the next month on
saveSchedule(db, input, today, actor?): string
pauseSchedule(db, id, actor?) / resumeSchedule(db, id, today, actor?)
archiveSchedule(db, id, archived, today, actor?)
scheduleDraft(db, input, date): DocumentDraft                        // what a date would create; for the preview too
hasDue(db, today): boolean
createDueDrafts(db, today, actor?): { created: { document_id, schedule_id, date }[]; failed: { schedule_id, message }[] }
schedulesQuery({ partyId? })   // with client name, total, state, next_date, last date created
scheduleQuery(id)              // the same, its lines, and the invoices it made
```

- Saving a schedule refuses a missing client, name on every line, quantity or price; a new
  start date more than a year back; an end before the start; an interval that isn't 1 to 99.
- Events: `accepted`, `declined`, `invoiced` on the quote (with the invoice's ID), `created_from_quote` and
  `created_by_schedule` on the invoice.

## Layout

| Folder | Routes under `/next` |
| --- | --- |
| `src/modules/quotes` | `quotes`, `quotes/new?client=`, `quotes/:id`, `…/edit`, `…/print` |
| `src/modules/recurring` | `recurring`, `recurring/new?client=&invoice=`, `recurring/:id`, `…/edit` |

Core never imports a module. Where core shows something of a module's (a client's quotes, an invoice's
schedule), it reads the database and links, and only while the module is on.

**The editor** is split so quotes and schedules reuse it: `src/core/invoices/DraftForm.tsx` holds the client,
lines, totals, notes and their behavior over a `DocumentDraft`, and knows nothing of saving, issuing or dates.

## Screens

- **Quote:** the invoice editor with "Valid until" in place of the due date. Its page: accept, decline, create
  invoice, copy, print, void; how much is invoiced, drafted and left, with the invoices.
- **Create invoice** from a quote: everything or what's left, or a part as a percentage or an amount before tax,
  with what it comes to before and with tax as it's typed.
- **Invoice:** "From quote QUO-0001", or "From schedule …, for Dec 1, 2026".
- **Schedule:** the same form with how often, start, end and terms; it saves when asked, not by itself. It lists
  the next dates, and says how many drafts it will create right away when the start has passed. Pause, resume,
  archive with Undo. "Make recurring" on an invoice starts one from it.
- **When drafts are created**, a notice says how many and links to them. Failures are shown on the Recurring page.
- Clients show their quotes and schedules; the command menu finds quotes by number and schedules by name.

## Done when

Random quotes invoiced in random parts, with drafts, voids and deletions between, never pass their net, and "the
rest" always lands on it exactly. Random schedules, opened on random days, edited, paused and resumed, never have
two invoices for one date, and without pauses or edits have exactly one for every date up to today.
