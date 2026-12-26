import {
  findCountryPack,
  imageType,
  readSentInvoice,
  SENT_INVOICE_VERSION,
  type SentAddress,
  type SentClient,
  type SentInvoice,
} from "@open-invoice/shared"
import type { Database } from "sql.js"
import { organizationId } from "./common.ts"
import { getDocument, type PartySnapshot } from "./documents.ts"
import { getImage } from "./settings.ts"

// Every field that goes is named here. Never spread a record: a new column must not leave by accident.

const some = (value: string | null | undefined) => value || null
const filled = (value: string | null | undefined) => (value?.trim() ? value : null)

const address = (found: PartySnapshot["billing_address"]): SentAddress | null =>
  found && {
    line1: some(found.line1),
    line2: some(found.line2),
    city: some(found.city),
    state: some(found.state),
    postal_code: some(found.postal_code),
    country_code: some(found.country_code),
  }

// The certificates the paper prints: those for where the goods go, or all if none is for there.
function printedExemptions({ shipping_address, billing_address, exemptions }: PartySnapshot) {
  const state = (shipping_address ?? billing_address)?.state
  const local = exemptions.filter((exemption) => exemption.state === state)
  return (local.length ? local : exemptions).map((exemption) => ({
    state: exemption.state,
    certificate_number: some(exemption.certificate_number),
    expires_on: some(exemption.expires_on),
  }))
}

function sentClient(client: PartySnapshot, taxCountry: string | null, exempt: boolean): SentClient {
  const { contact } = client
  const printsTaxId = findCountryPack(taxCountry)?.prints_client_tax_id
  return {
    name: client.name,
    email: some(client.email),
    phone: some(client.phone),
    tax_id: printsTaxId ? filled(client.tax_id?.trim()) : null,
    contact: contact ? { name: contact.name, email: some(contact.email), phone: some(contact.phone) } : null,
    billing_address: address(client.billing_address),
    shipping_address: address(client.shipping_address),
    exemptions: exempt ? printedExemptions(client) : [],
  }
}

// A file named .png can hold a JPEG. Browsers show it all the same, so it goes under its real kind.
function sentLogo(data: string | null) {
  const base64 = data && /^data:image\/(?:png|jpeg|webp);base64,(.*)$/.exec(data)?.[1]
  const type = base64 ? imageType(base64) : null
  return type ? `data:image/${type};base64,${base64}` : data
}

/** The books' own IDs of taxes and rates stay home: these number them for one invoice. */
function numbered(prefix: string) {
  const ids = new Map<string, string>()
  return (id: string | null) => {
    if (id === null) return null
    if (!ids.has(id)) ids.set(id, `${prefix}${ids.size + 1}`)
    return ids.get(id)!
  }
}

/** An issued invoice as it's sent. Throws, saying why, for anything that can't be. */
export function sentInvoice(db: Database, documentId: string): SentInvoice {
  const document = getDocument(db, documentId)
  if (!document) throw new Error("There is no such invoice")
  if (document.type !== "invoice") throw new Error("Only an invoice can be sent")
  if (document.status !== "issued") throw new Error(`A ${document.status} invoice can't be sent`)
  if (document.currency !== "USD") throw new Error("Only an invoice in US dollars can be sent")
  const business = document.organization_snapshot
  const client = document.party_snapshot
  if (!business || !client) throw new Error("This invoice doesn't say who it's from and to")

  const group = numbered("g")
  const rate = numbered("r")
  const result = readSentInvoice({
    version: SENT_INVOICE_VERSION,
    books_id: organizationId(db),
    document_id: document.id,
    type: document.type,
    currency: document.currency,
    number: document.number,
    issue_date: document.issue_date,
    due_date: some(document.due_date),
    expires_on: some(document.expires_on),
    po_number: filled(document.po_number),
    discount_type: document.discount_type,
    discount_value: some(document.discount_value),
    is_exempt: document.is_exempt,
    subtotal: document.subtotal,
    discount_total: document.discount_total,
    shipping_total: document.shipping_total,
    taxable_total: document.taxable_total,
    exempt_total: document.exempt_total,
    nontaxable_total: document.nontaxable_total,
    tax_total: document.tax_total,
    total: document.total,
    notes: filled(document.notes),
    terms: filled(document.terms),
    organization_snapshot: {
      name: business.name,
      legal_name: some(business.legal_name),
      email: some(business.email),
      phone: some(business.phone),
      website: some(business.website),
      tax_id: filled(business.tax_id),
      tax_country: some(business.tax_country),
      address_line1: some(business.address_line1),
      address_line2: some(business.address_line2),
      city: some(business.city),
      state: some(business.state),
      postal_code: some(business.postal_code),
      country_code: some(business.country_code),
      // Anything else draws as the default, as the paper does it.
      accent_color: /^#[0-9a-f]{6}$/i.test(business.accent_color ?? "") ? business.accent_color : null,
      layout: business.layout === "modern" ? "modern" : "classic",
      paper_size: business.paper_size === "a4" ? "a4" : "letter",
    },
    party_snapshot: sentClient(client, business.tax_country, document.is_exempt),
    logo: sentLogo(business.logo_image_id ? getImage(db, business.logo_image_id) : null),
    lines: document.lines.map((line) => ({
      id: line.id,
      kind: line.kind,
      name: line.name,
      description: some(line.description),
      quantity: line.quantity,
      // A shipping line prints no unit.
      unit_label: line.kind === "item" ? some(line.unit_label) : null,
      unit_price: line.unit_price,
      discount_type: line.discount_type,
      discount_value: some(line.discount_value),
      tax_group_id: line.taxes.length ? group(line.tax_group_id) : null,
      tax_name: line.taxes.length ? line.tax_name : null,
      amount: line.amount,
      discount_amount: line.discount_amount,
      document_discount_amount: line.document_discount_amount,
      net_amount: line.net_amount,
      tax_amount: line.tax_amount,
      taxes: line.taxes.map((tax) => ({
        tax_rate_id: rate(tax.tax_rate_id),
        name: tax.name,
        rate: tax.rate,
        taxable_amount: tax.taxable_amount,
        exempt_amount: tax.exempt_amount,
        amount: tax.amount,
      })),
    })),
  })
  if (result.ok) return result.invoice
  const problem = result.reason === "invalid" ? result.problem : "its version is wrong"
  throw new Error(`This invoice can't be sent: ${problem}`)
}
