import { readSentInvoice } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { rows } from "../query.ts"
import { issueDocument, saveDraft, voidDocument, type DocumentDraft } from "./documents.ts"
import { saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { recordPayment } from "./payments.ts"
import { sentInvoice } from "./sentInvoice.ts"
import { getOrganization, setSetting, updateOrganization } from "./settings.ts"
import { saveTaxGroup, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

type Books = Awaited<ReturnType<typeof books>>

const draft = ({ client, item, tax }: Books, values: Partial<DocumentDraft> = {}): DocumentDraft => ({
  type: "invoice",
  party_id: client,
  issue_date: "2026-03-01",
  due_date: "2026-03-31",
  lines: [{ id: crypto.randomUUID(), item_id: item, quantity: "2", unit_price: "100", tax_group_id: tax }],
  ...values,
})

const issued = (set: Books, values: Partial<DocumentDraft> = {}) => {
  const id = saveDraft(set.db, draft(set, values))
  issueDocument(set.db, id)
  return id
}

const ids = (db: Database, table: string) => rows<{ id: string }>(db, `SELECT id FROM ${table}`).map(({ id }) => id)

test("is read back as it was made, and the same every time", async () => {
  const set = await books()
  const id = issued(set)
  const sent = sentInvoice(set.db, id)
  expect(readSentInvoice(JSON.parse(JSON.stringify(sent)))).toEqual({ ok: true, invoice: sent })
  expect(sent).toMatchObject({ books_id: getOrganization(set.db).id, document_id: id, total: 21775 })
  expect(sent.lines[0]).toMatchObject({ name: "Consulting", unit_label: "hour", tax_group_id: "g1" })
  expect(sentInvoice(set.db, id)).toEqual(sent)
})

test("nothing the paper doesn't print leaves the books", async () => {
  const set = await books()
  const { db } = set
  const mark = (column: string) => `PRIVATE-${column}`
  saveParty(db, {
    id: set.client,
    notes: mark("notes"),
    tax_id: mark("tax_id"),
    contacts: [
      { name: "Hank", role: mark("role"), is_primary: true },
      { name: mark("second contact"), email: mark("second email") },
    ],
    exemptions: [{ state: "TX", certificate_number: mark("certificate") }],
  })
  saveParty(db, { name: mark("other client"), is_client: true, email: mark("other email") })
  saveItem(db, {
    id: set.item,
    description: mark("item description"),
    sku: mark("sku"),
    barcode: mark("barcode"),
    cost: "77.7777",
  })
  setSetting(db, "reminder_body", mark("reminder"))
  setSetting(db, "payment_methods", [mark("method")])
  issued(set, { notes: mark("other invoice") })
  saveDraft(db, draft(set, { notes: mark("draft") }))
  const id = issued(set, { exchange_rate: "1.2345" })
  recordPayment(db, { document_id: id, amount: 4321, paid_on: "2026-03-02", method: "Check", reference: mark("reference") })

  const json = JSON.stringify(sentInvoice(db, id))
  expect(json).not.toContain("PRIVATE")
  for (const value of ["77.7777", "1.2345", "4321"]) expect(json).not.toContain(value)
  for (const table of ["parties", "contacts", "addresses", "exemptions", "items", "tax_groups", "tax_rates", "payments"]) {
    for (const own of ids(db, table)) expect(json).not.toContain(own)
  }
})

test("only an issued US dollar invoice can be sent", async () => {
  const set = await books()
  const { db } = set
  expect(() => sentInvoice(db, "nothing")).toThrow("no such invoice")
  expect(() => sentInvoice(db, saveDraft(db, draft(set)))).toThrow("A draft invoice can't be sent")
  const voided = issued(set)
  voidDocument(db, voided)
  expect(() => sentInvoice(db, voided)).toThrow("A void invoice can't be sent")
  expect(() => sentInvoice(db, issued(set, { currency: "EUR" }))).toThrow("US dollars")
  const quote = issued(set, { type: "quote" })
  expect(() => sentInvoice(db, quote)).toThrow("Only an invoice")
})

test("says which field stops an invoice that's past a limit", async () => {
  const set = await books()
  const id = issued(set, { notes: "PRIVATE".repeat(800) })
  expect(() => sentInvoice(set.db, id)).toThrow(new Error("This invoice can't be sent: notes is too long"))
})

test("an issued invoice keeps what it was issued with", async () => {
  const set = await books()
  const { db } = set
  const id = issued(set)
  const before = sentInvoice(db, id)
  updateOrganization(db, { name: "Renamed" })
  saveParty(db, { id: set.client, name: "Renamed too" })
  const extra = saveTaxRate(db, { name: "New", rate: "1", jurisdiction: "other" })
  saveTaxGroup(db, { id: set.tax, rate_ids: [...set.rates, extra] })
  expect(sentInvoice(db, id)).toEqual(before)
})
