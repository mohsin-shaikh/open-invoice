import { lineAmount, minorDigits, minorToDecimal } from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { rows, transaction } from "../query.ts"
import type { Query } from "../store.ts"
import { check, find, groupBy, isDate, type ProblemInput } from "./common.ts"
import {
  draftOf,
  getDocument,
  newInvoice,
  saveDraft,
  type DraftLine,
  type WorkIds,
} from "./documents.ts"
import { getSetting } from "./settings.ts"
import { suggestTaxGroup } from "./taxes.ts"
import { findWork, groupTime, hours, running, TIME_SELECT, timeAmount, workKinds, type TimeRow } from "./work.ts"

export type { WorkIds }

export type BillInput = {
  party_id: string
  currency: string
  work: WorkIds
  time_lines: "project" | "entry"
  /** A draft invoice of this client and currency to add the lines to. */
  add_to?: string
}

export type UnbilledTime = {
  id: string
  project_id: string
  project_name: string
  entry_date: string
  minutes: number
  description: string | null
  rate: string | null
  /** As a line of its own would come to. Null without a rate. */
  amount: number | null
}

export type UnbilledExpense = {
  id: string
  project_id: string | null
  project_name: string | null
  expense_date: string
  description: string | null
  category_name: string | null
  amount: number
  miles: string | null
  mileage_rate: string | null
}

export type Unbilled = {
  currency: string
  /** Before tax, all of it, with one line per project: what `billLines` would come to. */
  amount: number
  time: UnbilledTime[]
  expenses: UnbilledExpense[]
  /** Draft invoices it could be added to. */
  drafts: { id: string; issue_date: string | null; total: number }[]
}

export type UnbilledTotal = {
  party_id: string
  party_name: string
  totals: { currency: string; amount: number }[]
}

type ExpenseRow = UnbilledExpense & { client_id: string; client_name: string; currency: string }

/** Billable, unbilled, stopped, and of a module that's on. */
function unbilledWork(db: Database, partyId?: string) {
  const on = getSetting(db, "modules")
  const params: SqlValue[] = partyId ? [partyId] : []
  const time = on.includes("time")
    ? rows<TimeRow>(
        db,
        `${TIME_SELECT} WHERE t.is_billable = 1 AND t.document_line_id IS NULL AND NOT (${running("t")})
         ${partyId ? "AND pr.party_id = ?" : ""} ORDER BY t.entry_date, t.created_at, t.id`,
        params
      )
    : []
  const expenses = on.includes("expenses")
    ? rows<ExpenseRow>(
        db,
        `SELECT e.id, e.project_id, pr.name AS project_name, e.expense_date, e.description,
           cat.name AS category_name, e.amount, e.miles, e.mileage_rate, e.currency, e.client_id,
           c.name AS client_name
         FROM expenses e
         JOIN parties c ON c.id = e.client_id
         LEFT JOIN projects pr ON pr.id = e.project_id
         LEFT JOIN expense_categories cat ON cat.id = e.category_id
         WHERE e.is_billable = 1 AND e.document_line_id IS NULL
         ${partyId ? "AND e.client_id = ?" : ""} ORDER BY e.expense_date, e.created_at, e.id`,
        params
      )
    : []
  return { time, expenses }
}

const total = (values: { amount: number }[]) => values.reduce((sum, { amount }) => sum + amount, 0)

function amounts(time: TimeRow[], expenses: ExpenseRow[]) {
  const byCurrency = new Map<string, number>()
  const add = (currency: string, amount: number) =>
    byCurrency.set(currency, (byCurrency.get(currency) ?? 0) + amount)
  for (const [currency, entries] of groupBy(time, (e) => e.currency)) add(currency, total(groupTime(entries)))
  for (const expense of expenses) add(expense.currency, expense.amount)
  return [...byCurrency]
    .map(([currency, amount]) => ({ currency, amount }))
    .sort((a, b) => a.currency.localeCompare(b.currency))
}

function getUnbilled(db: Database, partyId: string): Unbilled[] {
  const { time, expenses } = unbilledWork(db, partyId)
  return amounts(time, expenses).map(({ currency, amount }) => ({
    currency,
    amount,
    time: time
      .filter((e) => e.currency === currency)
      .map(({ id, project_id, project_name, entry_date, minutes, description, rate }) => ({
        id,
        project_id,
        project_name,
        entry_date,
        minutes,
        description,
        rate,
        amount: timeAmount(minutes, rate, currency),
      })),
    expenses: expenses
      .filter((e) => e.currency === currency)
      .map(({ currency: _currency, client_id: _client, client_name: _name, ...expense }) => expense),
    drafts: rows<Unbilled["drafts"][number]>(
      db,
      `SELECT id, issue_date, total FROM documents
       WHERE party_id = ? AND currency = ? AND type = 'invoice' AND status = 'draft'
       ORDER BY created_at DESC, id`,
      [partyId, currency]
    ),
  }))
}

function getUnbilledTotals(db: Database): UnbilledTotal[] {
  const { time, expenses } = unbilledWork(db)
  const clients = new Map<string, string>([
    ...time.map((e) => [e.party_id, e.party_name] as const),
    ...expenses.map((e) => [e.client_id, e.client_name] as const),
  ])
  const times = groupBy(time, (e) => e.party_id)
  const spent = groupBy(expenses, (e) => e.client_id)
  return [...clients]
    .map(([party_id, party_name]) => ({
      party_id,
      party_name,
      totals: amounts(times.get(party_id) ?? [], spent.get(party_id) ?? []),
    }))
    .sort((a, b) => a.party_name.localeCompare(b.party_name))
}

/** What the lines come to before tax. A line without a price counts as nothing. */
export const linesTotal = (lines: DraftLine[], currency: string) =>
  lines.reduce(
    (sum, line) => sum + (line.unit_price ? lineAmount(line.quantity || "0", line.unit_price, currency) : 0),
    0
  )

const day = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
})
const dateText = (date: string) => day.format(new Date(`${date}T00:00:00Z`))

/** Each date, or the first and last when there are more than a few. In date order. */
const datesText = (dates: string[]) =>
  dates.length > 3
    ? `${dateText(dates[0])} – ${dateText(dates.at(-1)!)}`
    : dates.map(dateText).join("; ")

function billProblems(db: Database, input: BillInput) {
  const problems: ProblemInput[] = []
  const problem = (field: string, message: string) => problems.push({ field, message })
  const { party_id, currency, work, add_to } = input
  if (!(party_id && find(db, "parties", party_id)?.is_client)) problem("party_id", "isn't a client")
  try {
    minorDigits(currency)
  } catch {
    problem("currency", "must be a three-letter code such as USD")
  }
  if (input.time_lines !== "project" && input.time_lines !== "entry") {
    problem("time_lines", "must be project or entry")
  }
  if (!work.time.length && !work.expenses.length) problem("work", "is empty")
  for (const [kind] of workKinds) {
    work[kind].forEach((id, i) => {
      const found = findWork(db, kind, id)
      const wrong = !found
        ? "doesn't exist"
        : work[kind].indexOf(id) !== i
          ? "is listed twice"
          : found.document_line_id
            ? "is already on an invoice"
            : !found.is_billable
              ? "isn't billable"
              : found.running
                ? "is a timer that's still running"
                : found.client_id !== party_id
                  ? "is for another client"
                  : found.currency !== currency
                    ? `is in ${found.currency}`
                    : null
      if (wrong) problem(`work.${kind}[${i}]`, wrong)
    })
  }
  if (add_to !== undefined) {
    const draft = find(db, "documents", add_to)
    if (draft?.type !== "invoice" || draft.status !== "draft") {
      problem("add_to", "isn't a draft invoice")
    } else if (draft.party_id !== party_id || draft.currency !== currency) {
      problem("add_to", "is for another client or currency")
    }
  }
  return problems
}

/** The lines that billing this work would add, time first, each in date order. Not saved. */
export function billLines(db: Database, input: BillInput): DraftLine[] {
  check(billProblems(db, input))
  const { party_id, currency, work, time_lines } = input
  const chosen = `IN (SELECT value FROM json_each(?))`
  const tax_group_id = suggestTaxGroup(db, party_id)?.id ?? null
  const time = rows<TimeRow>(
    db,
    `${TIME_SELECT} WHERE t.id ${chosen} ORDER BY t.entry_date, t.created_at, t.id`,
    [JSON.stringify(work.time)]
  )
  const groups = time_lines === "project" ? groupTime(time) : time.map((entry) => groupTime([entry])[0])
  const timeLines = groups.map(({ project_name, rate, minutes, entries }): DraftLine => {
    const dates = datesText([...new Set(entries.map((e) => e.entry_date))])
    const quantity = hours(minutes)
    const own = time_lines === "entry" && entries[0].description
    return {
      id: crypto.randomUUID(),
      kind: "item",
      name: project_name,
      description: own ? `${own} (${dates})` : dates,
      quantity,
      unit_label: quantity === "1" ? "hour" : "hours",
      unit_price: rate,
      tax_group_id,
      billed: { time: entries.map((e) => e.id), expenses: [] },
    }
  })
  const expenses = rows<ExpenseRow>(
    db,
    `SELECT e.id, e.description, cat.name AS category_name, e.amount, e.miles, e.mileage_rate
     FROM expenses e LEFT JOIN expense_categories cat ON cat.id = e.category_id
     WHERE e.id ${chosen} ORDER BY e.expense_date, e.created_at, e.id`,
    [JSON.stringify(work.expenses)]
  )
  const expenseLines = expenses.map((expense): DraftLine => {
    const mileage = expense.miles !== null
    return {
      id: crypto.randomUUID(),
      kind: "item",
      name: expense.description || (expense.category_name ?? ""),
      description: null,
      quantity: mileage ? expense.miles : "1",
      unit_label: mileage ? (Number(expense.miles) === 1 ? "mile" : "miles") : null,
      unit_price: mileage ? expense.mileage_rate : minorToDecimal(expense.amount, currency),
      tax_group_id: null,
      billed: { time: [], expenses: [expense.id] },
    }
  })
  return [...timeLines, ...expenseLines]
}

/** Puts the work on a new draft, or on the one named. Returns the draft's id. */
export function billWork(db: Database, input: BillInput, today: string, actor = "local") {
  return transaction(db, () => {
    if (!isDate(today)) check([{ field: "today", message: "must be a date" }])
    const lines = billLines(db, input)
    if (input.add_to !== undefined) {
      const draft = draftOf(getDocument(db, input.add_to)!)
      return saveDraft(db, { ...draft, lines: [...draft.lines, ...lines] }, actor)
    }
    const blank = newInvoice(db, { party_id: input.party_id, today })
    return saveDraft(db, { ...blank, currency: input.currency, lines }, actor)
  })
}

export const unbilledQuery = ({ party_id }: { party_id: string }): Query<Unbilled[]> => ({
  key: `unbilled:${party_id}`,
  areas: ["work", "expenses", "documents", "parties", "settings"],
  read: (db) => getUnbilled(db, party_id),
})

export const unbilledTotalsQuery: Query<UnbilledTotal[]> = {
  key: "unbilledTotals",
  areas: ["work", "expenses", "documents", "parties", "settings"],
  read: getUnbilledTotals,
}

/** How much the work on some lines comes to, to say what a line bills or a void would free. */
export const billedWorkQuery = (work: WorkIds): Query<{ time: number; minutes: number; expenses: number }> => ({
  key: `billedWork:${JSON.stringify(work)}`,
  areas: ["work", "expenses"],
  read: (db) => {
    const [time] = rows<{ count: number; minutes: number }>(
      db,
      `SELECT count(*) AS count, coalesce(sum(minutes), 0) AS minutes FROM time_entries
       WHERE id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(work.time)]
    )
    const [spent] = rows<{ count: number }>(
      db,
      "SELECT count(*) AS count FROM expenses WHERE id IN (SELECT value FROM json_each(?))",
      [JSON.stringify(work.expenses)]
    )
    return { time: time.count, minutes: time.minutes, expenses: spent.count }
  },
})
