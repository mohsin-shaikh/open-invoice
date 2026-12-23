import type { Database } from "sql.js"
import { rows } from "../query.ts"
import type { Query } from "../store.ts"
import { agingFigures, agingKey, type AgingKey, type Figure } from "./home.ts"
import {
  listClientCredit,
  listOpenInvoices,
  receiptMoney,
  receiptNote,
  type ClientCredit,
  type OpenInvoice,
} from "./payments.ts"

export type StatementFilter = {
  party_id: string
  currency: string
  /** Null: since the start. */
  from: string | null
  to: string
  today: string
}

export type StatementLine = {
  date: string
  type: "invoice" | "refund" | "credit_note" | "payment"
  id: string
  number: string | null
  /** A payment's or refund's. */
  reference: string | null
  charge: number
  credit: number
  balance: number
}

export type Statement = {
  opening: number
  lines: StatementLine[]
  closing: number
  /** What stands now, only for a statement that runs to today or later. */
  outstanding: {
    invoices: (OpenInvoice & { aging: AgingKey })[]
    aging: (Figure & { key: AgingKey })[]
    credit: ClientCredit[]
  } | null
}

// Applying credit moves nothing here: it doesn't change what the client owes. Sales receipts are
// left out with all that follows from them, as they were never owed.
const ENTRIES = `
  SELECT issue_date AS date, type, id, number, NULL AS reference,
    CASE type WHEN 'invoice' THEN total ELSE 0 END AS charge,
    CASE type WHEN 'invoice' THEN 0 ELSE total END AS credit, created_at
  FROM documents d
  WHERE type IN ('invoice', 'credit_note') AND status = 'issued' AND party_id = ?1 AND currency = ?2
    AND NOT ${receiptNote("d")}
  UNION ALL
  SELECT paid_on, kind, id, NULL, reference,
    CASE kind WHEN 'refund' THEN amount ELSE 0 END,
    CASE kind WHEN 'refund' THEN 0 ELSE amount END, created_at
  FROM payments p
  WHERE kind IN ('payment', 'refund') AND party_id = ?1 AND currency = ?2
    AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id)
    AND NOT ${receiptMoney("p")}`

function outstanding(db: Database, { party_id, currency, today }: StatementFilter) {
  const keys = new Map(
    rows<{ id: string; key: AgingKey }>(
      db,
      `SELECT d.id, ${agingKey} AS key FROM documents d WHERE d.party_id = ?2`,
      [today, party_id]
    ).map(({ id, key }) => [id, key])
  )
  const invoices = listOpenInvoices(db, party_id)
    .filter((invoice) => invoice.currency === currency)
    .map((invoice) => ({ ...invoice, aging: keys.get(invoice.id)! }))
  return {
    invoices,
    aging: agingFigures(invoices.map(({ aging, balance }) => ({ key: aging, count: 1, total: balance }))),
    credit: listClientCredit(db, party_id).filter((credit) => credit.currency === currency),
  }
}

export function getStatement(db: Database, filter: StatementFilter): Statement {
  const { party_id, currency, from, to, today } = filter
  const entries = rows<Omit<StatementLine, "balance"> & { created_at: string }>(
    db,
    `SELECT * FROM (${ENTRIES}) WHERE date <= ?3 ORDER BY date, type <> 'invoice', created_at, id`,
    [party_id, currency, to]
  )
  let balance = 0
  let opening = 0
  const lines: StatementLine[] = []
  for (const { created_at: _, ...entry } of entries) {
    balance += entry.charge - entry.credit
    if (from && entry.date < from) opening = balance
    else lines.push({ ...entry, balance })
  }
  return {
    opening,
    lines,
    closing: balance,
    outstanding: to >= today ? outstanding(db, filter) : null,
  }
}

export const statementQuery = (filter: StatementFilter): Query<Statement> => ({
  key: `statement:${JSON.stringify([filter.party_id, filter.currency, filter.from, filter.to, filter.today])}`,
  areas: ["documents", "payments"],
  read: (db) => getStatement(db, filter),
})
