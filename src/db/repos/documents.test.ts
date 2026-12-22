import { calculateTotals } from "@open-invoice/shared"
import { expect, test } from "vitest"
import { rows, row } from "../query.ts"
import { readChanges } from "../replay.ts"
import { add } from "../testing.ts"
import { organizationId, ValidationError } from "./common.ts"
import {
  acceptQuote,
  closePurchaseOrder,
  declineQuote,
  deleteDraft,
  getDocument,
  issueDocument,
  listDocuments,
  saveDraft,
  StatusError,
  voidDocument,
  type DocumentDraft,
  type DraftLine,
} from "./documents.ts"
import { archiveItem, saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { updateOrganization } from "./settings.ts"
import { archiveTaxGroup, saveTaxGroup, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

type Books = Awaited<ReturnType<typeof books>>

const draftOf = ({ client, item, tax }: Books, values: Partial<DocumentDraft> = {}) => {
  const line = (quantity: string, unit_price: string): DraftLine => ({
    id: crypto.randomUUID(),
    item_id: item,
    quantity,
    unit_price,
    tax_group_id: tax,
  })
  return {
    id: crypto.randomUUID(),
    type: "invoice" as const,
    party_id: client,
    issue_date: "2026-03-01",
    due_date: "2026-03-31",
    discount: { type: "percent" as const, value: "10" },
    lines: [
      line("3", "33.33"),
      line("1.5", "120"),
      { id: crypto.randomUUID(), kind: "shipping", name: "Freight", quantity: "1", unit_price: "9.99" },
    ] as DraftLine[],
    ...values,
  }
}

const problems = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    if (error instanceof ValidationError) return error.problems.map(({ field }) => field)
    throw error
  }
  return []
}

test("issuing stores what calculateTotals says, and copies what the document shows", async () => {
  const set = await books()
  const { db, tax, rates } = set
  const draft = draftOf(set)
  saveDraft(db, draft)
  const number = issueDocument(db, draft.id, "sam")
  expect(number).toBe("INV-0001")

  const parts = [
    { id: rates[0], name: "State", rate: "6.25" },
    { id: rates[1], name: "County", rate: "1.5" },
    { id: rates[2], name: "City", rate: "1.125" },
  ]
  const expected = calculateTotals({
    currency: "USD",
    exempt: false,
    discount: draft.discount,
    lines: draft.lines.map((line) => ({
      id: line.id,
      kind: line.kind ?? "item",
      quantity: line.quantity!,
      unitPrice: line.unit_price!,
      discount: null,
      tax: line.tax_group_id ? { id: tax, name: "Austin", parts } : null,
    })),
  })

  const document = getDocument(db, draft.id)!
  expect(document).toMatchObject({
    status: "issued",
    state: "overdue",
    subtotal: expected.subtotal,
    discount_total: expected.discountTotal,
    shipping_total: expected.shippingTotal,
    taxable_total: expected.taxableTotal,
    nontaxable_total: expected.nontaxableTotal,
    tax_total: expected.taxTotal,
    total: expected.total,
    balance: expected.total,
    organization_snapshot: { name: "Acme" },
    party_snapshot: {
      name: "Globex",
      contact: { name: "Hank" },
      billing_address: { line1: "1 Main St" },
      exemptions: [],
    },
  })
  document.lines.forEach((line, i) => {
    const total = expected.lines[i]
    expect(line).toMatchObject({
      amount: total.amount,
      discount_amount: total.discount,
      document_discount_amount: total.documentDiscount,
      net_amount: total.net,
      tax_amount: total.tax,
    })
    expect(line.taxes.map((t) => t.amount)).toEqual(total.taxParts.map((part) => part.amount))
  })
  expect(document.lines[0]).toMatchObject({ name: "Consulting", unit_label: "hour", tax_name: "Austin" })
  expect(document.lines[0].taxes.map((t) => t.jurisdiction)).toEqual(["state", "county", "city"])
  expect(rows(db, "SELECT type, actor FROM events")).toEqual([{ type: "issued", actor: "sam" }])
})

test("issuing writes each row once", async () => {
  const set = await books()
  const draft = draftOf(set)
  saveDraft(set.db, draft)
  const seq = readChanges(set.db).at(-1)!.seq
  issueDocument(set.db, draft.id)
  const written = readChanges(set.db, seq)
  expect(new Set(written.map((c) => c.record_id)).size).toBe(written.length)
  const counts = Object.fromEntries(
    [...new Set(written.map((c) => `${c.operation} ${c.table_name}`))].map((key) => [
      key,
      written.filter((c) => `${c.operation} ${c.table_name}` === key).length,
    ])
  )
  expect(counts).toEqual({
    "update document_lines": 3,
    "insert line_taxes": 6,
    "update documents": 1,
    "update number_sequences": 1,
    "insert events": 1,
  })
})

test("an exempt document keeps the exempt amounts and the certificate", async () => {
  const set = await books()
  const draft = draftOf(set, { is_exempt: true })
  saveDraft(set.db, draft)
  issueDocument(set.db, draft.id)
  const document = getDocument(set.db, draft.id)!
  expect(document.tax_total).toBe(0)
  expect(document.exempt_total).toBeGreaterThan(0)
  expect(document.lines[0].taxes[0].exempt_amount).toBe(document.lines[0].net_amount)
  expect(document.party_snapshot!.exemptions).toMatchObject([{ certificate_number: "E-1" }])
})

test("later edits to the business, client, item or rates don't change an issued document", async () => {
  const set = await books()
  const { db, client, item, tax, rates } = set
  const draft = draftOf(set)
  saveDraft(db, draft)
  issueDocument(db, draft.id)
  const before = getDocument(db, draft.id)!

  updateOrganization(db, { name: "Renamed" })
  saveParty(db, { id: client, name: "Initech", email: "new@initech.test" })
  saveItem(db, { id: item, name: "Advice", unit_label: "day" })
  saveTaxRate(db, { id: rates[0], rate: "7", name: "New state" })
  saveTaxGroup(db, { id: tax, name: "Dallas", rate_ids: [rates[0]] })

  const after = getDocument(db, draft.id)!
  expect({ ...after, party_name: "Globex" }).toEqual(before)
})

test("a draft follows current rates until it's issued", async () => {
  const set = await books()
  const draft = draftOf(set)
  saveDraft(set.db, draft)
  const before = getDocument(set.db, draft.id)!
  saveTaxRate(set.db, { id: set.rates[0], rate: "10" })
  const after = getDocument(set.db, draft.id)!
  expect(after.total).toBeGreaterThan(before.total)
  issueDocument(set.db, draft.id)
  expect(getDocument(set.db, draft.id)!.total).toBe(after.total)
})

test("archiving an item or tax group doesn't stop a draft that uses it", async () => {
  const set = await books()
  const draft = draftOf(set)
  saveDraft(set.db, draft)
  archiveItem(set.db, set.item)
  archiveTaxGroup(set.db, set.tax)
  saveDraft(set.db, { ...draft, notes: "later" })
  issueDocument(set.db, draft.id)
  expect(getDocument(set.db, draft.id)!.lines[0].tax_name).toBe("Austin")
})

test("saving an unchanged draft writes nothing, and one changed line writes little", async () => {
  const set = await books()
  const draft = draftOf(set)
  saveDraft(set.db, draft)
  const last = () => readChanges(set.db).at(-1)!.seq
  let seq = last()
  saveDraft(set.db, structuredClone(draft))
  expect(last()).toBe(seq)

  draft.lines[0].quantity = "4"
  saveDraft(set.db, draft)
  expect(readChanges(set.db, seq).map((c) => c.table_name)).toEqual(["documents", "document_lines"])

  seq = last()
  draft.lines[0].name = "Renamed"
  saveDraft(set.db, draft)
  expect(readChanges(set.db, seq).map((c) => c.table_name)).toEqual(["document_lines"])
})

test("a half-filled draft saves with the missing numbers as zero", async () => {
  const set = await books()
  const id = saveDraft(set.db, {
    type: "invoice",
    lines: [
      { id: "a", quantity: "2", unit_price: "", tax_group_id: set.tax },
      { id: "b", unit_price: "5", discount: { type: "fixed", value: "" } },
      { id: "c", quantity: "2", unit_price: "5" },
    ],
  })
  expect(getDocument(set.db, id)).toMatchObject({ total: 1000, currency: "USD", state: "draft" })
})

test("what can't be read is refused with every field named", async () => {
  const set = await books()
  const fields = problems(() =>
    saveDraft(set.db, {
      type: "invoice",
      issue_date: "2026-02-30",
      discount: { type: "percent", value: "101" },
      lines: [{ id: "a", quantity: "two", unit_price: "-1" }],
    })
  )
  expect(fields).toEqual(["issue_date", "discount.value", "lines[0].quantity", "lines[0].unit_price"])
  expect(rows(set.db, "SELECT * FROM documents")).toEqual([])
})

test("issuing lists everything missing and leaves no trace", async () => {
  const set = await books()
  const { db } = set
  const bad = saveDraft(db, { type: "invoice", lines: [{ id: "a" }] })
  const seq = readChanges(db).at(-1)!.seq
  expect(problems(() => issueDocument(db, bad))).toEqual([
    "party_id",
    "issue_date",
    "lines[0].name",
    "lines[0].quantity",
    "lines[0].unit_price",
  ])
  const empty = saveDraft(db, { type: "invoice", party_id: set.client, issue_date: "2026-01-01", lines: [] })
  expect(problems(() => issueDocument(db, empty))).toEqual(["lines"])
  expect(readChanges(db, seq).map((c) => c.table_name)).toEqual(["documents"])

  const good = draftOf(set)
  saveDraft(db, good)
  expect(issueDocument(db, good.id)).toBe("INV-0001")
})

test("a failure partway through issuing changes nothing, so numbers have no gaps", async () => {
  const set = await books()
  const { db } = set
  const draft = draftOf(set)
  saveDraft(db, draft)
  const seq = readChanges(db).at(-1)!.seq
  db.exec("CREATE TRIGGER boom BEFORE INSERT ON events BEGIN SELECT RAISE(ABORT, 'boom'); END")
  expect(() => issueDocument(db, draft.id)).toThrow("boom")
  db.exec("DROP TRIGGER boom")
  expect(readChanges(db, seq)).toEqual([])
  expect(row(db, "SELECT next_value FROM number_sequences WHERE document_type = 'invoice'")).toEqual({
    next_value: 1,
  })
  expect(issueDocument(db, draft.id)).toBe("INV-0001")
  const second = draftOf(set)
  saveDraft(db, second)
  expect(issueDocument(db, second.id)).toBe("INV-0002")
})

test("each type has its own numbers and lifecycle", async () => {
  const set = await books()
  const { db } = set
  // A purchase order goes to a supplier.
  saveParty(db, { id: set.client, is_supplier: true })
  const issue = (type: DocumentDraft["type"]) => {
    const draft = draftOf(set, { type })
    saveDraft(db, draft)
    issueDocument(db, draft.id)
    return draft.id
  }
  const [accepted, declined, order, invoice] = [
    issue("quote"),
    issue("quote"),
    issue("purchase_order"),
    issue("invoice"),
  ]
  acceptQuote(db, accepted)
  declineQuote(db, declined)
  closePurchaseOrder(db, order)
  voidDocument(db, invoice)
  expect(() => acceptQuote(db, invoice)).toThrow(StatusError)
  expect(() => acceptQuote(db, accepted)).toThrow(StatusError)
  expect(() => voidDocument(db, declined)).toThrow(StatusError)
  expect(() => saveDraft(db, draftOf(set, { id: invoice }))).toThrow(StatusError)
  expect(() => deleteDraft(db, invoice)).toThrow(StatusError)
  expect(() => issueDocument(db, invoice)).toThrow(StatusError)

  expect(listDocuments(db).map((d) => [d.number, d.state]).sort()).toEqual([
    ["INV-0001", "void"],
    ["PO-0001", "closed"],
    ["QUO-0001", "accepted"],
    ["QUO-0002", "declined"],
  ])
  expect(listDocuments(db, { type: "quote" })[0].party_name).toBe("Globex")
  expect(rows(db, "SELECT type FROM events WHERE type <> 'issued' ORDER BY type")).toEqual(
    ["accepted", "closed", "declined", "voided"].map((type) => ({ type }))
  )
})

test("deleting a draft, or one of its lines, frees what the line billed", async () => {
  const set = await books()
  const { db, client } = set
  const draft = draftOf(set)
  saveDraft(db, draft)
  const organization_id = organizationId(db)
  const project = add(db, "projects", { organization_id, party_id: client, name: "Site" })
  const entry = add(db, "time_entries", {
    organization_id,
    project_id: project,
    entry_date: "2026-01-01",
    document_line_id: draft.lines[0].id,
  })
  const expense = add(db, "expenses", {
    organization_id,
    expense_date: "2026-01-01",
    document_line_id: draft.lines[1].id,
  })
  const billed = () => [
    row(db, "SELECT document_line_id FROM time_entries WHERE id = ?", [entry])!.document_line_id,
    row(db, "SELECT document_line_id FROM expenses WHERE id = ?", [expense])!.document_line_id,
  ]

  saveDraft(db, { ...draft, lines: draft.lines.slice(1) })
  expect(billed()).toEqual([null, draft.lines[1].id])
  deleteDraft(db, draft.id)
  expect(billed()).toEqual([null, null])
  expect(rows(db, "SELECT * FROM documents")).toEqual([])
  expect(rows(db, "SELECT * FROM document_lines")).toEqual([])
})
