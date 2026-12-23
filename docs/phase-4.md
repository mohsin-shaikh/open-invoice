# Phase 4 contract

Expenses and time, each a module, and billing both. The plan: [app-plan.md](app-plan.md). What it builds on:
[phase-0.md](phase-0.md) to [phase-3.md](phase-3.md); their rules still hold.

"Work" below is a time entry or an expense.

## Billing: rules

1. **Work is on at most one invoice line, ever at once.** Its `document_line_id` is that line. Work with none is
   unbilled. Linking work that already has a line is refused, never moved.
2. Work can only be linked to a line of a **draft invoice** for its own client, in its own currency.
3. **Work comes free again** when its line is removed, its draft is deleted, or its invoice is voided, in the same
   write. A credit note doesn't free it.
4. **Undo takes it back.** A draft line carries the work it bills (`billed`), so undoing a removed line or a
   deleted draft links it again. If any of it has been billed elsewhere since, the undo is refused and says so:
   a line must never come back without its work, or the same hours could be billed twice.
5. Copies (copy, credit note, quote, schedule) never carry `billed`.
6. While work is on an invoice, draft or issued, what was billed can't change and it can't be deleted: for time
   its project, date, minutes, rate and billable; for an expense its client, project, date, amount, currency,
   miles, rate and billable. Take it off the invoice first. Its category, supplier, receipt, payment method and
   description can still change.
7. Triggers enforce 1, 2 (a draft invoice, and no running timer) and 6 for issued invoices, so raw SQL can't get round them either.
8. An invoice with billed work keeps its client and currency.

### What an invoice gets

- **Time:** one line for each project and rate, or one for each entry. Quantity is the line's minutes as hours,
  rounded once to 2 decimals; unit "hour"; unit price is the rate. Named after the project. The description is
  the dates (first and last when there are more than three), or the entry's own description and date. Time starts with the client's usual tax, as a new line does.
- **Expenses:** one line each, quantity 1 at its amount, named by its description, else its category. **Mileage**
  is miles at the rate, unit "mile". Expenses start with no tax, as tax was usually paid when buying; the editor
  can change it.
- Time without a rate goes on with an empty price, which the draft can't be issued with.
- The result is a new draft, open in the editor, or lines added to an existing draft for that client and currency.
  Nothing is issued.
- What the billing screen shows as the amount is what the lines come to, not a separate sum.

## Time: rules

1. A project has a client, an hourly rate and a currency (else the client's, else the business's). An entry's rate
   is its own if set, else its project's, so changing the project's rate changes its unbilled entries.
2. A project's client and currency can't change once any of its time or expenses is on an invoice.
3. **One timer runs at a time.** It's a time entry with `started_at` and no `ended_at`, so it's in the file and
   survives a reload, a crash and another computer. Starting another stops the first.
4. Stopping sets the minutes from the clock, to the nearest minute and at least 1. The entry's date is the day it
   started. A running entry can't be billed or have its minutes typed.
5. Turning the module off stops the timer.
6. Durations are typed as `1:30`, `1.5`, `90m` or `1h 30m`, and shown as `1:30`. An entry is 1 minute to 24 hours when
   typed; a stopped timer can be longer, and says so.
7. An archived project takes no new time, but what it has can still be billed.

## Expenses: rules

1. An expense has a date, an amount more than zero and a category. Supplier, client, project and the rest are
   optional. **Billable** needs a client; a project gives its own.
2. **Mileage** is an expense with miles and a rate instead of a typed amount: miles × rate, rounded once. The rate
   starts from `mileage_rate`, which the person enters and which is empty at first; the app doesn't know the IRS's.
   A changed setting leaves existing expenses alone.
3. Meals are recorded in full. What part is deductible is for the report and the accountant.
4. Categories can be added, renamed and archived. Each has a Schedule C line or none.

New files start with the 2025 form's Part II categories: Advertising 8, Car and truck 9, Commissions and fees 10,
Contract labor 11, Depreciation 13, Employee benefits 14, Insurance (not health) 15, Mortgage interest 16a, Other
interest 16b, Legal and professional services 17, Office expense 18, Pension and profit-sharing 19, Vehicle and
equipment rental 20a, Property rental 20b, Repairs and maintenance 21, Supplies 22, Taxes and licenses 23, Travel
24a, Meals 24b, Utilities 25, Wages 26, Other expenses 27b.

## Receipts: rules

1. Receipts are files in a `receipts` folder beside the database, never in it. `receipt_path` is relative:
   `receipts/2026-12-22 staples 3f2a.pdf`.
2. A browser can't see the folder a file is in, so the first receipt asks for it, with the picker opened there.
   Whether the chosen folder really holds this database is checked with `resolve`, and another is refused. It's
   remembered with the file, and asked for again where that's lost.
3. JPEG, PNG, WebP, HEIC and PDF, up to 20 MB, by extension and first bytes. Nothing else is written or shown.
4. The file is written before the expense that names it. **The app never deletes or overwrites a receipt**, so taking
   one off an expense leaves the file, and it says so.
5. A missing file, a missing folder or a refused permission is shown where the receipt would be, with what to do.
   The expense works without it.

## Data

`SCHEMA_VERSION` becomes 5. Work's `document_line_id` keeps its meaning. A mileage expense has both `miles` and
`mileage_rate`, or neither. Settings: `mileage_rate` ("").

```ts
// repos/projects.ts
type ProjectInput = { id?, party_id, name, hourly_rate, currency, notes }
saveProject(db, input, actor?): string
archiveProject(db, id, archived, actor?)
projectsQuery({ partyId?, includeArchived? })  // client name, currency, minutes: unbilled, billed, not billable; unbilled amount
projectQuery(id)
// repos/time.ts
type TimeInput = { id?, project_id, entry_date, minutes, description, hourly_rate, is_billable }
parseDuration(text): number | null; formatDuration(minutes): string     // pure
saveTime(db, input, actor?): string
deleteTime(db, id, actor?): DeletedTime; restoreTime(db, deleted, actor?)
startTimer(db, { project_id, description?, is_billable? }, now: Date, actor?): string   // stops any other first
stopTimer(db, now: Date, actor?): { id, minutes } | null
discardTimer(db, actor?)
runningTimerQuery                                                      // the entry with its project and client, or null
timeQuery({ projectId?, partyId?, from?, to? })                        // rate used, amount, invoice it's on and its state
// repos/expenses.ts
type ExpenseInput = { id?, expense_date, amount, currency, miles, mileage_rate, category_id, supplier_id, client_id, project_id,
  description, payment_method, receipt_path, is_billable }
mileageAmount(miles, rate, currency): number                           // pure
saveExpense(db, input, actor?): string
deleteExpense(db, id, actor?): DeletedExpense; restoreExpense(db, deleted, actor?)
expensesQuery({ from?, to?, partyId?, projectId? }); expenseQuery(id)
saveCategory(db, { id?, name, schedule_c_line }, actor?); archiveCategory(db, id, archived, actor?); categoriesQuery({ includeArchived? })
// repos/billing.ts
type WorkIds = { time: string[]; expenses: string[] }
type BillInput = { party_id, currency, work: WorkIds, time_lines: "project" | "entry", add_to?: string }
unbilledQuery({ party_id })     // by currency: time and expenses, each with its amount; drafts it could be added to
unbilledTotalsQuery             // clients with unbilled work and the amount by currency
billLines(db, input): DraftLine[]                                      // with `billed`; not saved
billWork(db, input, today, actor?): string                             // the draft's id
```

- `DraftLine` gains `billed?: WorkIds`. `draftOf` fills it; `saveDraft` links it and refuses what isn't free;
  `newLines` drops it, but `restoreDraft` keeps it. Saving a line without `billed` never unlinks: only removing the
  line does.
- `restoreTime` and `restoreExpense` bring back the same values under a new ID, always unbilled.
- Unbilled lists leave out work of modules that are off, what isn't billable, and the running timer.

```ts
// src/db/receipts.ts, and `store.receipts`
type Receipts = {
  supported: boolean
  status(): Promise<"ready" | "choose" | "permission">
  connect(): Promise<"ready" | "cancelled" | "wrong_folder" | "denied">   // on a click: picker or permission
  save(file: File, hint: { date: string; name: string }): Promise<string>  // the path; never overwrites
  open(path: string): Promise<Blob>                                       // typed by its checked contents
}
class ReceiptError extends Error { reason: "type" | "size" | "missing" | "folder" | "permission" | "failed" }
```

## Layout

| Folder | Routes under `/next` |
| --- | --- |
| `src/modules/expenses` | `expenses`, `expenses/new?client=&project=`, `expenses/:id`; categories and mileage rate in its settings |
| `src/modules/time` | `time`, `time/projects`, `time/projects/new?client=`, `time/projects/:id`, `…/edit`; the timer |
| `src/core/billing` | `bill?client=`, while either module is on |

## Screens

- **Timer**, in the sidebar while Time is on: start with a project and a note, the time running, stop, discard. On a
  phone, a running timer also shows in the top bar. Ticking doesn't redraw the app or read aloud.
- **Time:** entries by day with day and week totals, quick add, edit in place or a dialog, delete with Undo.
- **Projects:** list and page, with hours and amounts unbilled and billed, and its entries.
- **Expenses:** list with filters by month, category and billable; the form with a receipt dropped, pasted, picked or
  taken with a phone's camera; mileage as a choice in the same form.
- **Bill work:** choose a client, see everything unbilled ticked, untick some, choose one line per project or per entry,
  see the total before tax, and create a draft or add to one.
- **Invoice:** a line that bills work says so ("2:30 from 3 time entries"), and removing it says the work is unbilled
  again. Issuing and voiding work as before; voiding says what comes free.
- Client pages show unbilled work and link to billing it. Home says how much is unbilled.

## Done when

Random work billed, taken off, undone, deleted, restored, issued and voided, by the app's own operations and by raw SQL,
is never on two invoices that aren't void, and never on an invoice without its line. The amounts on the billing screen
equal the lines of the invoice it makes.
