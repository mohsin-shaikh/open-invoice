import { formatMoney, minorDigits, type DocumentType } from "@open-invoice/shared"
import type { DocumentDetails, DocumentLine } from "../../db/repos/documents.ts"
import { readableAccent } from "./color.ts"
import type { PaperBusiness, PaperLook, PaperProps } from "./types.ts"

type TypeText = {
  title: string
  to: string
  issued: string
  due: string
  number: string
  po: string
}

const TYPES: Record<DocumentType, TypeText> = {
  invoice: { title: "Invoice", to: "Bill to", issued: "Issued", due: "Due", number: "Invoice number", po: "PO number" },
  quote: { title: "Quote", to: "Prepared for", issued: "Issued", due: "Due", number: "Quote number", po: "PO number" },
  credit_note: { title: "Credit note", to: "Credit to", issued: "Issued", due: "Due", number: "Credit note number", po: "PO number" },
  sales_receipt: { title: "Sales receipt", to: "Sold to", issued: "Date", due: "Due", number: "Receipt number", po: "PO number" },
  purchase_order: { title: "Purchase order", to: "Supplier", issued: "Ordered", due: "Deliver by", number: "Order number", po: "Reference" },
}

export type Row = {
  label: string
  value: string
  note?: string
  /** A part of the tax above it. */
  part?: boolean
  strong?: boolean
}

export type Party = { heading: string; name: string | null; details: string[] }

export type PaperLine = {
  id: string
  name: string
  description: string | null
  untaxed: boolean
  quantity: string
  unit: string | null
  price: string
  discount: string
  amount: string
}

/** A decimal string with at least `min` decimals and every one it has: nothing is rounded. */
function decimalText(value: string, min: number, options: Intl.NumberFormatOptions = {}) {
  const decimals = (value.split(".")[1] ?? "").replace(/0+$/, "").length
  const format = new Intl.NumberFormat("en-US", {
    ...options,
    minimumFractionDigits: min,
    maximumFractionDigits: Math.max(min, decimals),
  })
  return format.format(value as Intl.StringNumericLiteral)
}

export const unitPrice = (value: string, currency: string) =>
  decimalText(value, minorDigits(currency), { style: "currency", currency })

const percent = (value: string) => `${decimalText(value, 0)}%`

export function dateText(value: string) {
  const format = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" })
  return format.format(new Date(`${value}T00:00:00Z`))
}

type AddressParts = {
  line1?: string | null
  line2?: string | null
  city?: string | null
  state?: string | null
  postal_code?: string | null
  country_code?: string | null
}

const present = (values: (string | null | undefined)[]) =>
  values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))

function countryName(code: string) {
  try {
    return new Intl.DisplayNames("en-US", { type: "region" }).of(code) ?? code
  } catch {
    return code
  }
}

function addressLines(address: AddressParts | null | undefined, abroad: boolean) {
  if (!address) return []
  const region = present([address.state, address.postal_code]).join(" ")
  const lines = present([address.line1, address.line2, present([address.city, region]).join(", ")])
  if (abroad && address.country_code) lines.push(countryName(address.country_code))
  return lines
}

const businessAddress = (business: PaperBusiness): AddressParts => ({
  ...business,
  line1: business.address_line1,
  line2: business.address_line2,
})

function taxRows(lines: DocumentLine[], money: (minor: number) => string) {
  type Part = { name: string; rate: string; amount: number }
  const taxes = new Map<string, { name: string | null; parts: Map<string, Part> }>()
  for (const line of lines) {
    if (!line.taxes.length) continue
    const key = line.tax_group_id ?? line.tax_name ?? line.taxes.map((tax) => tax.name).join()
    let tax = taxes.get(key)
    if (!tax) taxes.set(key, (tax = { name: line.tax_name, parts: new Map() }))
    for (const { tax_rate_id, name, rate, amount } of line.taxes) {
      const id = tax_rate_id ?? `${name} ${rate}`
      const part = tax.parts.get(id)
      if (part) part.amount += amount
      else tax.parts.set(id, { name, rate, amount })
    }
  }
  return [...taxes.values()].flatMap(({ name, parts }): Row[] => {
    const all = [...parts.values()]
    const amount = money(all.reduce((sum, part) => sum + part.amount, 0))
    if (all.length === 1) {
      return [{ label: `${name || all[0].name} (${percent(all[0].rate)})`, value: amount }]
    }
    return [
      { label: name || "Tax", value: amount },
      ...all.map((part) => ({
        label: `${part.name} (${percent(part.rate)})`,
        value: money(part.amount),
        part: true,
      })),
    ]
  })
}

function totalRows(
  document: DocumentDetails,
  money: (minor: number) => string,
  method?: string | null,
) {
  const { type, currency, discount_type, discount_value } = document
  const minus = (minor: number) => `−${money(minor)}`
  const rows: Row[] = [{ label: "Subtotal", value: money(document.subtotal) }]
  if (document.discount_total) {
    const rate = discount_type === "percent" && discount_value ? ` (${percent(discount_value)})` : ""
    rows.push({ label: `Discount${rate}`, value: minus(document.discount_total) })
  }
  const mixed = isMixed(document)
  for (const line of document.lines.filter((line) => line.kind === "shipping")) {
    const notes = present([
      line.description,
      line.discount_amount
        ? line.discount_type === "percent" && line.discount_value
          ? `${percent(line.discount_value)} off ${money(line.amount)}`
          : `${money(line.discount_amount)} off ${money(line.amount)}`
        : null,
      mixed && !line.taxes.length ? "Not taxed" : null,
    ])
    rows.push({
      label: line.name.trim() || "Shipping",
      value: money(line.amount - line.discount_amount),
      note: notes.join(" · ") || undefined,
    })
  }
  if (!document.is_exempt) rows.push(...taxRows(document.lines, money))
  const total = type === "credit_note" ? "Credit total" : "Total"
  rows.push({ label: `${total} (${currency})`, value: money(document.total), strong: true })

  if (type === "invoice" || type === "sales_receipt") {
    // A receipt's payment is what it records, not something taken off.
    const paid = type === "invoice" ? minus(document.paid) : money(document.paid)
    const label = type === "sales_receipt" && method ? `Paid with ${method}` : "Amount paid"
    if (document.paid) rows.push({ label, value: paid })
    if (document.credited) rows.push({ label: "Credits", value: minus(document.credited) })
    if (type === "invoice" && document.status !== "void") {
      rows.push({ label: "Balance due", value: money(document.balance), strong: true })
    }
  } else if (type === "credit_note" && document.status !== "void") {
    if (document.credited) rows.push({ label: "Applied", value: minus(document.credited) })
    if (document.paid) rows.push({ label: "Refunded", value: minus(document.paid) })
    if (document.credited || document.paid) {
      rows.push({ label: "Credit remaining", value: money(document.balance), strong: true })
    }
  }
  return rows
}

const isMixed = ({ is_exempt, lines }: DocumentDetails) =>
  !is_exempt && lines.some((line) => line.taxes.length) && lines.some((line) => !line.taxes.length)

/** Everything a document shows. Both layouts draw from this, and only from this. */
export function paperContent({ document, logo, business, client, look, source, method }: PaperProps) {
  const draft = document.status === "draft"
  // The snapshot also carries the look and the logo's ID.
  const snapshot = document.organization_snapshot as
    | (PaperBusiness & PaperLook & { logo_image_id?: string | null })
    | null
  const from = draft ? business : snapshot
  const style: PaperLook = (draft ? look : snapshot) ?? {}
  const to = draft ? client : document.party_snapshot
  const image = !draft && snapshot?.logo_image_id === null ? null : logo || null

  const { currency, type } = document
  const text = TYPES[type]
  const money = (minor: number) => formatMoney(minor, currency)
  const countries = new Set(
    present([from?.country_code, to?.billing_address?.country_code, to?.shipping_address?.country_code])
  )
  const abroad = countries.size > 1

  const name = from?.name.trim() || null
  const legal = from?.legal_name?.trim()
  const address = from ? businessAddress(from) : null
  // A state or country alone says nothing about where the seller is.
  const located = present([address?.line1, address?.line2, address?.city, address?.postal_code])
  const sender = from
    ? present([
        legal !== name ? legal : null,
        ...(located.length ? addressLines(address, abroad) : []),
        from.email,
        from.phone,
        from.website,
        from.ein?.trim() ? `EIN ${from.ein.trim()}` : null,
      ])
    : []

  const toName = to?.name.trim() || (draft ? document.party_name : null)
  const billing = addressLines(to?.billing_address, abroad)
  const shipping = addressLines(to?.shipping_address, abroad)
  const contact = to?.contact
  const recipient: Party | null = to || toName
    ? {
        heading: text.to,
        name: toName,
        details: present([
          contact ? `Attn: ${contact.name}` : null,
          ...billing,
          ...new Set(present([to?.email, contact?.email])),
          ...new Set(present([to?.phone, contact?.phone])),
        ]),
      }
    : null
  // A purchase order's party is the supplier, so their shipping address isn't where goods go.
  const shipTo: Party | null =
    type !== "purchase_order" && shipping.length && shipping.join("\n") !== billing.join("\n")
      ? { heading: "Ship to", name: toName, details: shipping }
      : null

  const facts: Row[] = [{ label: text.number, value: document.number ?? "Draft" }]
  const fact = (label: string, value: string | null, format = (v: string) => v) => {
    if (value?.trim()) facts.push({ label, value: format(value) })
  }
  if (type === "credit_note") fact("Credit for", source ?? null)
  fact(text.issued, document.issue_date, dateText)
  // A credit note asks for nothing, so it falls due on no date.
  if (type !== "credit_note") fact(text.due, document.due_date, dateText)
  fact("Valid until", document.expires_on, dateText)
  fact(text.po, document.po_number)

  const mixed = isMixed(document)
  const lines: PaperLine[] = document.lines
    .filter((line) => line.kind === "item")
    .map((line) => ({
      id: line.id,
      name: line.name,
      description: line.description,
      untaxed: mixed && !line.taxes.length,
      quantity: line.quantity ? decimalText(line.quantity, 0) : "",
      unit: line.unit_label,
      price: line.unit_price ? unitPrice(line.unit_price, currency) : "",
      discount: !line.discount_amount
        ? ""
        : line.discount_type === "percent" && line.discount_value
          ? percent(line.discount_value)
          : `−${money(line.discount_amount)}`,
      amount: money(line.amount - line.discount_amount),
    }))

  let exempt: string[] | null = null
  if (document.is_exempt) {
    const all = to?.exemptions ?? []
    const state = (to?.shipping_address ?? to?.billing_address)?.state
    const local = all.filter((exemption) => exemption.state === state)
    exempt = (local.length ? local : all).map(({ state, certificate_number, expires_on }) =>
      present([
        certificate_number ? `Certificate ${certificate_number} (${state})` : `Exempt in ${state}`,
        expires_on ? `expires ${dateText(expires_on)}` : null,
      ]).join(", ")
    )
  }

  const title = text.title
  return {
    title,
    accessibleName: document.number ? `${title} ${document.number}` : `Draft ${title.toLowerCase()}`,
    layout: style.layout === "modern" ? ("modern" as const) : ("classic" as const),
    size: style.paper_size === "a4" ? ("a4" as const) : ("letter" as const),
    accent: readableAccent(style.accent_color),
    voided: document.status === "void",
    logo: image,
    name,
    // A logo alone doesn't name the seller; without one the name is already set as the brand.
    seller: image ? name : null,
    sender,
    recipient,
    shipTo,
    facts,
    lines,
    discounted: lines.some((line) => line.discount),
    totals: totalRows(document, money, method),
    exempt,
    notes: document.notes?.trim() || null,
    terms: document.terms?.trim() || null,
  }
}

export type PaperContent = ReturnType<typeof paperContent>
