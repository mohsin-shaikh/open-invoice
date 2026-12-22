import type { Database } from "sql.js"
import { insert, row, rows, transaction } from "../query.ts"
import type { Query } from "../store.ts"
import { check, find, isDate, organizationId, type ProblemInput } from "./common.ts"
import { addEvent } from "./documents.ts"

export type PaymentKind = "payment" | "refund" | "reversal"

export type PaymentInput = {
  document_id: string
  /** In the currency's smallest unit. */
  amount: number
  paid_on: string
  method: string | null
  reference?: string | null
  notes?: string | null
  /** If given, it has to be the document's. */
  currency?: string
}

export type DocumentPayment = {
  id: string
  kind: PaymentKind
  amount: number
  currency: string
  method: string | null
  reference: string | null
  notes: string | null
  paid_on: string
  reverses_payment_id: string | null
  created_at: string
  reversed: boolean
}

/** Records money received against one issued invoice, up to its balance. */
export function recordPayment(db: Database, input: PaymentInput, actor = "local") {
  return transaction(db, () => {
    const document = find(db, "documents", input.document_id)
    if (!document) throw new Error(`No document ${input.document_id}`)
    const { balance } = row(db, "SELECT balance FROM document_balances WHERE document_id = ?", [
      input.document_id,
    ])!
    const problems: ProblemInput[] = []
    const refuse = (field: string, message: string) => problems.push({ field, message })
    if (document.type !== "invoice") refuse("document_id", "isn't an invoice")
    else if (document.status !== "issued") refuse("document_id", `is ${document.status}`)
    else if (!Number.isSafeInteger(input.amount) || input.amount <= 0) {
      refuse("amount", "must be more than zero")
    } else if (input.amount > Number(balance)) refuse("amount", "is more than the balance")
    if (input.currency !== undefined && input.currency !== document.currency) {
      refuse("currency", `must be ${document.currency}`)
    }
    if (!isDate(input.paid_on)) refuse("paid_on", "must be a date")
    check(problems)

    const organization_id = organizationId(db)
    const id = insert(
      db,
      "payments",
      {
        organization_id,
        kind: "payment",
        party_id: document.party_id,
        amount: input.amount,
        currency: document.currency,
        method: input.method || null,
        reference: input.reference?.trim() || null,
        notes: input.notes || null,
        paid_on: input.paid_on,
      },
      actor
    )
    const allocation = { organization_id, payment_id: id, document_id: document.id }
    insert(db, "payment_allocations", { ...allocation, amount: input.amount }, actor)
    const data = { payment_id: id, amount: input.amount, currency: document.currency }
    addEvent(db, document, "payment_recorded", data, actor)
    return id
  })
}

/** Takes a payment back with a reversal dated like it, and returns the reversal's id. */
export function reversePayment(db: Database, id: string, actor = "local") {
  return transaction(db, () => {
    const payment = find(db, "payments", id)
    if (!payment) throw new Error(`No payment ${id}`)
    if (payment.kind === "reversal") {
      check([{ field: "id", message: "is a reversal, which can't be reversed" }])
    }
    if (row(db, "SELECT 1 FROM payments WHERE reverses_payment_id = ?", [id])) {
      check([{ field: "id", message: "is already reversed" }])
    }
    const organization_id = organizationId(db)
    const reversal = insert(
      db,
      "payments",
      {
        organization_id,
        kind: "reversal",
        party_id: payment.party_id,
        amount: payment.amount,
        currency: payment.currency,
        method: payment.method,
        reference: payment.reference,
        paid_on: payment.paid_on,
        reverses_payment_id: id,
      },
      actor
    )
    const allocations = rows(
      db,
      "SELECT document_id, amount FROM payment_allocations WHERE payment_id = ?",
      [id]
    )
    for (const { document_id, amount } of allocations) {
      const fields = { organization_id, payment_id: reversal, document_id }
      insert(db, "payment_allocations", { ...fields, amount: -Number(amount) }, actor)
      const data = { payment_id: id, amount: payment.amount, currency: payment.currency }
      addEvent(db, find(db, "documents", String(document_id))!, "payment_reversed", data, actor)
    }
    return reversal
  })
}

export const listDocumentPayments = (db: Database, documentId: string): DocumentPayment[] =>
  rows<DocumentPayment>(
    db,
    `SELECT p.id, p.kind, p.amount, p.currency, p.method, p.reference, p.notes, p.paid_on,
       p.reverses_payment_id, p.created_at,
       EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id) AS reversed
     FROM payments p
     WHERE p.id IN (SELECT payment_id FROM payment_allocations WHERE document_id = ?)
     ORDER BY p.paid_on, p.created_at, p.kind = 'reversal', p.id`,
    [documentId]
  ).map((payment) => ({ ...payment, reversed: Boolean(payment.reversed) }))

export const documentPaymentsQuery = (document_id: string): Query<DocumentPayment[]> => ({
  key: `payments:${document_id}`,
  areas: ["payments"],
  read: (db) => listDocumentPayments(db, document_id),
})
