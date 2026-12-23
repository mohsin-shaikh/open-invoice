import type { Database } from "sql.js"
import { rows } from "../query.ts"
import type { Query } from "../store.ts"
import { CREDIT_SOURCES } from "./payments.ts"

export type AgingKey = "current" | "days_1_30" | "days_31_60" | "days_61_90" | "over_90" | "undated"

export type Figure = { count: number; total: number }

export type HomeCurrency = {
  currency: string
  owed: Figure
  overdue: Figure
  drafts: Figure
  /** Payments dated this month, less refunds and whatever was reversed. */
  received: number
  /** Payments and credit notes with something left, and how much. */
  credit: Figure
  aging: (Figure & { key: AgingKey })[]
  /** The last 12 months, oldest first, as "YYYY-MM": net sales less credits, which can be below zero. */
  months: (Figure & { month: string })[]
  top_clients: (Figure & { party_id: string; name: string })[]
  /** The last issue date behind `top_clients`, which count everything sold, even if dated ahead. */
  latest: string
}

const AGING: AgingKey[] = ["current", "days_1_30", "days_31_60", "days_61_90", "over_90", "undated"]
const LATE: AgingKey[] = ["days_1_30", "days_31_60", "days_61_90", "over_90"]
const TOP = 5

// What was sold, as Sales by client has it: net of tax, less credits. A receipt counts as an
// invoice does, but is never owed. `sales` counts no credit notes.
const sold = "type IN ('invoice', 'sales_receipt', 'credit_note') AND status = 'issued'"
const sales = "sum(type <> 'credit_note')"
const net = "sum(CASE type WHEN 'credit_note' THEN tax_total - total ELSE total - tax_total END)"

function lastMonths(today: string) {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7)) - 1
  return Array.from({ length: 12 }, (_, i) =>
    new Date(Date.UTC(year, month - 11 + i, 1)).toISOString().slice(0, 7)
  )
}

/** The overdue bucket of a document's `due_date`, with today as ?1. */
export const agingKey = `CASE WHEN d.due_date IS NULL THEN 'undated'
  WHEN d.due_date >= ?1 THEN 'current'
  WHEN julianday(?1) - julianday(d.due_date) <= 30 THEN 'days_1_30'
  WHEN julianday(?1) - julianday(d.due_date) <= 60 THEN 'days_31_60'
  WHEN julianday(?1) - julianday(d.due_date) <= 90 THEN 'days_61_90'
  ELSE 'over_90' END`

export const agingFigures = (rows: (Figure & { key: AgingKey })[]) =>
  AGING.map((key) => ({ key, ...add(rows.filter((found) => found.key === key)) }))

const add = (figures: Figure[]) => ({
  count: figures.reduce((sum, { count }) => sum + count, 0),
  total: figures.reduce((sum, { total }) => sum + total, 0),
})

/** What the home page shows, one entry per currency, the most used first. */
export function getHome(db: Database, today: string): HomeCurrency[] {
  const months = lastMonths(today)
  const thisMonth = today.slice(0, 7)

  const used = rows<{ currency: string }>(
    db,
    `SELECT currency FROM documents
     WHERE (type IN ('invoice', 'sales_receipt') AND status <> 'void')
       OR (type = 'credit_note' AND status = 'issued')
     GROUP BY currency ORDER BY ${sales} DESC, currency`
  )
  const credit = rows<Figure & { currency: string }>(
    db,
    `SELECT currency, count(*) AS count, sum(remaining) AS total FROM (${CREDIT_SOURCES})
     GROUP BY currency ORDER BY currency`
  )
  // Money received ahead of any invoice can be in a currency no invoice uses.
  const currencies = new Set([...used, ...credit].map(({ currency }) => currency))
  const byCurrency = new Map<string, HomeCurrency>(
    [...currencies].map((currency) => [
      currency,
      {
        currency,
        owed: { count: 0, total: 0 },
        overdue: { count: 0, total: 0 },
        drafts: { count: 0, total: 0 },
        received: 0,
        credit: { count: 0, total: 0 },
        aging: AGING.map((key) => ({ key, count: 0, total: 0 })),
        months: months.map((month) => ({ month, count: 0, total: 0 })),
        top_clients: [],
        latest: "",
      },
    ])
  )

  for (const { currency, count, total } of credit) {
    byCurrency.get(currency)!.credit = { count, total }
  }

  for (const { currency, count, total } of rows<Figure & { currency: string }>(
    db,
    `SELECT currency, count(*) AS count, sum(total) AS total FROM documents
     WHERE type = 'invoice' AND status = 'draft' GROUP BY currency`
  )) {
    byCurrency.get(currency)!.drafts = { count, total }
  }

  for (const { currency, key, count, total } of rows<Figure & { currency: string; key: AgingKey }>(
    db,
    `SELECT d.currency, ${agingKey} AS key,
       count(*) AS count, sum(b.balance) AS total
     FROM documents d JOIN document_balances b ON b.document_id = d.id
     WHERE d.type = 'invoice' AND d.status = 'issued' AND b.balance > 0
     GROUP BY d.currency, key`,
    [today]
  )) {
    Object.assign(byCurrency.get(currency)!.aging[AGING.indexOf(key)], { count, total })
  }

  for (const { currency, month, count, total } of rows<
    Figure & { currency: string; month: string }
  >(
    db,
    `SELECT currency, substr(issue_date, 1, 7) AS month, ${sales} AS count, ${net} AS total
     FROM documents WHERE ${sold} AND substr(issue_date, 1, 7) BETWEEN ? AND ?
     GROUP BY currency, month`,
    [months[0], thisMonth]
  )) {
    Object.assign(byCurrency.get(currency)!.months[months.indexOf(month)], { count, total })
  }

  for (const { currency, total } of rows<{ currency: string; total: number }>(
    db,
    `SELECT currency, sum(CASE kind WHEN 'payment' THEN amount ELSE -amount END) AS total
     FROM payments p
     WHERE kind IN ('payment', 'refund') AND substr(paid_on, 1, 7) = ?
       AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id)
     GROUP BY currency`,
    [thisMonth]
  )) {
    const found = byCurrency.get(currency)
    if (found) found.received = total
  }

  for (const { currency, ...client } of rows<HomeCurrency["top_clients"][number] & { currency: string }>(
    db,
    `SELECT t.currency, t.party_id, p.name, t.count, t.total
     FROM (
       SELECT currency, party_id, ${sales} AS count, ${net} AS total,
         row_number() OVER (PARTITION BY currency ORDER BY ${net} DESC, party_id) AS place
       FROM documents WHERE ${sold} AND party_id IS NOT NULL GROUP BY currency, party_id
       HAVING ${net} > 0
     ) t JOIN parties p ON p.id = t.party_id
     WHERE t.place <= ${TOP} ORDER BY t.currency, t.place`
  )) {
    byCurrency.get(currency)!.top_clients.push(client)
  }

  for (const { currency, latest } of rows<{ currency: string; latest: string }>(
    db,
    `SELECT currency, max(issue_date) AS latest FROM documents WHERE ${sold} GROUP BY currency`
  )) {
    byCurrency.get(currency)!.latest = latest
  }

  for (const entry of byCurrency.values()) {
    entry.owed = add(entry.aging)
    entry.overdue = add(entry.aging.filter(({ key }) => LATE.includes(key)))
  }
  return [...byCurrency.values()]
}

export const homeQuery = (today: string): Query<HomeCurrency[]> => ({
  key: `home:${today}`,
  areas: ["documents", "payments", "parties"],
  read: (db) => getHome(db, today),
})
