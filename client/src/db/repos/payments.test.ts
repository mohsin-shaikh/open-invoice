import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { row, rows, transaction } from "../query.ts"
import { readChanges } from "../replay.ts"
import { createStore } from "../store.ts"
import { ValidationError } from "./common.ts"
import {
  creditable,
  documentEventsQuery,
  getDocument,
  issueDocument,
  listDocuments,
  newCreditNote,
  previewDraft,
  recordReminderOpened,
  saveDraft,
  voidDocument,
  type DocumentDraft,
} from "./documents.ts"
import { getHome } from "./home.ts"
import { saveParty } from "./parties.ts"
import {
  applyCredit,
  getPayment,
  listClientCredit,
  listDocumentCredits,
  listDocumentPayments,
  listOpenInvoices,
  listPayments,
  receivePayment,
  recordPayment,
  recordRefund,
  reversePayment,
  suggestAllocations,
  unapplyCredit,
  type Allocation,
  type CreditSource,
} from "./payments.ts"
import { getStatement } from "./statements.ts"
import { archiveTaxGroup, archiveTaxRate, saveTaxGroup, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

type Books = Awaited<ReturnType<typeof books>>

const today = "2026-03-01"
const money = { paid_on: today, method: "Check" }

const fields = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    if (error instanceof ValidationError) return error.problems.map(({ field }) => field)
    throw error
  }
  return []
}

// Refused, naming these fields, with nothing written.
function refused(db: Database, run: () => unknown, expected: string[]) {
  const seq = readChanges(db).at(-1)!.seq
  expect(fields(run)).toEqual(expected)
  expect(readChanges(db, seq)).toEqual([])
}

const draft = (set: Books, amount: number, values: Partial<DocumentDraft> = {}): DocumentDraft => ({
  type: "invoice",
  party_id: set.client,
  issue_date: today,
  due_date: "2026-03-31",
  currency: "USD",
  lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: String(amount / 100) }],
  ...values,
})

function invoice(set: Books, amount = 1000, values: Partial<DocumentDraft> = {}) {
  const id = saveDraft(set.db, draft(set, amount, values))
  issueDocument(set.db, id)
  return id
}

function creditNote(set: Books, invoice_id: string, amount?: number) {
  const note = newCreditNote(set.db, { document_id: invoice_id, today })
  if (amount !== undefined) note.lines[0].unit_price = String(amount / 100)
  const id = saveDraft(set.db, note)
  issueDocument(set.db, id)
  return id
}

const receive = (set: Books, amount: number, allocations: Allocation[] = [], currency = "USD") =>
  receivePayment(set.db, { ...money, party_id: set.client, currency, amount, allocations })

const payment = (id: string): CreditSource => ({ kind: "payment", id })
const note = (id: string): CreditSource => ({ kind: "credit_note", id })

const to = (document_id: string, amount: number) => ({ document_id, amount })

const amounts = (db: Database, type: string) =>
  rows<{ document_id: string | null; data: string }>(
    db,
    "SELECT document_id, data FROM events WHERE type = ?",
    [type]
  )
    .map(({ document_id, data }) => [document_id, JSON.parse(data).amount as number] as const)
    .sort((a, b) => a[1] - b[1])

test("a payment is split over invoices, and the rest is credit", async () => {
  const set = await books()
  const { db, client } = set
  const [a, b] = [invoice(set), invoice(set, 500)]
  const id = receive(set, 2000, [to(a, 1000), to(b, 200)])
  expect(getPayment(db, id)).toMatchObject({
    amount: 2000,
    applied: 1200,
    refunded: 0,
    remaining: 800,
    party_name: "Globex",
    })
  expect(getPayment(db, id)!.settled.map((s) => [s.document_id, s.amount])).toEqual(
    expect.arrayContaining([[a, 1000], [b, 200]])
  )
  expect(getDocument(db, a)).toMatchObject({ paid: 1000, balance: 0, state: "paid" })
  expect(listDocumentPayments(db, b)).toMatchObject([{ id, amount: 2000, applied: 200 }])
  expect(amounts(db, "payment_recorded")).toEqual([[b, 200], [a, 1000]])

  const ahead = receive(set, 300)
  expect(amounts(db, "payment_recorded")).toContainEqual([null, 300])
  expect(listClientCredit(db, client).map((c) => [c.source.id, c.remaining, c.number])).toEqual(
    expect.arrayContaining([[id, 800, null], [ahead, 300, null]])
  )
})

test("receiving refuses what isn't a sound split", async () => {
  const set = await books()
  const { db, client } = set
  const open = invoice(set)
  const unissued = saveDraft(db, draft(set, 100))
  const other = saveParty(db, { name: "Other", is_client: true })
  const theirs = invoice(set, 100, { party_id: other })
  const euros = invoice(set, 100, { currency: "EUR" })
  const bad = (allocations: Allocation[], amount = 5000) => () => receive(set, amount, allocations)

  refused(db, bad([], 0), ["amount"])
  refused(db, bad([], -5), ["amount"])
  refused(db, bad([], 1.5), ["amount"])
  refused(db, bad([to(open, 0)]), ["allocations[0].amount"])
  refused(db, bad([to(open, -1)]), ["allocations[0].amount"])
  refused(db, bad([to(open, 0.5)]), ["allocations[0].amount"])
  refused(db, bad([to(open, 100), to(open, 100)]), ["allocations[1].document_id"])
  refused(db, bad([to(open, 100), to(open, 2000)]), ["allocations[1].document_id"])
  refused(db, bad([to(unissued, 1), to(theirs, 1), to(euros, 1)]), [
    "allocations[0].document_id",
    "allocations[1].document_id",
    "allocations[2].document_id",
  ])
  refused(db, bad([to("nothing", 1)]), ["allocations[0].document_id"])
  refused(db, bad([to(open, 1001)]), ["allocations[0].amount"])
  refused(db, bad([to(open, 1000)], 999), ["allocations"])
  refused(
    db,
    () => receivePayment(db, { ...money, party_id: "x", currency: "??", amount: 1, allocations: [] }),
    ["party_id", "currency"]
  )
  expect(listClientCredit(db, client)).toEqual([])
})

test("more than the balance is kept as credit only when asked", async () => {
  const set = await books()
  const { db, client } = set
  const id = invoice(set)
  const input = { ...money, document_id: id, amount: 1500 }
  refused(db, () => recordPayment(db, input), ["amount"])
  const first = recordPayment(db, { ...input, keep_extra: true })
  expect(getPayment(db, first)).toMatchObject({ applied: 1000, remaining: 500 })
  refused(db, () => recordPayment(db, { ...input, amount: 1 }), ["amount"])
  const second = recordPayment(db, { ...input, amount: 1, keep_extra: true })
  expect(getPayment(db, second)).toMatchObject({ applied: 0, remaining: 1, settled: [] })
  expect(getHome(db, today)[0].credit).toEqual({ count: 2, total: 501 })
  expect(listClientCredit(db, client)).toHaveLength(2)
})

test("credit is applied, taken off, and reversal reverses the net", async () => {
  const set = await books()
  const { db } = set
  const [a, b] = [invoice(set), invoice(set, 500)]
  const id = receive(set, 1200, [to(a, 600)])
  applyCredit(db, payment(id), [to(b, 500)])
  refused(db, () => applyCredit(db, payment(id), [to(a, 101)]), ["allocations"])
  refused(db, () => applyCredit(db, payment(id), []), ["allocations"])
  refused(db, () => applyCredit(db, payment("x"), [to(a, 1)]), ["source"])

  unapplyCredit(db, payment(id), a)
  refused(db, () => unapplyCredit(db, payment(id), a), ["document_id"])
  expect(listDocumentPayments(db, a)).toEqual([])
  expect(getDocument(db, a)).toMatchObject({ paid: 0, balance: 1000 })
  expect(amounts(db, "credit_unapplied")).toEqual([[a, 600]])
  applyCredit(db, payment(id), [to(a, 100)])

  const reversal = reversePayment(db, id)
  for (const [document, applied, balance] of [[a, 100, 1000], [b, 500, 500]] as const) {
    expect(listDocumentPayments(db, document)).toMatchObject([
      { id, applied, reversed: true },
      { id: reversal, applied: -applied },
    ])
    expect(getDocument(db, document)).toMatchObject({ paid: 0, balance })
  }
  expect(amounts(db, "payment_reversed")).toEqual([[a, 100], [b, 500]])
  expect(getPayment(db, id)).toMatchObject({ applied: 0, remaining: 0, reversal: { id: reversal } })
  // The original's allocations still stand beside the reversal's, so it can't be used again.
  refused(db, () => unapplyCredit(db, payment(id), a), ["source"])
  refused(db, () => applyCredit(db, payment(id), [to(a, 1)]), ["source"])
  refused(db, () => recordRefund(db, { ...money, source: payment(id), amount: 1 }), ["source"])
})

test("a payment taken off an invoice and then reversed stays in its history", async () => {
  const set = await books()
  const { db } = set
  const a = invoice(set)
  const id = receive(set, 100, [to(a, 100)])
  unapplyCredit(db, payment(id), a)
  const reversal = reversePayment(db, id)
  expect(listDocumentPayments(db, a)).toMatchObject([
    { id, applied: 0, reversed: true },
    { id: reversal, applied: 0 },
  ])
  expect(amounts(db, "payment_reversed")).toEqual([[null, 100]])
})

test("a refund comes out of credit, and holds its payment until it's reversed", async () => {
  const set = await books()
  const { db, client } = set
  const a = invoice(set)
  const id = receive(set, 1500, [to(a, 1000)])
  const refund = { ...money, source: payment(id) }
  refused(db, () => recordRefund(db, { ...refund, amount: 501 }), ["amount"])
  refused(db, () => recordRefund(db, { ...refund, amount: 0, paid_on: "soon" }), ["amount", "paid_on"])
  const first = recordRefund(db, { ...refund, amount: 500 })
  expect(getPayment(db, id)).toMatchObject({
    refunded: 500,
    remaining: 0,
    refunds: [{ id: first, amount: 500, reversed: false }],
  })
  expect(getPayment(db, first)).toMatchObject({
    kind: "refund",
    refunds_payment_id: id,
    source: { kind: "payment", id, number: null },
    settled: [],
  })
  expect(amounts(db, "refund_recorded")).toEqual([[null, 500]])
  refused(db, () => reversePayment(db, id), ["id"])
  const open = invoice(set)
  refused(db, () => applyCredit(db, payment(id), [to(open, 1)]), ["allocations"])
  const reversal = reversePayment(db, first)
  refused(db, () => reversePayment(db, first), ["id"])
  refused(db, () => reversePayment(db, reversal), ["id"])
  expect(getPayment(db, id)).toMatchObject({ refunded: 0, remaining: 500 })
  expect(amounts(db, "refund_reversed")).toEqual([[null, 500]])
  expect(listPayments(db, { partyId: client }).map((p) => p.id).sort()).toEqual([id, first].sort())
  reversePayment(db, id)
})

test("the refunds column is only for refunds", async () => {
  const set = await books()
  const id = receive(set, 100)
  expect(() =>
    set.db.run("UPDATE payments SET refunds_payment_id = id")
  ).toThrow(/only ever added/)
  expect(() =>
    set.db.run(
      `INSERT INTO payments (id, organization_id, kind, amount, currency, paid_on, refunds_payment_id)
       SELECT 'x', organization_id, 'payment', 1, 'USD', paid_on, id FROM payments WHERE id = ?`,
      [id]
    )
  ).toThrow(/CHECK/)
})

test("a credit note credits, is applied and refunded, and holds both ends", async () => {
  const set = await books()
  const { db, client } = set
  const a = invoice(set)
  const b = invoice(set, 400)
  const id = creditNote(set, a, 700)
  expect(getDocument(db, id)).toMatchObject({ total: 700, state: "open", due_date: null })
  expect(listDocuments(db, { sourceId: a }).map((d) => d.id)).toEqual([id])
  expect(creditable(db, a)).toBe(300)
  expect(creditable(db, a, id)).toBe(1000)
  refused(db, () => voidDocument(db, a), ["credit_notes"])

  applyCredit(db, note(id), [to(b, 400)])
  expect(getDocument(db, b)).toMatchObject({ credited: 400, balance: 0, state: "credited" })
  expect(Object.fromEntries(amounts(db, "credit_applied"))).toEqual({ [b]: 400, [id]: 400 })
  expect(listDocumentCredits(db, b)).toMatchObject([{ document_id: id, amount: 400 }])
  expect(listDocumentCredits(db, id)).toMatchObject([{ document_id: b, amount: 400 }])

  const refund = recordRefund(db, { ...money, source: note(id), amount: 300 })
  expect(getDocument(db, id)).toMatchObject({ paid: 300, credited: 400, balance: 0, state: "applied" })
  expect(listDocumentPayments(db, id)).toMatchObject([{ id: refund, applied: -300 }])
  expect(getPayment(db, refund)).toMatchObject({
    refunds_payment_id: null,
    source: { kind: "credit_note", id },
  })
  refused(db, () => applyCredit(db, note(id), [to(a, 1)]), ["allocations"])
  refused(db, () => voidDocument(db, id), ["paid", "credited"])
  refused(db, () => voidDocument(db, b), ["credited"])

  reversePayment(db, refund)
  unapplyCredit(db, note(id), b)
  expect(listDocumentCredits(db, b)).toEqual([])
  expect(listClientCredit(db, client)).toMatchObject([{ source: note(id), remaining: 700 }])
  voidDocument(db, id)
  refused(db, () => applyCredit(db, note(id), [to(a, 1)]), ["source"])
  voidDocument(db, a)
})

test("a credit note from an invoice is issued only within it", async () => {
  const set = await books()
  const { db } = set
  const a = invoice(set)
  const other = saveParty(db, { name: "Other", is_client: true })
  const saved = (values: Partial<DocumentDraft>) =>
    saveDraft(db, { ...newCreditNote(db, { document_id: a, today }), ...values })

  const wrong = saved({ party_id: other, currency: "EUR" })
  refused(db, () => issueDocument(db, wrong), ["party_id", "currency"])
  const second = saved({})
  creditNote(set, a, 1)
  refused(db, () => issueDocument(db, second), ["lines"])
  const unissued = saveDraft(db, draft(set, 100))
  refused(db, () => newCreditNote(db, { document_id: unissued, today }), ["document_id"])
  const early = saved({ source_document_id: unissued })
  refused(db, () => issueDocument(db, early), ["source_document_id"])
})

test("a credit note gives back tax at the rates the invoice charged", async () => {
  const set = await books()
  const { db, client, tax, rates } = set
  const id = invoice(set, 10000, {
    lines: [{ id: "a", name: "Work", quantity: "3", unit_price: "33.33", tax_group_id: tax }],
  })
  const charged = getDocument(db, id)!
  saveTaxRate(db, { id: rates[0], name: "Renamed", rate: "10" })
  archiveTaxRate(db, rates[1])
  saveTaxGroup(db, { id: tax, rate_ids: [rates[0]] })
  archiveTaxGroup(db, tax)

  const value = newCreditNote(db, { document_id: id, today })
  expect(value).toMatchObject({ party_id: client, source_document_id: id, currency: "USD" })
  expect(value.lines[0].id).not.toBe("a")
  const same = { total: charged.total, tax_total: charged.tax_total }
  const taxes = charged.lines[0].taxes
  const preview = previewDraft(db, value)
  expect(preview).toMatchObject(same)
  expect(preview.lines[0].taxes).toEqual(taxes)
  const saved = saveDraft(db, value)
  expect(getDocument(db, saved)).toMatchObject(same)
  expect(getDocument(db, saved)!.lines[0].taxes).toEqual(taxes)
  issueDocument(db, saved)
  expect(getDocument(db, saved)).toMatchObject(same)
  expect(getDocument(db, saved)!.lines[0].taxes).toEqual(taxes)

  // A tax the invoice didn't use is today's.
  const local = saveTaxGroup(db, { name: "New", rate_ids: [rates[0]] })
  const again = newCreditNote(db, { document_id: id, today })
  again.lines[0].tax_group_id = local
  expect(previewDraft(db, again).tax_total).toBe(1000)
})

test("issuing and applying a credit note are one write", async () => {
  const set = await books()
  const { db } = set
  const a = invoice(set)
  const id = saveDraft(db, newCreditNote(db, { document_id: a, today }))
  const store = createStore({ db, file: { name: "b", write: async () => {} } })
  const both = (amount: number) =>
    store.write((db) => {
      issueDocument(db, id)
      applyCredit(db, note(id), [to(a, amount)])
    })
  await expect(both(1001)).rejects.toThrow(ValidationError)
  expect(getDocument(db, id)!.status).toBe("draft")
  await both(1000)
  expect(getDocument(db, a)!.state).toBe("credited")
  const history = documentEventsQuery(id).read(db)
  expect(history.map((event) => event.type)).toEqual(["issued", "credit_applied"])
})

test("a reminder is noted on an issued invoice", async () => {
  const set = await books()
  const { db } = set
  const a = invoice(set)
  recordReminderOpened(db, a, "sam")
  expect(documentEventsQuery(a).read(db).at(-1)).toMatchObject({
    actor: "sam",
    data: { amount: 1000, currency: "USD" },
  })
  const unissued = saveDraft(db, draft(set, 1))
  refused(db, () => recordReminderOpened(db, unissued), ["invoice_id"])
})

test("suggested allocations take the oldest due first", () => {
  const open = (number: string, due_date: string, balance: number) =>
    ({ id: number, number, issue_date: "2026-01-01", due_date, balance })
  const invoices = [open("2", "2026-03-01", 50), open("1", "2026-02-01", 100), open("3", "2026-04-01", 9)]
  expect(suggestAllocations(invoices, 120)).toEqual([to("1", 100), to("2", 20)])
  expect(suggestAllocations(invoices, 500)).toEqual([to("1", 100), to("2", 50), to("3", 9)])
  expect(suggestAllocations(invoices, 0)).toEqual([])
})

test("a statement runs a balance and ends at what's owed less credit", async () => {
  const set = await books()
  const { db, client } = set
  const a = invoice(set, 1000, { issue_date: "2026-01-10", due_date: "2026-01-20" })
  const b = invoice(set, 500)
  saveDraft(db, draft(set, 999))
  voidDocument(db, invoice(set, 888))
  const paid = receivePayment(db, {
    ...money, paid_on: "2026-02-01", party_id: client, currency: "USD", amount: 1200,
    allocations: [to(a, 400)],
  })
  reversePayment(db, receive(set, 77))
  const id = creditNote(set, b, 100)
  applyCredit(db, note(id), [to(b, 100)])
  recordRefund(db, { ...money, source: payment(paid), amount: 50 })

  const filter = { party_id: client, currency: "USD", from: "2026-02-01", to: today, today }
  const statement = getStatement(db, filter)
  expect(statement).toMatchObject({ opening: 1000, closing: 1000 + 500 - 1200 - 100 + 50 })
  expect(statement.lines.map((l) => [l.type, l.charge, l.credit, l.balance])).toEqual([
    ["payment", 0, 1200, -200],
    ["invoice", 500, 0, 300],
    ["credit_note", 0, 100, 200],
    ["refund", 50, 0, 250],
  ])
  expect(statement.outstanding).toMatchObject({
    invoices: [{ id: a, balance: 600, aging: "days_31_60" }, { id: b, balance: 400, aging: "current" }],
    credit: [{ remaining: 750 }],
  })
  expect(statement.outstanding!.aging.filter((f) => f.count).map((f) => [f.key, f.total])).toEqual([
    ["current", 400],
    ["days_31_60", 600],
  ])
  expect(getStatement(db, { ...filter, from: null, to: "2026-01-31" })).toMatchObject({
    opening: 0,
    closing: 1000,
    outstanding: null,
  })
  expect(getHome(db, today)[0]).toMatchObject({ received: -50, credit: { count: 1, total: 750 } })
})

test("credit in a currency no invoice uses still shows on home", async () => {
  const set = await books()
  receive(set, 100, [], "EUR")
  expect(getHome(set.db, today)).toMatchObject([
    { currency: "EUR", received: 100, credit: { count: 1, total: 100 } },
  ])
})

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const sum = <T>(values: T[], of: (value: T) => number) => values.reduce((n, v) => n + of(v), 0)

/** Everything a page lists adds up to the figures it shows. */
function balances(db: Database, clients: string[]) {
  // Straight from the view: reading whole documents would make this test slow.
  const documents = rows<{
    id: string
    type: string
    status: string
    total: number
    paid: number
    credited: number
    balance: number
  }>(
    db,
    `SELECT d.id, d.type, d.status, d.total, b.paid, b.credited, b.balance
     FROM documents d JOIN document_balances b ON b.document_id = d.id WHERE d.status <> 'draft'`
  )
  for (const { id, type, status, total, paid, credited, balance } of documents) {
    const payments = sum(listDocumentPayments(db, id), (p) => p.applied)
    const credits = sum(listDocumentCredits(db, id), (c) => c.amount)
    // On a credit note the entries are refunds, which are negative.
    const uses = type === "invoice" ? payments + credits : credits - payments
    expect(balance).toBe(status === "void" ? 0 : total - uses)
    if (status === "void") expect([paid, credited, uses]).toEqual([0, 0, 0])
    expect(Math.min(balance, paid, credited)).toBeGreaterThanOrEqual(0)
    if (type === "invoice" && status === "issued") expect(creditable(db, id)).toBeGreaterThanOrEqual(0)
  }
  for (const listed of listPayments(db).filter((p) => p.kind === "payment")) {
    const payment = getPayment(db, listed.id)!
    const uses =
      sum(payment.settled, (s) => s.amount) +
      sum(payment.refunds.filter((r) => !r.reversed), (r) => r.amount)
    expect(payment.remaining).toBe(payment.reversal ? 0 : payment.amount - uses)
    expect(payment.remaining).toBeGreaterThanOrEqual(0)
    expect(payment.applied + payment.refunded + payment.remaining).toBe(
      payment.reversal ? 0 : payment.amount
    )
  }
  for (const party_id of clients) {
    const filter = { party_id, currency: "USD", from: null, to: "2030-01-01", today }
    const { closing, outstanding } = getStatement(db, filter)
    const owed = sum(listOpenInvoices(db, party_id), (i) => i.balance)
    const credit = sum(listClientCredit(db, party_id), (c) => c.remaining)
    expect(closing).toBe(owed - credit)
    expect(sum(outstanding!.aging, (f) => f.total)).toBe(owed)
    const later = getStatement(db, { ...filter, from: "2026-02-15" })
    expect(later.opening + sum(later.lines, (l) => l.charge - l.credit)).toBe(closing)
  }
}

test("random operations keep every balance traceable", { timeout: 30_000 }, async () => {
  const set = await books()
  const { db, client } = set
  const clients = [client, saveParty(db, { name: "Other", is_client: true })]
  const next = random(1)
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(values: T[]) => values[int(values.length)]
  const ids = (sql: string) => rows<{ id: string }>(db, sql).map(({ id }) => id)
  const any = (sql: string) => pick(ids(sql)) ?? "none"
  const invoices = "SELECT id FROM documents WHERE type = 'invoice'"
  const notes = "SELECT id FROM documents WHERE type = 'credit_note'"
  const date = () => `2026-0${1 + int(3)}-1${int(10)}`
  // Mostly plausible amounts, now and then one that must be refused.
  const amount = () => pick([1 + int(600), 1 + int(600), 1 + int(600), 1 + int(3000), 0, -5, 2.5])
  const source = (): CreditSource =>
    next() < 0.6
      ? payment(any("SELECT id FROM payments WHERE kind <> 'reversal'"))
      : note(any(notes))
  const target = () => any(invoices)
  const allocations = () =>
    Array.from({ length: pick([1, 1, 1, 2, 2]) }, () => to(target(), amount()))
  const input = () => ({ paid_on: date(), method: null })

  const operations: Record<string, () => unknown> = {
    invoice: () => invoice(set, 100 + int(900), { party_id: pick(clients), issue_date: date() }),
    draft: () => saveDraft(db, draft(set, 500, { party_id: pick(clients) })),
    receive: () => {
      const party_id = pick(clients)
      const open = listOpenInvoices(db, party_id)
      const total = 1 + int(1500)
      const split = next() < 0.6 ? suggestAllocations(open, int(total + 1)) : allocations()
      return receivePayment(db, {
        ...input(), party_id, currency: "USD", amount: total, allocations: split,
      })
    },
    record: () =>
      recordPayment(db, {
        ...input(),
        document_id: target(),
        amount: amount(),
        keep_extra: next() < 0.5,
      }),
    creditNote: () => {
      const invoice_id = target()
      const value = newCreditNote(db, { document_id: invoice_id, today: date() })
      value.lines[0].unit_price = String((1 + int(700)) / 100)
      // In one write, as a page would, so a refused issue leaves no draft.
      return transaction(db, () => issueDocument(db, saveDraft(db, value)))
    },
    apply: () => {
      // Half the time within what there is, so that many go through.
      const party_id = pick(clients)
      const credit = pick(listClientCredit(db, party_id))
      const open = pick(listOpenInvoices(db, party_id))
      if (!credit || !open || next() < 0.5) return applyCredit(db, source(), allocations())
      const most = Math.min(credit.remaining, open.balance)
      return applyCredit(db, credit.source, [to(open.id, 1 + int(most))])
    },
    unapply: () => {
      const used = pick(
        rows<{ payment_id: string | null; credit_note_id: string | null; document_id: string }>(
          db,
          `SELECT a.payment_id, a.credit_note_id, a.document_id FROM payment_allocations a
           JOIN documents d ON d.id = a.document_id WHERE d.type = 'invoice'`
        )
      )
      if (!used || next() < 0.2) return unapplyCredit(db, source(), target())
      const from = used.payment_id ? payment(used.payment_id) : note(used.credit_note_id!)
      return unapplyCredit(db, from, used.document_id)
    },
    refund: () => recordRefund(db, { ...input(), source: source(), amount: amount() }),
    reverse: () => reversePayment(db, any("SELECT id FROM payments")),
    void: () => voidDocument(db, pick([target(), any(notes)])),
  }

  const done = new Map<string, number>()
  let turnedDown = 0
  const names = Object.keys(operations)
  for (let i = 0; i < 300; i++) {
    const name = pick(names)
    const seq = row(db, "SELECT max(seq) AS n FROM changes")!.n
    try {
      operations[name]()
      done.set(name, (done.get(name) ?? 0) + 1)
      balances(db, clients)
    } catch (error) {
      // Acting on "none", or on a document or payment in the wrong state.
      if (!/ValidationError|StatusError|No (row|document|payment)/.test(String(error))) throw error
      turnedDown++
      expect(row(db, "SELECT max(seq) AS n FROM changes")!.n).toBe(seq)
    }
  }
  expect([...done.keys()].sort()).toEqual([...names].sort())
  expect(turnedDown).toBeGreaterThan(50)
})
