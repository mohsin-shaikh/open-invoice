// An invoice as the tests send it, one that readSentInvoice takes.

import type { D1Database } from "@cloudflare/workers-types"
import { expect } from "vitest"
import { calculateTotals, readSentInvoice, SENT_INVOICE_VERSION, SENT_LOGO_MAX_BYTES } from "@open-invoice/shared"
import type { InvoiceToSend } from "./invoices.ts"

export const SECRET = "secret-consulting-for-initech"

// A picture of exactly the largest size taken.
export const BIG_LOGO = `data:image/png;base64,${Buffer.concat([
  Buffer.from("\x89PNG\r\n\x1a\n", "latin1"),
  Buffer.alloc(SENT_LOGO_MAX_BYTES - 8, 7),
]).toString("base64")}`

export const SMALL_LOGO = "data:image/png;base64,iVBORw0KGgo="

function sample() {
  const lines = [
    { id: "a", kind: "item" as const, quantity: "2", unitPrice: "180", discount: null, tax: null },
  ]
  const totals = calculateTotals({ currency: "USD", exempt: false, discount: null, lines })
  const raw = {
    version: SENT_INVOICE_VERSION,
    books_id: "3f2b8c1e-1111-4222-8333-944445555666",
    document_id: "3f2b8c1e-aaaa-4bbb-8ccc-9ddddeeeefff",
    type: "invoice",
    currency: "USD",
    number: "INV-0001",
    issue_date: "2026-03-01",
    due_date: null,
    expires_on: null,
    po_number: null,
    discount_type: null,
    discount_value: null,
    is_exempt: false,
    subtotal: totals.subtotal,
    discount_total: totals.discountTotal,
    shipping_total: totals.shippingTotal,
    taxable_total: totals.taxableTotal,
    exempt_total: totals.exemptTotal,
    nontaxable_total: totals.nontaxableTotal,
    tax_total: totals.taxTotal,
    total: totals.total,
    notes: SECRET,
    terms: null,
    organization_snapshot: {
      name: "Acme",
      legal_name: null,
      email: null,
      phone: null,
      website: null,
      tax_id: null,
      tax_country: null,
      address_line1: null,
      address_line2: null,
      city: null,
      state: null,
      postal_code: null,
      country_code: null,
      accent_color: null,
      layout: "classic",
      paper_size: "letter",
    },
    party_snapshot: {
      name: SECRET,
      email: null,
      phone: null,
      tax_id: null,
      contact: null,
      billing_address: null,
      shipping_address: null,
      exemptions: [],
    },
    logo: null,
    lines: totals.lines.map((line, index) => ({
      id: lines[index].id,
      kind: lines[index].kind,
      name: SECRET,
      description: SECRET,
      quantity: lines[index].quantity,
      unit_label: null,
      unit_price: lines[index].unitPrice,
      discount_type: null,
      discount_value: null,
      tax_group_id: null,
      tax_name: null,
      amount: line.amount,
      discount_amount: line.discount,
      document_discount_amount: line.documentDiscount,
      net_amount: line.net,
      tax_amount: line.tax,
      taxes: [],
    })),
  }
  const read = readSentInvoice(raw)
  if (!read.ok) throw new Error("The sample invoice isn't valid.")
  return read.invoice
}

export const invoice = sample()
export const DOC = invoice.document_id

export const toSend: InvoiceToSend = { invoice, client_email: "pay@initech.example", payment_link: null }

export const changed = (changes: Partial<InvoiceToSend["invoice"]>): InvoiceToSend => ({
  ...toSend,
  invoice: { ...invoice, ...changes },
})

// Children first.
export const TABLES = [
  "invoice_emails",
  "sent_logos",
  "invoice_links",
  "events",
  "sent_invoices",
  "cloud_sends",
  "cloud_emails",
  "businesses",
]

export const clearTables = (db: D1Database) => db.batch(TABLES.map((table) => db.prepare(`DELETE FROM ${table}`)))

export async function rows(db: D1Database, table: string, businessId?: string) {
  const all = db.prepare(`SELECT * FROM ${table}${businessId ? " WHERE business_id = ?1" : ""} ORDER BY rowid`)
  return (await (businessId ? all.bind(businessId) : all).all()).results
}

// What was thrown, after checking that nothing of the invoice is in anything that could be logged.
export async function caught(promise: Promise<unknown>) {
  const error = await promise.then(
    () => null,
    (error: Error) => error,
  )
  if (!error) throw new Error("Nothing was thrown.")
  const logged = `${error.message} ${error.stack} ${JSON.stringify(error)} ${String(error.cause)}`
  expect(logged).not.toContain(SECRET)
  return error
}
