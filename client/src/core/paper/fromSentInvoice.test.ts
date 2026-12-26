import { readSentInvoice } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { issueDocument, getDocument, saveDraft, type DocumentDraft } from "../../db/repos/documents.ts"
import { saveParty } from "../../db/repos/parties.ts"
import { recordPayment } from "../../db/repos/payments.ts"
import { sentInvoice } from "../../db/repos/sentInvoice.ts"
import { getImage, saveLogo, setSetting, updateOrganization } from "../../db/repos/settings.ts"
import { saveTaxGroup, saveTaxRate } from "../../db/repos/taxes.ts"
import { books } from "../../db/repos/testing.ts"
import { paperContent } from "./content.ts"
import { fromSentInvoice } from "./fromSentInvoice.ts"

type Books = Awaited<ReturnType<typeof books>>
type Line = Partial<DocumentDraft["lines"][number]>

const line = (values: Line) => ({ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100", ...values })

function invoice(set: Books, lines: Line[], values: Partial<DocumentDraft> = {}) {
  const id = saveDraft(set.db, {
    type: "invoice",
    party_id: set.client,
    issue_date: "2026-03-01",
    due_date: "2026-03-31",
    lines: lines.map(line),
    ...values,
  })
  issueDocument(set.db, id)
  return id
}

// What the app draws, as usePaper reads it.
function fromBooks(db: Database, id: string) {
  const document = getDocument(db, id)!
  const snapshot = document.organization_snapshot!
  const logo = snapshot.logo_image_id ? getImage(db, snapshot.logo_image_id) : null
  return paperContent({ document, logo, business: snapshot, client: document.party_snapshot, look: snapshot })
}

// Sends it as it would go, through JSON and the checks, and compares the two papers.
function samePaper(db: Database, id: string) {
  const read = readSentInvoice(JSON.parse(JSON.stringify(sentInvoice(db, id))))
  if (!read.ok) throw new Error(JSON.stringify(read))
  const paper = paperContent(fromSentInvoice(read.invoice))
  expect(paper).toEqual(fromBooks(db, id))
  return { paper, sent: read.invoice }
}

const PNG = "data:image/png;base64,iVBORw0KGgo="

test("a plain invoice", async () => {
  const set = await books()
  const id = invoice(set, [{ item_id: set.item, name: "" }], { po_number: "PO-1", notes: "Thanks", terms: "Net 30" })
  const { paper } = samePaper(set.db, id)
  expect(paper.totals.at(-1)).toMatchObject({ label: "Balance due", value: "$100.00" })
})

test("several taxes, taxed and untaxed lines, discounts and shipping", async () => {
  const set = await books()
  const other = saveTaxGroup(set.db, { name: "State only", rate_ids: [set.rates[0]] })
  for (const discount of [{ type: "percent", value: "7.5" }, { type: "fixed", value: "33.33" }] as const) {
    const id = invoice(
      set,
      [
        { tax_group_id: set.tax, quantity: "3", unit_price: "19.99", unit_label: "hour" },
        { tax_group_id: other, discount: { type: "percent", value: "25" }, description: "Half day" },
        { tax_group_id: set.tax, discount: { type: "fixed", value: "1.01" } },
        { name: "Permit", unit_price: "0.07" },
        { kind: "shipping", name: "Freight", unit_price: "40", discount: { type: "percent", value: "50" }, tax_group_id: set.tax },
        { kind: "shipping", name: "Handling", unit_price: "5", discount: { type: "fixed", value: "1" }, unit_label: "box" },
      ],
      { discount }
    )
    const { paper } = samePaper(set.db, id)
    expect(paper.totals.map((row) => row.label)).toContain("State (6.25%)")
    expect(paper.lines.some((line) => line.untaxed)).toBe(true)
  }
})

test("an odd cent stays with the rate that got it, even after the tax changes", async () => {
  const set = await books()
  const { db } = set
  const city = saveTaxRate(db, { name: "City", rate: "5", jurisdiction: "city" })
  const state = saveTaxRate(db, { name: "State", rate: "5", jurisdiction: "state" })
  // The city rate is first in the group, and prints second.
  const tax = saveTaxGroup(db, { name: "Even", rate_ids: [city, state] })
  const id = invoice(set, [{ tax_group_id: tax, unit_price: "10.10" }])
  expect(getDocument(db, id)!.lines[0].taxes.map((part) => part.amount)).toEqual([50, 51])
  samePaper(db, id)
  saveTaxGroup(db, { id: tax, rate_ids: [state] })
  samePaper(db, id)
})

test("line taxes without a rate ID", async () => {
  const set = await books()
  const { db } = set
  const id = invoice(set, [{ tax_group_id: set.tax }, { tax_group_id: set.tax, unit_price: "3.33" }])
  db.exec("DROP TRIGGER line_taxes_update_issued; DROP TRIGGER line_taxes_revision")
  db.run("UPDATE line_taxes SET tax_rate_id = NULL")
  const { sent } = samePaper(db, id)
  expect(sent.lines[0].taxes.map((part) => part.tax_rate_id)).toEqual([null, null, null])
})

test("a tax of nothing", async () => {
  const set = await books()
  const zero = saveTaxRate(set.db, { name: "Zero", rate: "0", jurisdiction: "state" })
  const tax = saveTaxGroup(set.db, { name: "Zero", rate_ids: [zero] })
  samePaper(set.db, invoice(set, [{ tax_group_id: tax }]))
})

const address = (state: string) => ({ line1: "2 Side St", city: "Town", state })

test("an exempt client sends only the certificates that print", async () => {
  const set = await books()
  const client = saveParty(set.db, {
    name: "Initech",
    is_client: true,
    addresses: [{ kind: "billing", ...address("CA") }, { kind: "shipping", ...address("TX") }],
    exemptions: [
      { state: "TX", certificate_number: "TX-9", expires_on: "2030-01-01" },
      { state: "TX" },
      { state: "CA", certificate_number: "CA-SECRET" },
      { state: "OK", certificate_number: "OK-SECRET" },
    ],
  })
  const id = invoice(set, [{ tax_group_id: set.tax }], { party_id: client, is_exempt: true })
  const { paper, sent } = samePaper(set.db, id)
  expect(paper.exempt).toEqual(expect.arrayContaining(["Certificate TX-9 (TX), expires Jan 1, 2030", "Exempt in TX"]))
  expect(sent.party_snapshot.exemptions).toHaveLength(2)
  expect(JSON.stringify(sent)).not.toContain("SECRET")
  expect(paper.shipTo).not.toBeNull()
})

test("an exempt client with none for where it ships sends them all", async () => {
  const set = await books()
  const client = saveParty(set.db, {
    name: "Initech",
    is_client: true,
    addresses: [{ kind: "billing", ...address("NY") }],
    exemptions: [{ state: "CA", certificate_number: "CA-1" }, { state: "OK", certificate_number: "OK-1" }],
  })
  const id = invoice(set, [{}], { party_id: client, is_exempt: true })
  expect(samePaper(set.db, id).paper.exempt).toHaveLength(2)
})

test("the modern look on A4 with a logo, a full letterhead and a client abroad", async () => {
  const set = await books()
  const { db } = set
  updateOrganization(db, {
    legal_name: "Acme LLC",
    email: "billing@acme.test",
    phone: "555-0100",
    website: "acme.test",
    tax_id: " 12-3456789 ",
    address_line1: "418 Alder",
    city: "Portland",
    state: "OR",
    postal_code: "97204",
    country_code: "US",
  })
  setSetting(db, "layout", "modern")
  setSetting(db, "paper_size", "a4")
  setSetting(db, "accent_color", "#ffd400")
  saveLogo(db, PNG)
  const client = saveParty(db, {
    name: "Maple",
    is_client: true,
    phone: "555-0199",
    contacts: [{ name: "Dana", email: "dana@maple.test", phone: "555-0200", is_primary: true }],
    addresses: [{ kind: "billing", line1: "1 Rue", city: "Montreal", state: "QC", country_code: "CA" }],
  })
  const { paper } = samePaper(db, invoice(set, [{}], { party_id: client }))
  expect(paper).toMatchObject({ layout: "modern", size: "a4", logo: PNG, seller: "Acme" })
  expect(paper.sender).toContain("United States")
  expect(paper.recipient!.details).toContain("Attn: Dana")
})

test("a picture stored under the wrong kind goes under its real one", async () => {
  const set = await books()
  saveLogo(set.db, "data:image/jpeg;base64,iVBORw0KGgo=")
  expect(sentInvoice(set.db, invoice(set, [{}])).logo).toBe(PNG)
})

test("payments stay out, so a paid invoice draws as sent", async () => {
  const set = await books()
  const id = invoice(set, [{}])
  const before = fromBooks(set.db, id)
  recordPayment(set.db, { document_id: id, amount: 500, paid_on: "2026-03-02", method: "Check" })
  expect(paperContent(fromSentInvoice(sentInvoice(set.db, id)))).toEqual(before)
})
