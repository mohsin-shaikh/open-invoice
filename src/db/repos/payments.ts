import { minorDigits } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { insert, row, rows, transaction, type Row, type Values } from "../query.ts"
import type { Area, Query } from "../store.ts"
import { check, find, isDate, organizationId, ValidationError, type ProblemInput } from "./common.ts"
import { addEvent } from "./documents.ts"

export type PaymentKind = "payment" | "refund" | "reversal"

/** Where credit comes from: what is left of a payment, or of an issued credit note. */
export type CreditSource = { kind: "payment" | "credit_note"; id: string }

export type Allocation = { document_id: string; amount: number }

type MoneyMoved = {
  /** In the currency's smallest unit. */
  amount: number
  paid_on: string
  method: string | null
  reference?: string | null
  notes?: string | null
}

export type ReceiveInput = MoneyMoved & { party_id: string; currency: string; allocations: Allocation[] }

export type PaymentInput = MoneyMoved & {
  document_id: string
  /** If given, it has to be the document's. */
  currency?: string
  /** Allows more than the balance, the rest staying as the client's credit. */
  keep_extra?: boolean
}

export type RefundInput = MoneyMoved & { source: CreditSource }

export type Payment = {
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

/** A payment as one document's page lists it. */
export type DocumentPayment = Payment & {
  /** Its part of this document, net. Negative for a reversal of money in, and for a refund. */
  applied: number
}

export type PaymentListItem = Omit<Payment, "reverses_payment_id"> & {
  /** Null on a sales receipt's payment or refund without a customer, as is the name. */
  party_id: string | null
  party_name: string | null
  /** The sales receipt it paid for, and belongs to. */
  receipt_id: string | null
  refunds_payment_id: string | null
  applied: number
  refunded: number
  remaining: number
}

export type PaymentDetails = PaymentListItem & {
  /** A payment's net allocations. Kept when it's reversed, as what it had settled. */
  settled: { document_id: string; number: string; amount: number }[]
  /** A payment's refunds, reversed ones too. */
  refunds: Pick<Payment, "id" | "amount" | "paid_on" | "method" | "reference" | "reversed">[]
  /** What a refund gave back. */
  source: (CreditSource & { number: string | null; date: string }) | null
  reversal: Pick<Payment, "id" | "paid_on" | "created_at"> | null
}

export type DocumentCredit = {
  /** The other document: the credit note on an invoice, the invoice on a credit note. */
  document_id: string
  number: string
  issue_date: string
  currency: string
  amount: number
}

export type OpenInvoice = {
  id: string
  number: string
  issue_date: string
  due_date: string | null
  currency: string
  total: number
  balance: number
}

export type ClientCredit = {
  source: CreditSource
  /** A credit note's; payments have none. */
  number: string | null
  date: string
  currency: string
  amount: number
  remaining: number
}

const isAmount = (amount: number) => Number.isSafeInteger(amount) && amount > 0

const balanceOf = (db: Database, documentId: unknown) =>
  Number(
    row(db, "SELECT balance FROM document_balances WHERE document_id = ?", [String(documentId)])!
      .balance
  )

const isReversed = (db: Database, id: string) =>
  Boolean(row(db, "SELECT 1 FROM payments WHERE reverses_payment_id = ?", [id]))

const RECEIPT_OF = `SELECT a.document_id FROM payment_allocations a JOIN documents d ON d.id = a.document_id
  WHERE d.type = 'sales_receipt' AND a.payment_id =`

/** The SQL for a credit note, as `alias`, that gives back a sales receipt. */
export const receiptNote = (alias: string) =>
  `EXISTS (SELECT 1 FROM documents s WHERE s.id = ${alias}.source_document_id AND s.type = 'sales_receipt')`

const isReceiptPayment = (db: Database, id: string) => Boolean(row(db, `${RECEIPT_OF} ?`, [id]))

/** The SQL for money that came from, or went back for, a sales receipt, as `alias` in payments. */
export const receiptMoney = (alias: string) =>
  `EXISTS (SELECT 1 FROM payment_allocations a JOIN documents d ON d.id = a.document_id
     WHERE a.payment_id = ${alias}.id AND (d.type = 'sales_receipt' OR ${receiptNote("d")}))`

// An event on the client, for what touches no document.
const clientOnly = (party_id: unknown) => ({ id: null, party_id }) as Row

function moneyProblems({ amount, paid_on }: MoneyMoved) {
  const problems: ProblemInput[] = []
  if (!isAmount(amount)) problems.push({ field: "amount", message: "must be more than zero" })
  if (!isDate(paid_on)) problems.push({ field: "paid_on", message: "must be a date" })
  return problems
}

function insertPayment(db: Database, values: Values, actor: string) {
  const fields = {
    ...values,
    organization_id: organizationId(db),
    method: values.method || null,
    reference: String(values.reference ?? "").trim() || null,
    notes: values.notes || null,
  }
  return insert(db, "payments", fields, actor)
}

function allocate(
  db: Database,
  from: { payment_id: string } | { credit_note_id: string },
  document_id: string,
  amount: number,
  actor: string
) {
  const fields = { organization_id: organizationId(db), ...from, document_id, amount }
  insert(db, "payment_allocations", fields, actor)
}

/** Checks that each allocation can settle that much of an issued invoice of this client. */
function checkAllocations(
  db: Database,
  allocations: Allocation[],
  { party_id, currency }: { party_id: unknown; currency: unknown },
  limit: number,
  problems: ProblemInput[] = []
) {
  const documents = allocations.map(({ document_id, amount }, i) => {
    const refuse = (field: string, message: string) =>
      problems.push({ field: `allocations[${i}].${field}`, message })
    const document = find(db, "documents", document_id)
    if (!document) refuse("document_id", "doesn't exist")
    else if (document.type !== "invoice") refuse("document_id", "isn't an invoice")
    else if (document.status !== "issued") refuse("document_id", `is ${document.status}`)
    else if (document.party_id !== party_id) refuse("document_id", "is another client's")
    else if (document.currency !== currency) refuse("document_id", `is in ${document.currency}`)
    else if (allocations.findIndex((other) => other.document_id === document_id) !== i) {
      refuse("document_id", "is listed twice")
    } else if (isAmount(amount) && amount > balanceOf(db, document_id)) {
      refuse("amount", "is more than the balance")
    }
    if (!isAmount(amount)) refuse("amount", "must be more than zero")
    return document!
  })
  if (allocations.reduce((sum, { amount }) => sum + amount, 0) > limit) {
    problems.push({ field: "allocations", message: "add up to more than there is" })
  }
  check(problems)
  return documents
}

/** Writes a checked payment with its allocations and events. */
function addPayment(
  db: Database,
  input: Omit<ReceiveInput, "party_id"> & { party_id: string | null },
  documents: Row[],
  actor: string
) {
  const { allocations, party_id, currency, amount, paid_on, method, reference, notes } = input
  const values = { kind: "payment", party_id, currency, amount, paid_on, method, reference, notes }
  const id = insertPayment(db, values, actor)
  const event = (target: Row, part: number) => {
    const data = { payment_id: id, amount: part, currency }
    addEvent(db, target, "payment_recorded", data, actor)
  }
  allocations.forEach((allocation, i) => {
    allocate(db, { payment_id: id }, allocation.document_id, allocation.amount, actor)
    event(documents[i], allocation.amount)
  })
  if (!allocations.length) event(clientOnly(party_id), amount)
  return id
}

/** Records money received from a client. Whatever isn't allocated is their credit. */
export function receivePayment(db: Database, input: ReceiveInput, actor = "local") {
  return transaction(db, () => {
    const problems = moneyProblems(input)
    if (!find(db, "parties", input.party_id)) {
      problems.push({ field: "party_id", message: "doesn't exist" })
    }
    try {
      minorDigits(input.currency)
    } catch {
      problems.push({ field: "currency", message: "isn't a currency code" })
    }
    const limit = isAmount(input.amount) ? input.amount : Infinity
    const documents = checkAllocations(db, input.allocations, input, limit, problems)
    return addPayment(db, input, documents, actor)
  })
}

/** Records money received against one issued invoice. */
export function recordPayment(db: Database, input: PaymentInput, actor = "local") {
  return transaction(db, () => {
    const document = find(db, "documents", input.document_id)
    if (!document) throw new Error(`No document ${input.document_id}`)
    const balance = balanceOf(db, input.document_id)
    const problems = moneyProblems(input)
    const refuse = (field: string, message: string) => problems.push({ field, message })
    if (document.type !== "invoice") refuse("document_id", "isn't an invoice")
    else if (document.status !== "issued") refuse("document_id", `is ${document.status}`)
    else if (!input.keep_extra && input.amount > balance) {
      refuse("amount", "is more than the balance")
    }
    if (input.currency !== undefined && input.currency !== document.currency) {
      refuse("currency", `must be ${document.currency}`)
    }
    check(problems)

    const part = Math.min(input.amount, balance)
    const payment = {
      ...input,
      party_id: String(document.party_id),
      currency: String(document.currency),
      allocations: part > 0 ? [{ document_id: input.document_id, amount: part }] : [],
    }
    return addPayment(db, payment, [document], actor)
  })
}

/** A sales receipt's payment, for its whole total on the day of the sale. */
export function payReceipt(
  db: Database,
  receipt_id: string,
  { method, reference }: Pick<MoneyMoved, "method" | "reference">,
  actor: string
) {
  const receipt = find(db, "documents", receipt_id)!
  const amount = Number(receipt.total)
  const input = {
    party_id: receipt.party_id as string | null,
    currency: String(receipt.currency),
    amount,
    paid_on: String(receipt.issue_date),
    method,
    reference,
    allocations: [{ document_id: receipt_id, amount }],
  }
  return addPayment(db, input, [receipt], actor)
}

/** The source as stored, refused unless it can still be used. */
function requireSource(db: Database, { kind, id }: CreditSource) {
  const refuse = (message: string): never => {
    throw new ValidationError([{ field: "source", message }])
  }
  if (kind === "payment") {
    const payment = find(db, "payments", id)
    if (payment?.kind !== "payment") return refuse("isn't a payment")
    if (isReversed(db, id)) refuse("is reversed")
    if (isReceiptPayment(db, id)) refuse("is a sales receipt's payment: void the receipt instead")
    const found = row(db, "SELECT remaining FROM payment_balances WHERE payment_id = ?", [id])!
    const { party_id, currency } = payment
    const from = { payment_id: id }
    return { party_id, currency, remaining: Number(found.remaining), from, note: null }
  }
  const note = find(db, "documents", id)
  if (note?.type !== "credit_note") return refuse("isn't a credit note")
  if (note.status !== "issued") refuse(`is ${note.status}`)
  const { party_id, currency } = note
  const from = { credit_note_id: id }
  return { party_id, currency, remaining: balanceOf(db, id), from, note }
}

// Both ends of an application or its removal: each invoice, and the credit note if that's the source.
function creditEvents(
  db: Database,
  type: "credit_applied" | "credit_unapplied",
  source: ReturnType<typeof requireSource>,
  parts: [document: Row, amount: number][],
  actor: string
) {
  const { from, currency, note } = source
  const event = (target: Row, amount: number) =>
    addEvent(db, target, type, { ...from, amount, currency }, actor)
  for (const [document, amount] of parts) event(document, amount)
  if (note) event(note, parts.reduce((sum, [, amount]) => sum + amount, 0))
}

/** Settles invoices with what is left of a payment or credit note. */
export function applyCredit(
  db: Database,
  source: CreditSource,
  allocations: Allocation[],
  actor = "local"
) {
  transaction(db, () => {
    const found = requireSource(db, source)
    if (found.note && row(db, `SELECT 1 FROM documents n WHERE n.id = ? AND ${receiptNote("n")}`, [source.id])) {
      check([{ field: "source", message: "is a sales receipt's credit note, which can only be refunded" }])
    }
    const problems: ProblemInput[] = []
    if (!allocations.length) problems.push({ field: "allocations", message: "is empty" })
    const documents = checkAllocations(db, allocations, found, found.remaining, problems)
    allocations.forEach(({ document_id, amount }) => {
      allocate(db, found.from, document_id, amount, actor)
    })
    const parts = allocations.map(({ amount }, i): [Row, number] => [documents[i], amount])
    creditEvents(db, "credit_applied", found, parts, actor)
  })
}

/** Takes all of a source off one invoice, back to the source. */
export function unapplyCredit(
  db: Database,
  source: CreditSource,
  document_id: string,
  actor = "local"
) {
  transaction(db, () => {
    const found = requireSource(db, source)
    const column = source.kind === "payment" ? "payment_id" : "credit_note_id"
    const { net } = row(
      db,
      `SELECT coalesce(sum(amount), 0) AS net FROM payment_allocations
       WHERE ${column} = ? AND document_id = ?`,
      [source.id, document_id]
    )!
    if (Number(net) <= 0) {
      check([{ field: "document_id", message: "has nothing applied from this source" }])
    }
    allocate(db, found.from, document_id, -Number(net), actor)
    const document = find(db, "documents", document_id)!
    creditEvents(db, "credit_unapplied", found, [[document, Number(net)]], actor)
  })
}

/** Gives credit back to the client, and returns the refund's id. */
export function recordRefund(db: Database, input: RefundInput, actor = "local") {
  return transaction(db, () => {
    const found = requireSource(db, input.source)
    const problems = moneyProblems(input)
    if (isAmount(input.amount) && input.amount > found.remaining) {
      problems.push({ field: "amount", message: "is more than what's left" })
    }
    check(problems)

    const { amount, paid_on, method, reference, notes, source } = input
    const { party_id, currency, note } = found
    const id = insertPayment(
      db,
      {
        kind: "refund",
        party_id,
        currency,
        amount,
        paid_on,
        method,
        reference,
        notes,
        refunds_payment_id: note ? null : source.id,
      },
      actor
    )
    if (note) allocate(db, { payment_id: id }, source.id, -amount, actor)
    const data = { payment_id: id, amount, currency, ...found.from }
    addEvent(db, note ?? clientOnly(party_id), "refund_recorded", data, actor)
    return id
  })
}

/** Takes a payment or refund back with a reversal dated like it, and returns the reversal's id. */
export function reversePayment(db: Database, id: string, actor = "local") {
  return transaction(db, () => {
    const payment = find(db, "payments", id)
    if (!payment) throw new Error(`No payment ${id}`)
    const refuse = (message: string) => check([{ field: "id", message }])
    if (payment.kind === "reversal") refuse("is a reversal, which can't be reversed")
    if (isReversed(db, id)) refuse("is already reversed")
    const refund = row(
      db,
      `SELECT 1 FROM payments f WHERE f.refunds_payment_id = ?
       AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = f.id)`,
      [id]
    )
    if (refund) refuse("has a refund, which must be reversed first")
    if (isReceiptPayment(db, id)) refuse("is a sales receipt's payment: void the receipt instead")
    return reverse(db, payment, actor)
  })
}

/** Takes back a sales receipt's payment, as part of voiding it. */
export function reverseReceiptPayment(db: Database, receipt_id: string, actor: string) {
  const paid = rows(
    db,
    `SELECT DISTINCT p.* FROM payment_allocations a JOIN payments p ON p.id = a.payment_id
     WHERE a.document_id = ? AND p.kind = 'payment'
       AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id)`,
    [receipt_id]
  )
  for (const payment of paid) reverse(db, payment, actor)
}

function reverse(db: Database, payment: Row, actor: string) {
  const id = String(payment.id)
  const { party_id, amount, currency, method, reference, paid_on } = payment
  const reversal = insertPayment(
    db,
    {
      kind: "reversal",
      party_id,
      amount,
      currency,
      method,
      reference,
      paid_on,
      reverses_payment_id: id,
    },
    actor
  )
  // The net: applications may have been taken off or added since it was recorded.
  const nets = rows<Allocation>(
    db,
    `SELECT document_id, sum(amount) AS amount FROM payment_allocations WHERE payment_id = ?
     GROUP BY document_id HAVING sum(amount) <> 0`,
    [id]
  )
  const type = payment.kind === "refund" ? "refund_reversed" : "payment_reversed"
  const event = (target: Row, part: number) =>
    addEvent(db, target, type, { payment_id: id, amount: part, currency }, actor)
  for (const net of nets) {
    allocate(db, { payment_id: reversal }, net.document_id, -net.amount, actor)
    event(find(db, "documents", net.document_id)!, Math.abs(net.amount))
  }
  if (!nets.length) event(clientOnly(party_id), Number(amount))
  return reversal
}

/** Splits an amount over open invoices, the oldest due first. */
export function suggestAllocations(
  invoices: Pick<OpenInvoice, "id" | "number" | "issue_date" | "due_date" | "balance">[],
  amount: number
): Allocation[] {
  const due = (invoice: (typeof invoices)[number]) => invoice.due_date ?? invoice.issue_date
  const sorted = [...invoices].sort(
    (a, b) =>
      due(a).localeCompare(due(b)) ||
      a.issue_date.localeCompare(b.issue_date) ||
      a.number.localeCompare(b.number)
  )
  const allocations: Allocation[] = []
  let left = amount
  for (const { id, balance } of sorted) {
    const part = Math.min(left, balance)
    if (part <= 0) continue
    allocations.push({ document_id: id, amount: part })
    left -= part
  }
  return allocations
}

const reversedColumn = "EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id)"

export function listDocumentPayments(db: Database, documentId: string): DocumentPayment[] {
  return rows<DocumentPayment>(
    db,
    `WITH own AS (
       SELECT payment_id, sum(amount) AS applied FROM payment_allocations
       WHERE document_id = ? AND payment_id IS NOT NULL GROUP BY payment_id
     ), listed AS (
       SELECT p.id FROM own JOIN payments p ON p.id = own.payment_id
       WHERE p.kind <> 'reversal' AND (own.applied <> 0 OR ${reversedColumn})
     )
     SELECT p.id, p.kind, p.amount, p.currency, p.method, p.reference, p.notes, p.paid_on,
       p.reverses_payment_id, p.created_at, ${reversedColumn} AS reversed,
       coalesce(own.applied, 0) AS applied
     FROM payments p LEFT JOIN own ON own.payment_id = p.id
     WHERE p.id IN (SELECT id FROM listed) OR p.reverses_payment_id IN (SELECT id FROM listed)
     ORDER BY p.paid_on, p.created_at, p.kind = 'reversal', p.id`,
    [documentId]
  ).map((payment) => ({ ...payment, reversed: Boolean(payment.reversed) }))
}

function selectPayments(db: Database, where: string, params: string[]) {
  return rows<PaymentListItem>(
    db,
    `SELECT p.id, p.kind, p.party_id, c.name AS party_name, p.amount, p.currency, p.method,
       p.reference, p.notes, p.paid_on, p.created_at, p.refunds_payment_id,
       ${reversedColumn} AS reversed, coalesce(b.applied, 0) AS applied,
       coalesce(b.refunded, 0) AS refunded, coalesce(b.remaining, 0) AS remaining,
       (${RECEIPT_OF} p.id LIMIT 1) AS receipt_id
     FROM payments p
     LEFT JOIN parties c ON c.id = p.party_id
     LEFT JOIN payment_balances b ON b.payment_id = p.id
     WHERE p.kind <> 'reversal' AND ${where}
     ORDER BY p.paid_on DESC, p.created_at DESC, p.id`,
    params
  ).map((payment) => ({ ...payment, reversed: Boolean(payment.reversed) }))
}

export const listPayments = (db: Database, { partyId }: { partyId?: string } = {}) =>
  partyId ? selectPayments(db, "p.party_id = ?", [partyId]) : selectPayments(db, "1", [])

function refundSource(db: Database, refund: PaymentListItem): PaymentDetails["source"] {
  if (refund.kind !== "refund") return null
  const found = refund.refunds_payment_id
    ? row(db, "SELECT 'payment' AS kind, id, NULL AS number, paid_on AS date FROM payments WHERE id = ?", [
        refund.refunds_payment_id,
      ])
    : row(
        db,
        `SELECT 'credit_note' AS kind, d.id, d.number, d.issue_date AS date
         FROM payment_allocations a JOIN documents d ON d.id = a.document_id WHERE a.payment_id = ?`,
        [refund.id]
      )
  return found as unknown as PaymentDetails["source"]
}

export function getPayment(db: Database, id: string): PaymentDetails | null {
  const [payment] = selectPayments(db, "p.id = ?", [id])
  if (!payment) return null
  const settled =
    payment.kind === "payment"
      ? rows<PaymentDetails["settled"][number]>(
          db,
          `SELECT a.document_id, d.number, sum(a.amount) AS amount
           FROM payment_allocations a JOIN documents d ON d.id = a.document_id
           WHERE a.payment_id = ? GROUP BY a.document_id HAVING sum(a.amount) <> 0
           ORDER BY min(a.created_at), d.number`,
          [id]
        )
      : []
  const refunds = rows<PaymentDetails["refunds"][number]>(
    db,
    `SELECT p.id, p.amount, p.paid_on, p.method, p.reference, ${reversedColumn} AS reversed
     FROM payments p WHERE p.refunds_payment_id = ? ORDER BY p.paid_on, p.created_at, p.id`,
    [id]
  ).map((refund) => ({ ...refund, reversed: Boolean(refund.reversed) }))
  const reversal = row<NonNullable<PaymentDetails["reversal"]>>(
    db,
    "SELECT id, paid_on, created_at FROM payments WHERE reverses_payment_id = ?",
    [id]
  )
  const source = refundSource(db, payment)
  return { ...payment, settled, refunds, source, reversal: reversal ?? null }
}

export const listDocumentCredits = (db: Database, documentId: string) =>
  rows<DocumentCredit>(
    db,
    `SELECT o.id AS document_id, o.number, o.issue_date, o.currency, sum(a.amount) AS amount
     FROM payment_allocations a
     JOIN documents n ON n.id = a.credit_note_id AND n.status = 'issued'
     JOIN documents o
       ON o.id = CASE a.credit_note_id WHEN ?1 THEN a.document_id ELSE a.credit_note_id END
     WHERE a.document_id = ?1 OR a.credit_note_id = ?1
     GROUP BY o.id HAVING sum(a.amount) <> 0
     ORDER BY min(a.created_at), o.number`,
    [documentId]
  )

/** The client's invoices with something left to pay, the oldest due first. */
export const listOpenInvoices = (db: Database, partyId: string) =>
  rows<OpenInvoice>(
    db,
    `SELECT d.id, d.number, d.issue_date, d.due_date, d.currency, d.total, b.balance
     FROM documents d JOIN document_balances b ON b.document_id = d.id
     WHERE d.party_id = ? AND d.type = 'invoice' AND d.status = 'issued' AND b.balance > 0
     ORDER BY coalesce(d.due_date, d.issue_date), d.issue_date, d.number`,
    [partyId]
  )

/** Every source of a client's credit with something left. A sales receipt's leaves none. */
export const CREDIT_SOURCES = `
  SELECT 'payment' AS kind, p.id, p.party_id, NULL AS number, p.paid_on AS date, p.currency,
    p.amount, b.remaining, p.created_at
  FROM payments p JOIN payment_balances b ON b.payment_id = p.id
  WHERE b.remaining > 0 AND p.party_id IS NOT NULL
  UNION ALL
  SELECT 'credit_note', d.id, d.party_id, d.number, d.issue_date, d.currency, d.total, b.balance,
    d.created_at
  FROM documents d JOIN document_balances b ON b.document_id = d.id
  WHERE d.type = 'credit_note' AND d.status = 'issued' AND b.balance > 0 AND d.party_id IS NOT NULL
    AND NOT ${receiptNote("d")}`

export const listClientCredit = (db: Database, partyId: string): ClientCredit[] =>
  rows<Omit<ClientCredit, "source"> & CreditSource>(
    db,
    `SELECT kind, id, number, date, currency, amount, remaining FROM (${CREDIT_SOURCES})
     WHERE party_id = ? ORDER BY date, created_at, id`,
    [partyId]
  ).map(({ kind, id, ...credit }) => ({ source: { kind, id }, ...credit }))

const PAYMENT_AREAS: Area[] = ["payments", "parties", "documents"]
const CREDIT_AREAS: Area[] = ["payments", "documents"]

export const paymentsQuery = ({ partyId }: { partyId?: string } = {}): Query<PaymentListItem[]> => ({
  key: `paymentList:${partyId ?? ""}`,
  areas: PAYMENT_AREAS,
  read: (db) => listPayments(db, { partyId }),
})

export const paymentQuery = (id: string): Query<PaymentDetails | null> => ({
  key: `payment:${id}`,
  areas: PAYMENT_AREAS,
  read: (db) => getPayment(db, id),
})

export const documentPaymentsQuery = (document_id: string): Query<DocumentPayment[]> => ({
  key: `payments:${document_id}`,
  areas: ["payments"],
  read: (db) => listDocumentPayments(db, document_id),
})

export const documentCreditsQuery = (document_id: string): Query<DocumentCredit[]> => ({
  key: `credits:${document_id}`,
  areas: CREDIT_AREAS,
  read: (db) => listDocumentCredits(db, document_id),
})

export const openInvoicesQuery = (party_id: string): Query<OpenInvoice[]> => ({
  key: `openInvoices:${party_id}`,
  areas: CREDIT_AREAS,
  read: (db) => listOpenInvoices(db, party_id),
})

export const clientCreditQuery = (party_id: string): Query<ClientCredit[]> => ({
  key: `clientCredit:${party_id}`,
  areas: CREDIT_AREAS,
  read: (db) => listClientCredit(db, party_id),
})
