import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { row, rows } from "../query.ts"
import { readChanges, replayChanges } from "../replay.ts"
import { createDatabase } from "../open.ts"
import { loadSql } from "../testing.ts"
import { ValidationError } from "./common.ts"
import {
  checkIssue,
  copyDocument,
  deleteDraft,
  documentEventsQuery,
  draftOf,
  getDocument,
  issueDocument,
  newInvoice,
  previewDraft,
  restoreDraft,
  saveDraft,
  StatusError,
  voidDocument,
  type DocumentDraft,
} from "./documents.ts"
import { archiveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { listDocumentPayments, recordPayment, reversePayment } from "./payments.ts"
import {
  getImage,
  getOrganization,
  listSequences,
  saveLogo,
  saveSequence,
  setSetting,
  updateOrganization,
} from "./settings.ts"
import { archiveTaxGroup, saveTaxGroup, suggestTaxGroup } from "./taxes.ts"
import { books } from "./testing.ts"

type Books = Awaited<ReturnType<typeof books>>

const today = "2026-03-01"
const PNG = "data:image/png;base64,iVBORw0KGgo="

const draft = ({ client, item, tax }: Books, values: Partial<DocumentDraft> = {}): DocumentDraft => ({
  type: "invoice",
  party_id: client,
  issue_date: today,
  due_date: "2026-03-31",
  lines: [{ id: crypto.randomUUID(), item_id: item, quantity: "1", unit_price: "100", tax_group_id: tax }],
  ...values,
})

const issued = (set: Books, values: Partial<DocumentDraft> = {}) => {
  const id = saveDraft(set.db, draft(set, values))
  issueDocument(set.db, id)
  return id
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

const pay = (db: Database, document_id: string, amount: number, paid_on = today) =>
  recordPayment(db, { document_id, amount, paid_on, method: "Check" })

const count = (db: Database, table: string) => Number(row(db, `SELECT count(*) AS n FROM ${table}`)!.n)

test("a payment settles up to the balance, and only an issued invoice's", async () => {
  const set = await books()
  const { db } = set
  const open = saveDraft(db, draft(set))
  expect(problems(() => pay(db, open, 1))).toEqual(["document_id"])

  const id = issued(set)
  const { total } = getDocument(db, id)!
  expect(problems(() => pay(db, id, 0))).toEqual(["amount"])
  expect(problems(() => pay(db, id, 1.5))).toEqual(["amount"])
  expect(problems(() => pay(db, id, total + 1))).toEqual(["amount"])
  expect(problems(() => pay(db, id, 100, "2026-02-30"))).toEqual(["paid_on"])
  expect(
    problems(() =>
      recordPayment(db, { document_id: id, amount: 1, paid_on: today, method: null, currency: "EUR" })
    )
  ).toEqual(["currency"])
  expect(count(db, "payments")).toBe(0)

  pay(db, id, 100)
  expect(getDocument(db, id)).toMatchObject({ paid: 100, balance: total - 100, state: "overdue" })
  pay(db, id, total - 100)
  expect(getDocument(db, id)).toMatchObject({ balance: 0, state: "paid" })
  expect(problems(() => pay(db, id, 1))).toEqual(["amount"])
})

test("a reversed payment frees the balance, and only then can the invoice be voided", async () => {
  const set = await books()
  const { db } = set
  const id = issued(set)
  const payment = pay(db, id, 500)
  expect(problems(() => voidDocument(db, id))).toEqual(["paid"])
  expect(getDocument(db, id)!.status).toBe("issued")

  const reversal = reversePayment(db, payment, "sam")
  expect(problems(() => reversePayment(db, payment))).toEqual(["id"])
  expect(problems(() => reversePayment(db, reversal))).toEqual(["id"])
  expect(listDocumentPayments(db, id)).toMatchObject([
    { id: payment, kind: "payment", amount: 500, reversed: true },
    { id: reversal, kind: "reversal", amount: 500, reversed: false, reverses_payment_id: payment },
  ])
  voidDocument(db, id)
  expect(getDocument(db, id)).toMatchObject({ status: "void", paid: 0, balance: 0 })
  expect(problems(() => pay(db, id, 1))).toEqual(["document_id"])
  expect(documentEventsQuery(id).read(db).map((e) => e.type).sort()).toEqual(
    ["issued", "payment_recorded", "payment_reversed", "voided"]
  )
})

test("a preview is what saving would give, and writes nothing", async () => {
  const set = await books()
  const { db, client, item, tax } = set
  saveLogo(db, PNG)
  const drafts: DocumentDraft[] = [
    { type: "invoice", lines: [] },
    { type: "invoice", lines: [{ id: "a" }, { id: "b", unit_price: "5", tax_group_id: tax }] },
    draft(set, {
      id: crypto.randomUUID(),
      is_exempt: true,
      currency: "JPY",
      discount: { type: "percent", value: "7.5" },
      po_number: " 9 ",
      lines: [
        { id: "c", item_id: item, quantity: "3", unit_price: "33.5", tax_group_id: tax },
        { id: "d", kind: "shipping", name: "Post", quantity: "1", unit_price: "10" },
      ],
    }),
    { type: "invoice", party_id: client, discount: { type: "fixed", value: "" }, lines: [] },
  ]
  for (const value of drafts) {
    const seq = readChanges(db).at(-1)!.seq
    const preview = previewDraft(db, value)
    expect(readChanges(db, seq)).toEqual([])
    const id = saveDraft(db, value)
    expect({ ...preview, id }).toEqual(getDocument(db, id))
    // Saving what was read back is the same draft.
    const again = previewDraft(db, draftOf(getDocument(db, id)!))
    expect(again).toEqual(getDocument(db, id))
    deleteDraft(db, id)
  }
  const preview = previewDraft(db, draft(set))
  expect(preview).toMatchObject({
    id: "",
    party_name: "Globex",
    organization_snapshot: { name: "Acme", accent_color: "#2563eb", layout: "classic", paper_size: "letter" },
    party_snapshot: { billing_address: { city: "Austin" } },
    lines: [{ name: "Consulting", unit_label: "hour" }],
  })
})

test("totals in a currency without decimals round once, to whole units", async () => {
  const set = await books()
  const preview = previewDraft(
    set.db,
    draft(set, {
      currency: "JPY",
      lines: [{ id: "a", quantity: "3", unit_price: "33.5", tax_group_id: set.tax }],
    })
  )
  // 100.5 rounds to 101, and 8.875% of that to 9.
  expect(preview).toMatchObject({ subtotal: 101, tax_total: 9, total: 110 })
  expect(preview.lines[0].taxes.reduce((sum, t) => sum + t.amount, 0)).toBe(9)
})

test("checkIssue names what issuing refuses, and warnings don't stop it", async () => {
  const set = await books()
  const { db, client } = set
  updateOrganization(db, { name: "" })
  const bad = saveDraft(db, { type: "invoice", lines: [{ id: "a", name: " " }] })
  const seq = readChanges(db).at(-1)!.seq
  const found = checkIssue(db, bad)
  expect(readChanges(db, seq)).toEqual([])
  const fields = [
    "organization.name",
    "party_id",
    "issue_date",
    "lines[0].name",
    "lines[0].quantity",
    "lines[0].unit_price",
  ]
  expect(found.map((p) => [p.field, p.level])).toEqual(fields.map((field) => [field, "error"]))
  expect(problems(() => issueDocument(db, bad))).toEqual(fields)

  updateOrganization(db, { name: "Acme" })
  saveParty(db, { id: client, exemptions: [{ state: "TX", expires_on: "2026-01-01", certificate_number: "1" }] })
  const late = saveDraft(db, draft(set, { is_exempt: true, due_date: "2026-02-01" }))
  expect(checkIssue(db, late).map((p) => [p.field, p.level])).toEqual([
    ["due_date", "warning"],
    ["is_exempt", "warning"],
  ])
  expect(issueDocument(db, late)).toBe("INV-0001")
  expect(() => checkIssue(db, late)).toThrow(StatusError)

  saveParty(db, { id: client, exemptions: [{ state: "TX", certificate_number: "2" }] })
  expect(checkIssue(db, saveDraft(db, draft(set, { is_exempt: true })))).toEqual([])
})

test("the suggested tax: exempt, the client's, the last one for that address, or none", async () => {
  const set = await books()
  const { db, client, tax, rates } = set
  const address = { kind: "shipping" as const, city: "Austin", state: "TX", postal_code: "78701" }
  const other = saveTaxGroup(db, { name: "Other", rate_ids: [rates[0]] })
  const neighbor = saveParty(db, { name: "Next door", is_client: true, addresses: [address] })
  const newcomer = saveParty(db, {
    name: "New",
    is_client: true,
    addresses: [{ kind: "billing", city: "austin", state: "tx", postal_code: "78701" }],
  })

  // Exempt in the state they're shipped to.
  expect(suggestTaxGroup(db, client)).toBeNull()
  saveParty(db, { id: client, exemptions: [] })
  expect(suggestTaxGroup(db, newcomer)).toBeNull()

  issued(set, { party_id: neighbor })
  expect(suggestTaxGroup(db, newcomer)?.id).toBe(tax)
  expect(suggestTaxGroup(db, client)).toBeNull() // no ZIP code, so not the same address

  saveParty(db, { id: newcomer, default_tax_group_id: other })
  expect(suggestTaxGroup(db, newcomer)?.id).toBe(other)
  archiveTaxGroup(db, other)
  expect(suggestTaxGroup(db, newcomer)?.id).toBe(tax)
  archiveTaxGroup(db, tax)
  expect(suggestTaxGroup(db, newcomer)).toBeNull()
})

test("a new invoice takes the client's defaults and isn't saved", async () => {
  const set = await books()
  const { db, client, tax } = set
  setSetting(db, "notes", "Thanks")
  setSetting(db, "terms_days", 10)
  const seq = readChanges(db).at(-1)!.seq
  expect(newInvoice(db, { today })).toMatchObject({
    party_id: null,
    due_date: "2026-03-11",
    currency: "USD",
    notes: "Thanks",
    terms: null,
    is_exempt: false,
    lines: [{ tax_group_id: null }],
  })
  expect(newInvoice(db, { party_id: client, today })).toMatchObject({ is_exempt: true })
  expect(readChanges(db, seq)).toEqual([])

  saveParty(db, { id: client, exemptions: [], terms_days: 0, currency: "EUR", default_tax_group_id: tax })
  expect(newInvoice(db, { party_id: client, today })).toMatchObject({
    due_date: today,
    currency: "EUR",
    is_exempt: false,
    lines: [{ tax_group_id: tax }],
  })
})

test("a copy is a new draft dated today, even if its item and tax were archived", async () => {
  const set = await books()
  const { db, item, tax } = set
  const id = issued(set, { po_number: "7" })
  archiveItem(db, item)
  archiveTaxGroup(db, tax)
  const copy = copyDocument(db, id, "2026-06-15")
  const [before, after] = [getDocument(db, id)!, getDocument(db, copy)!]
  expect(after).toMatchObject({
    status: "draft",
    number: null,
    issue_date: "2026-06-15",
    due_date: "2026-07-15",
    po_number: "7",
    total: before.total,
  })
  expect(after.lines[0]).toMatchObject({ item_id: item, tax_group_id: tax, name: "Consulting" })
  expect(after.lines[0].id).not.toBe(before.lines[0].id)
  expect(issueDocument(db, copy)).toBe("INV-0002")
})

test("a deleted draft comes back under new IDs", async () => {
  const set = await books()
  const { db } = set
  const id = saveDraft(db, draft(set))
  const before = getDocument(db, id)!
  const kept = draftOf(before)
  deleteDraft(db, id)
  const back = restoreDraft(db, kept)
  const after = getDocument(db, back)!
  expect(back).not.toBe(id)
  expect(after.lines[0].id).not.toBe(before.lines[0].id)
  expect({ ...after, id, lines: [{ ...after.lines[0], id: before.lines[0].id }] }).toEqual(before)
})

test("the logo is stored once, checked, and kept by issued documents", async () => {
  const set = await books()
  const { db } = set
  for (const bad of ["data:image/gif;base64,AAAA", "https://x.test/a.png", `data:image/png;base64,${"A".repeat(409_604)}`]) {
    expect(problems(() => saveLogo(db, bad))).toEqual(["logo"])
  }
  saveLogo(db, `data:image/jpeg;base64,${"A".repeat(409_600)}`) // exactly 300 KB
  saveLogo(db, PNG)
  const logo = getOrganization(db).logo_image_id!
  const id = issued(set)
  saveLogo(db, null)
  expect(getOrganization(db).logo_image_id).toBeNull()
  saveLogo(db, PNG)
  expect(getOrganization(db).logo_image_id).toBe(logo)
  expect(count(db, "images")).toBe(2)
  saveLogo(db, "data:image/webp;base64,AAAA")

  expect(getDocument(db, id)!.organization_snapshot!.logo_image_id).toBe(logo)
  expect(getImage(db, logo)).toBe(PNG)
  expect(() => db.run("DELETE FROM images")).toThrow(/only ever added/)

  const copy = createDatabase(await loadSql())
  replayChanges(copy, readChanges(db))
  for (const table of ["images", "organizations", "documents"]) {
    expect(rows(copy, `SELECT * FROM ${table} ORDER BY id`)).toEqual(rows(db, `SELECT * FROM ${table} ORDER BY id`))
  }
  expect(problems(() => setSetting(db, "accent_color", "red"))).toEqual(["accent_color"])
})

test("a sequence can't be set to a number that's used, or about to run into one", async () => {
  const set = await books()
  const { db } = set
  issued(set)
  const sequence = { document_type: "invoice" as const, prefix: "INV-", min_digits: 4 }
  expect(problems(() => saveSequence(db, { ...sequence, next_value: 1 }))).toEqual(["next_value"])
  expect(problems(() => saveSequence(db, { ...sequence, next_value: 0 }))).toEqual(["next_value"])
  saveSequence(db, { ...sequence, next_value: 100 })
  expect(issued(set)).toBeTruthy()
  expect(problems(() => saveSequence(db, { ...sequence, next_value: 99 }))).toEqual(["next_value"])
  expect(problems(() => saveSequence(db, { ...sequence, next_value: 50 }))).toEqual(["next_value"])
  saveSequence(db, { ...sequence, prefix: "A-", next_value: 1 })
  saveSequence(db, { document_type: "quote", prefix: "INV-", min_digits: 4, next_value: 1 })
  expect(listSequences(db).map((s) => [s.document_type, s.prefix, s.next_value]).slice(0, 2)).toEqual([
    ["invoice", "A-", 1],
    ["quote", "INV-", 1],
  ])
})
