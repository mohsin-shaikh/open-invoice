# Phase 2 contract

Getting paid. The plan: [app-plan.md](app-plan.md). What it builds on: [phase-0.md](phase-0.md) and
[phase-1.md](phase-1.md); their rules still hold.

## Rules

1. **A payment is money in; its allocations say what it settled.** Whatever isn't allocated is the client's
   credit. An issued credit note's balance is client credit too. Those are the only two sources of credit.
2. **Credit is always traced to its source,** never pooled: applying or refunding it names the payment or the
   credit note it came from.
3. **Nothing is edited.** Taking an application off adds a negative allocation; taking a payment or refund back
   adds a reversal.
4. **A refund only comes out of credit.** To refund a paid invoice, issue a credit note for it and refund that.
5. **Client and currency always match** between a source and what it's applied to. No conversion.
6. No source is ever used past what it has, and no invoice is ever settled past its balance.
7. A payment whose credit was refunded can't be reversed until the refund is. An invoice can't be voided while
   it has money or credit applied, or an issued credit note made from it. A credit note can't be voided while
   any of it is applied or refunded.

## Data

`SCHEMA_VERSION` becomes 3; older `/next` files are refused, as before.

- **payments** gains `refunds_payment_id`: the payment whose leftover a refund gave back. A refund has either
  that, or an allocation to a credit note, never both; checks on the table refuse it on any other kind.
- Allocations of a **refund** to a credit note are negative; its reversal's are positive.
- **View `payment_balances`**, one row per payment of kind `payment`: `payment_id, amount, applied, refunded,
  remaining`. All but `amount` are 0 once it's reversed. Reversed refunds don't count.
- **State `credited`** for an issued invoice settled with credit alone (nothing paid). Label "Credited", good.
- **Settings** `reminder_subject` and `reminder_body`.

```ts
// repos/payments.ts
type CreditSource = { kind: "payment" | "credit_note"; id: string }
type Allocation = { document_id: string; amount: number }
receivePayment(db, { party_id, currency, amount, paid_on, method, reference?, notes?, allocations }, actor?): string
recordPayment(db, { …as now, keep_extra?: boolean }, actor?): string  // more than the balance only with keep_extra
applyCredit(db, source, allocations, actor?): void
unapplyCredit(db, source, document_id, actor?): void                  // all of it, back to the source
recordRefund(db, { source, amount, paid_on, method, reference?, notes? }, actor?): string
reversePayment(db, id, actor?): string                                // payments and refunds
suggestAllocations(invoices, amount): Allocation[]                    // pure: oldest due first
paymentsQuery({ partyId? })      // payments and refunds with client name, reversed, applied, refunded, remaining
paymentQuery(id)                 // the same, plus what it settled, its refunds or its source, and its reversal
documentPaymentsQuery(document_id)   // each gains `applied`: its part of this document
documentCreditsQuery(document_id)    // on an invoice, credit notes applied to it; on a credit note, where it went
openInvoicesQuery(party_id)          // id, number, issue_date, due_date, currency, total, balance
clientCreditQuery(party_id)          // { source, number, date, currency, amount, remaining }, only with some left
// repos/documents.ts
newCreditNote(db, { invoice_id, today }): DocumentDraft   // not saved
creditable(db, invoice_id, except?): number               // the invoice's total less its other issued credit notes
recordReminderOpened(db, invoice_id, actor?): void
documentsQuery({ …as now, sourceId? })                    // documents made from another, such as its credit notes
// repos/statements.ts
statementQuery({ party_id, currency, from, to, today })   // from null: since the start
```

- **Credit note drafts** copy the invoice's lines, discount, exemption and currency, with new line IDs and
  `source_document_id`. Their taxes use **the rates the invoice was issued with**, even if they've changed since;
  a tax group the invoice didn't use takes its current rates.
- **Issuing a credit note made from an invoice** also requires that the invoice is issued, has the same client
  and currency, and has at least that much left to credit.
- **Statement:** opening balance, then every issued invoice and refund (charges) and issued credit note and
  payment (credits) dated in the period with a running balance, then the closing balance. Drafts, void documents,
  and payments reversed are left out. Applying credit doesn't show, since it doesn't change what the client
  owes. When `to` is today or later it also gives the open invoices with their aging, and unused credit; the
  closing balance equals those invoices less that credit when nothing is dated after `to`.
- **events** gains `sort_order`: one write can add several within a millisecond, and history shows them in order.
- **Home** gains `credit` per currency: how many sources have some left, and how much.
- Every one of these writes an event on each document it touches, and on the client when it touches none:
  `payment_recorded`, `payment_reversed`, `credit_applied`, `credit_unapplied`, `refund_recorded`,
  `refund_reversed`, `reminder_opened`. The event's amount is that document's part, not the whole payment.

## Layout and who owns what

| Folder | Routes under `/next` |
| --- | --- |
| `src/core/payments` | `payments`, `payments/new`, `payments/:id` |
| `src/core/credits` | `credit-notes`, `credit-notes/new?invoice=`, `credit-notes/:id`, `…/edit`, `…/print` |
| `src/core/statements` | `clients/:id/statement` |
| `src/core/reminders` | None: exports `ReminderDialog({ invoiceId, onClose })`, `invoiceId` null when closed |

**Payments** joins the sidebar after Invoices. Credit notes are reached from the Invoices page, the invoice and
the client, and the command menu.

## Screens

- **New payment:** client, amount, date, method, reference, then their open invoices in that currency with an
  amount beside each. It fills oldest first until one is edited by hand. It always shows what's applied and what
  is kept as credit. `?client=` and `?invoice=` fill it in.
- **Invoice page:** payments and applied credit, each with its part of this invoice and a link to its source.
  Paying more than the balance says how much will be kept as credit and needs a tick. When the client has
  credit, "Apply credit". Actions gain "Credit note" and "Remind…".
- **Payment page:** where every cent went: invoices, refunds, credit left. Actions: apply, refund, reverse, and
  take one application off.
- **Credit note:** the invoice editor without due date, PO number or a choice of client and currency. Issuing
  offers to apply it to its invoice when that still owes something, on by default, in the same transaction.
  Its page shows where it went, with apply, refund and void.
- **Client page:** credit beside what's owed, credit notes and payments, and links to "Record payment" and
  "Statement".
- **Statement:** presets and custom dates, one currency at a time, on paper like the invoices, print and CSV.
- **Reminder:** subject and text filled in from the settings and still editable, to the primary contact's
  email, else the client's. "Open in mail app" uses `mailto:`; "Copy" is there for when that does nothing.
  It says to attach the PDF and links to it. History records that it was **opened**, never that it was sent.
- Refunding, reversing and taking an application off ask first and carry `data-agent-confirm`.

## Done when

Every balance can be traced to its payments and credits. A test runs hundreds of random operations and checks
after each that rule 6 holds, every document's balance is its total less the entries its page lists, every
source's remaining is its amount less the uses its page lists, and every client's statement closes at what they
owe less their credit.
