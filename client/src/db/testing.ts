import initSqlJs, { type Database, type SqlJsStatic } from "sql.js"
import v7 from "./fixtures/v7.sql?raw"
import { createDatabase } from "./open.ts"
import { insert, row, update, type Values } from "./query.ts"

let loading: Promise<SqlJsStatic> | undefined
export const loadSql = () => (loading ??= initSqlJs())

/** The bytes of a version 7 books file. */
export async function v7File() {
  const db = new (await loadSql()).Database()
  db.exec(v7)
  const bytes = db.export()
  db.close()
  return bytes
}

export async function newDatabase() {
  const db = createDatabase(await loadSql())
  insert(db, "organizations", { id: "org", name: "Acme" })
  return db
}

export const add = (db: Database, table: string, values: Values = {}) =>
  insert(db, table, table === "organizations" ? values : { organization_id: "org", ...values })

export const draft = (db: Database, type = "invoice", values: Values = {}) =>
  add(db, "documents", { type, total: 1000, ...values })

let numbers = 0
export const issue = (db: Database, id: string, values: Values = {}) =>
  update(db, "documents", id, {
    status: "issued",
    number: `N-${++numbers}`,
    issued_at: new Date().toISOString(),
    ...values,
  })

export const issued = (db: Database, type = "invoice", values: Values = {}) => {
  const id = draft(db, type, values)
  issue(db, id)
  return id
}

export const pay = (db: Database, documentId: string, amount: number, kind = "payment") => {
  const payment = add(db, "payments", {
    kind,
    amount: Math.abs(amount),
    currency: "USD",
    paid_on: "2026-01-01",
    reverses_payment_id:
      kind === "reversal" ? String(row(db, "SELECT id FROM payments LIMIT 1")!.id) : null,
  })
  add(db, "payment_allocations", { payment_id: payment, document_id: documentId, amount })
  return payment
}

export const state = (db: Database, id: string) =>
  row(db, "SELECT state FROM document_states WHERE document_id = ?", [id])?.state

export const balance = (db: Database, id: string) =>
  row(db, "SELECT total, paid, credited, balance FROM document_balances WHERE document_id = ?", [id])
