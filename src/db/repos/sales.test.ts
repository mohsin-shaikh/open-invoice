import { describe, expect, test } from "vitest"
import { rows } from "../query.ts"
import { readChanges } from "../replay.ts"
import { ValidationError } from "./common.ts"
import {
  checkIssue,
  copyDocument,
  creditable,
  documentQuery,
  getDocument,
  issueDocument,
  newCreditNote,
  newInvoice,
  saveDraft,
  voidDocument,
  type DocumentDraft,
} from "./documents.ts"
import { getHome } from "./home.ts"
import { saveItem } from "./items.ts"
import { saveParty, type PartyInput } from "./parties.ts"
import {
  applyCredit,
  clientCreditQuery,
  documentCreditsQuery,
  documentPaymentsQuery,
  paymentQuery,
  paymentsQuery,
  receivePayment,
  recordPayment,
  recordRefund,
  reversePayment,
  unapplyCredit,
} from "./payments.ts"
import { issueReceipt, issueReturn, newReceipt, voidReceipt } from "./sales.ts"
import { setModule } from "./settings.ts"
import { getStatement } from "./statements.ts"
import { stockItemQuery } from "./stock.ts"
import { saveTaxGroup, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

const today = "2026-12-22"
const refund = { method: "Cash", paid_on: today }

async function setup() {
  const base = await books()
  const { db } = base
  setModule(db, "stock", true)
  const mug = saveItem(db, { type: "product", name: "Mug", tracks_stock: true })
  const walkIn = saveParty(db, { name: "Initrode", is_client: true })
  return { ...base, mug, walkIn }
}
type Set = Awaited<ReturnType<typeof setup>>

/** A saved draft receipt for two mugs at 10.00, untaxed. */
function receipt({ db, mug }: Set, party_id: string | null = null, values: Partial<DocumentDraft> = {}) {
  const made = newReceipt(db, { party_id, today })
  const line = { id: crypto.randomUUID(), item_id: mug, quantity: "2", unit_price: "10", tax_group_id: null }
  return saveDraft(db, { ...made, lines: [line], ...values })
}

function paid(set: Set, party_id: string | null = null) {
  const id = receipt(set, party_id)
  issueReceipt(set.db, id, { method: "Cash" })
  return id
}

function returning({ db }: Set, document_id: string, quantity?: string) {
  const note = newCreditNote(db, { document_id, today })
  if (quantity) note.lines[0].quantity = quantity
  return saveDraft(db, note)
}

const onHand = ({ db, mug }: Set) => stockItemQuery(mug).read(db)!.on_hand
const state = ({ db }: Set, id: string) => getDocument(db, id)!.state

function refused({ db }: Set, run: () => unknown, field: string, message?: RegExp) {
  const before = readChanges(db).length
  let caught: unknown
  try {
    run()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(ValidationError)
  const { problems } = caught as ValidationError
  expect(problems.map((problem) => problem.field)).toContain(field)
  if (message) expect((caught as Error).message).toMatch(message)
  expect(readChanges(db).length).toBe(before)
}

test("a receipt is issued and paid in one write, with or without a customer", async () => {
  const set = await setup()
  const { db } = set
  const id = receipt(set, null, { due_date: "2027-01-01" })
  expect(checkIssue(db, id).map((p) => p.level)).toEqual(["warning"])
  expect(issueReceipt(db, id, { method: "Card", reference: " 42 " })).toBe("SR-0001")
  const found = getDocument(db, id)!
  expect(found).toMatchObject({ state: "paid", total: 2000, paid: 2000, balance: 0, due_date: null })
  expect(found).toMatchObject({ party_id: null, party_name: null, party_snapshot: null })
  expect(onHand(set)).toBe("-2")
  const [payment] = paymentsQuery().read(db)
  expect(payment).toMatchObject({ party_id: null, party_name: null, receipt_id: id, amount: 2000 })
  expect(payment).toMatchObject({ method: "Card", reference: "42", paid_on: today, remaining: 0 })
  expect(paymentQuery(payment.id).read(db)!.settled).toEqual([{ document_id: id, number: "SR-0001", amount: 2000 }])
  expect(documentPaymentsQuery(id).read(db)).toHaveLength(1)

  const named = paid(set, set.walkIn)
  expect(getDocument(db, named)).toMatchObject({ party_name: "Initrode", state: "paid" })
  expect(paymentsQuery({ partyId: set.walkIn }).read(db)).toHaveLength(1)
})

test("a receipt for nothing has no payment", async () => {
  const set = await setup()
  const id = receipt(set, null, { lines: [{ id: "free", name: "Sample", quantity: "1", unit_price: "0" }] })
  issueReceipt(set.db, id, { method: null })
  expect(state(set, id)).toBe("paid")
  expect(paymentsQuery().read(set.db)).toEqual([])
  voidReceipt(set.db, id)
  expect(state(set, id)).toBe("void")
})

test("a receipt that fails part way leaves nothing, and so does a return", async () => {
  const set = await setup()
  const { db } = set
  const boom = (table: string, kind: string) =>
    db.exec(`CREATE TRIGGER boom BEFORE INSERT ON ${table} ${kind} BEGIN SELECT RAISE(ABORT, 'boom'); END`)
  const id = receipt(set)
  for (const table of ["stock_movements", "payments", "payment_allocations"]) {
    boom(table, "")
    const before = readChanges(db).length
    expect(() => issueReceipt(db, id, { method: "Cash" })).toThrow("boom")
    expect(readChanges(db).length).toBe(before)
    db.exec("DROP TRIGGER boom")
  }
  expect(issueReceipt(db, id, { method: "Cash" })).toBe("SR-0001")

  const note = returning(set, id)
  boom("payments", "WHEN NEW.kind = 'refund'")
  const before = readChanges(db).length
  expect(() => issueReturn(db, note, { restock: true, refund })).toThrow("boom")
  expect(readChanges(db).length).toBe(before)
})

test("a customer is optional, and nobody can't be exempt", async () => {
  const set = await setup()
  const id = receipt(set, null, { is_exempt: true })
  refused(set, () => issueReceipt(set.db, id, { method: "Cash" }), "is_exempt")
})

test("its tax starts as the last receipt's, else the only one there is", async () => {
  const set = await setup()
  const { db, tax } = set
  const start = () => newReceipt(db, { today }).lines[0].tax_group_id
  expect(start()).toBe(tax)
  const other = saveTaxGroup(db, { name: "Other", rate_ids: [saveTaxRate(db, { name: "Flat", rate: "5" })] })
  expect(start()).toBeNull()
  const id = receipt(set, null, { lines: [{ id: "a", name: "x", quantity: "1", unit_price: "1", tax_group_id: other }] })
  issueReceipt(db, id, { method: "Cash" })
  expect(start()).toBe(other)
  voidReceipt(db, id)
  expect(start()).toBeNull()
})

test("its tax is the shop's, whoever buys, unless they're exempt", async () => {
  const { db, tax } = await setup()
  const taxFor = (values: Partial<PartyInput>) => {
    const party_id = saveParty(db, { name: "Dana", is_client: true, ...values })
    return newReceipt(db, { party_id, today }).lines[0].tax_group_id
  }
  expect(taxFor({})).toBe(tax)
  expect(taxFor({ addresses: [{ kind: "billing", state: "OR", city: "Portland" }] })).toBe(tax)
  expect(taxFor({ exemptions: [{ state: "TX", certificate_number: "1", expires_on: null }] })).toBeNull()
})

test("its payment belongs to it", async () => {
  const set = await setup()
  const { db, walkIn } = set
  const id = paid(set, walkIn)
  const [payment] = paymentsQuery().read(db)
  const source = { kind: "payment" as const, id: payment.id }
  const why = /sales receipt's payment: void the receipt instead/
  refused(set, () => reversePayment(db, payment.id), "id", why)
  refused(set, () => unapplyCredit(db, source, id), "source", why)
  refused(set, () => applyCredit(db, source, [{ document_id: id, amount: 1 }]), "source", why)
  refused(set, () => recordRefund(db, { source, amount: 1, paid_on: today, method: null }), "source", why)
  refused(set, () => voidDocument(db, id), "type")
  const unpaid = receipt(set)
  refused(set, () => issueDocument(db, unpaid), "type")

  voidReceipt(db, id)
  expect(getDocument(db, id)).toMatchObject({ state: "void", paid: 0, balance: 0 })
  expect(onHand(set)).toBe("0")
  expect(paymentsQuery().read(db)[0].reversed).toBe(true)
  expect(() => voidReceipt(db, id)).toThrow("can't be voided")
  const draft = receipt(set)
  expect(() => voidReceipt(db, draft)).toThrow("can't be voided")
  const invoice = saveDraft(db, newInvoice(db, { party_id: walkIn, today }))
  refused(set, () => voidReceipt(db, invoice), "id")
  refused(set, () => issueReceipt(db, invoice, { method: null }), "id")
})

test("copying a receipt makes another, never due", async () => {
  const set = await setup()
  const id = paid(set)
  const copy = copyDocument(set.db, id, today)
  expect(getDocument(set.db, copy)).toMatchObject({ type: "sales_receipt", due_date: null, state: "draft" })
})

describe("returns on a receipt", () => {
  test("are refunded at once, restock if asked, and show on the receipt", async () => {
    const set = await setup()
    const { db } = set
    const id = paid(set)
    const first = returning(set, id, "1")
    refused(set, () => issueDocument(db, first), "type")
    expect(issueReturn(db, first, { restock: true, refund })).toBe("CN-0001")
    expect(getDocument(db, first)).toMatchObject({ state: "applied", balance: 0, paid: 1000, party_id: null })
    expect(state(set, id)).toBe("partly_refunded")
    expect(getDocument(db, id)).toMatchObject({ paid: 2000, balance: 0 })
    expect(onHand(set)).toBe("-1")
    expect(creditable(db, id)).toBe(1000)

    const second = returning(set, id)
    refused(set, () => issueReturn(db, second, { restock: false, refund }), "lines")
    const rest = returning(set, id, "1")
    issueReturn(db, rest, { restock: false, refund })
    expect(state(set, id)).toBe("refunded")
    expect(onHand(set)).toBe("-1")
  })

  test("must be voided before the receipt, refund first", async () => {
    const set = await setup()
    const { db } = set
    const id = paid(set)
    const note = returning(set, id, "1")
    issueReturn(db, note, { restock: true, refund })
    refused(set, () => voidReceipt(db, id), "credit_notes")
    refused(set, () => voidDocument(db, note), "paid")
    const [back] = documentPaymentsQuery(note).read(db)
    reversePayment(db, back.id)
    voidDocument(db, note)
    expect(onHand(set)).toBe("-2")
    expect(state(set, id)).toBe("paid")
    voidReceipt(db, id)
    expect(onHand(set)).toBe("0")
  })

  test("keep the receipt's customer and taxes", async () => {
    const set = await setup()
    const { db, tax, rates, walkIn } = set
    const taxed = { lines: [{ id: "a", name: "x", quantity: "1", unit_price: "100", tax_group_id: tax }] }
    const id = receipt(set, walkIn, taxed)
    issueReceipt(db, id, { method: "Cash" })
    saveTaxRate(db, { id: rates[0], rate: "20" })
    const made = newCreditNote(db, { document_id: id, today })
    const note = saveDraft(db, made)
    expect(getDocument(db, note)!.total).toBe(getDocument(db, id)!.total)
    const wrong = saveDraft(db, { ...made, id: undefined, party_id: null, lines: [{ ...made.lines[0], id: "b" }] })
    refused(set, () => issueReturn(db, wrong, { restock: false, refund }), "party_id")
    issueReturn(db, note, { restock: false, refund })
    expect(state(set, id)).toBe("refunded")
  })

  test("whose refund was reversed can only be refunded again, and is nobody's credit", async () => {
    for (const named of [false, true]) {
      const set = await setup()
      const { db, walkIn } = set
      const id = paid(set, named ? walkIn : null)
      const note = returning(set, id)
      issueReturn(db, note, { restock: true, refund })
      reversePayment(db, documentPaymentsQuery(note).read(db)[0].id)
      expect(state(set, note)).toBe("open")
      expect(clientCreditQuery(walkIn).read(db)).toEqual([])
      expect(getHome(db, today)[0].credit).toEqual({ count: 0, total: 0 })
      const source = { kind: "credit_note" as const, id: note }
      if (named) {
        const invoice = saveDraft(db, {
          ...newInvoice(db, { party_id: walkIn, today }),
          lines: [{ id: "i", name: "x", quantity: "1", unit_price: "50" }],
        })
        issueDocument(db, invoice)
        refused(set, () => applyCredit(db, source, [{ document_id: invoice, amount: 1 }]), "source", /only be refunded/)
        expect(documentCreditsQuery(invoice).read(db)).toEqual([])
      }
      recordRefund(db, { source, amount: 2000, paid_on: today, method: "Cash" })
      expect(state(set, note)).toBe("applied")
    }
  })

  test("a credit note for an invoice still needs a client", async () => {
    const set = await setup()
    const { db } = set
    const invoice = saveDraft(db, {
      ...newInvoice(db, { party_id: set.walkIn, today }),
      lines: [{ id: "i", name: "x", quantity: "1", unit_price: "5" }],
    })
    issueDocument(db, invoice)
    const note = saveDraft(db, { ...newCreditNote(db, { document_id: invoice, today }), party_id: null })
    refused(set, () => issueDocument(db, note), "party_id")
    refused(set, () => issueReturn(db, note, { restock: false, refund }), "id")
  })
})

test("statements leave receipts and all that follows from them out, and still close right", async () => {
  const set = await setup()
  const { db, walkIn } = set
  const line = (price: string) => ({ id: crypto.randomUUID(), name: "x", quantity: "1", unit_price: price })
  const invoice = (price: string) => {
    const id = saveDraft(db, { ...newInvoice(db, { party_id: walkIn, today }), lines: [line(price)] })
    issueDocument(db, id)
    return id
  }
  const [first, second] = [invoice("100"), invoice("40")]
  receivePayment(db, {
    party_id: walkIn,
    currency: "USD",
    amount: 7000,
    paid_on: today,
    method: null,
    allocations: [{ document_id: first, amount: 6000 }],
  })
  recordPayment(db, { document_id: second, amount: 4000, paid_on: today, method: null })
  const credit = saveDraft(db, newCreditNote(db, { document_id: second, today }))
  issueDocument(db, credit)

  const kept = paid(set, walkIn)
  issueReturn(db, returning(set, kept, "1"), { restock: true, refund })
  const reopened = returning(set, kept, "1")
  issueReturn(db, reopened, { restock: true, refund })
  reversePayment(db, documentPaymentsQuery(reopened).read(db)[0].id)
  voidReceipt(db, paid(set, walkIn))

  const statement = getStatement(db, { party_id: walkIn, currency: "USD", from: null, to: today, today })
  expect(statement.lines.map((l) => [l.type, l.charge, l.credit])).toEqual(
    expect.arrayContaining([
      ["invoice", 10000, 0],
      ["invoice", 4000, 0],
      ["payment", 0, 7000],
      ["payment", 0, 4000],
      ["credit_note", 0, 4000],
    ])
  )
  expect(statement.lines).toHaveLength(5)
  const owed = statement.outstanding!.invoices.reduce((sum, i) => sum + i.balance, 0)
  const unused = statement.outstanding!.credit.reduce((sum, c) => sum + c.remaining, 0)
  expect([owed, unused]).toEqual([4000, 5000])
  expect(statement.closing).toBe(owed - unused)
})

test("home counts receipts as sales, but never as owed", async () => {
  const set = await setup()
  const { db, walkIn } = set
  paid(set)
  paid(set, walkIn)
  receipt(set)
  const [usd] = getHome(db, today)
  expect(usd.months.at(-1)).toEqual({ month: "2026-12", count: 2, total: 4000 })
  expect(usd.top_clients).toEqual([{ party_id: walkIn, name: "Initrode", count: 1, total: 2000 }])
  expect(usd.received).toBe(4000)
  expect(usd.owed).toEqual({ count: 0, total: 0 })
  expect(usd.drafts).toEqual({ count: 0, total: 0 })
})

test("queries that show a receipt's state read what it turns on", async () => {
  const set = await setup()
  const id = paid(set)
  expect(documentQuery(id).areas).toEqual(expect.arrayContaining(["documents", "payments", "stock", "items"]))
  expect(rows(set.db, "SELECT reason FROM stock_movements")).toEqual([{ reason: "sale" }])
})
