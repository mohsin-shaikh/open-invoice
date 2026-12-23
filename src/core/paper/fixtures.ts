// Sample documents for tests and for looking at the paper. Totals come from the real calculation.
import { calculateTotals, type Discount, type DocumentType, type Tax } from "@open-invoice/shared"
import type { DocumentDetails } from "../../db/repos/documents.ts"
import type { PaperBusiness, PaperClient, PaperLook, PaperProps } from "./types.ts"

export const business: PaperBusiness = {
  name: "Harbor & Pine Studio",
  legal_name: "Harbor and Pine LLC",
  email: "billing@harborpine.example",
  phone: "(503) 555-0142",
  website: "harborpine.example",
  tax_id: "12-3456789",
  tax_country: "US",
  address_line1: "418 Alder Street",
  address_line2: "Suite 200",
  city: "Portland",
  state: "OR",
  postal_code: "97204",
  country_code: "US",
}

const address = (line1: string, city: string, state: string, postal_code: string, country_code = "US") => ({
  line1,
  line2: null,
  city,
  state,
  postal_code,
  country_code,
})

export const client: PaperClient = {
  name: "Globex Corporation",
  email: "ap@globex.example",
  phone: "(512) 555-0199",
  tax_id: null,
  contact: { name: "Dana Reyes", email: "dana@globex.example", phone: null, role: "Accounts" },
  billing_address: address("900 Congress Ave", "Austin", "TX", "78701"),
  shipping_address: address("77 Warehouse Road", "Round Rock", "TX", "78664"),
  exemptions: [],
}

const salesTax: Tax = { id: "tx", name: "Sales tax", parts: [{ id: "tx-s", name: "Texas", rate: "8.25" }] }

export const threePartTax: Tax = {
  id: "austin",
  name: "Austin sales tax",
  parts: [
    { id: "a-state", name: "Texas", rate: "6.25" },
    { id: "a-county", name: "Travis County", rate: "1" },
    { id: "a-city", name: "City of Austin", rate: "1" },
  ],
}

type FixtureLine = {
  name: string
  description?: string
  quantity?: string
  unit?: string
  price: string
  discount?: Discount
  tax?: Tax | null
  kind?: "item" | "shipping"
}

type Fixture = {
  type?: DocumentType
  status?: DocumentDetails["status"]
  number?: string | null
  currency?: string
  lines: FixtureLine[]
  discount?: Discount
  exempt?: boolean
  paid?: number
  credited?: number
  po?: string
  notes?: string
  terms?: string
  due?: string | null
  expires?: string
  business?: PaperBusiness
  client?: PaperClient
  look?: PaperLook
}

export function documentOf(fixture: Fixture): DocumentDetails {
  const {
    type = "invoice",
    status = "issued",
    currency = "USD",
    exempt = false,
    paid = 0,
    credited = 0,
    discount = null,
  } = fixture
  const draft = status === "draft"
  const inputs = fixture.lines.map((line, i) => ({
    id: `line-${i}`,
    kind: line.kind ?? ("item" as const),
    quantity: line.quantity ?? "1",
    unitPrice: line.price,
    discount: line.discount ?? null,
    tax: line.tax ?? null,
  }))
  const totals = calculateTotals({ currency, exempt, discount, lines: inputs })
  const lines = totals.lines.map((line, i) => {
    const { name, description, unit, tax } = fixture.lines[i]
    return {
      id: line.id,
      sort_order: i,
      kind: inputs[i].kind,
      item_id: null,
      name,
      description: description ?? null,
      quantity: inputs[i].quantity,
      unit_label: unit ?? null,
      unit_price: inputs[i].unitPrice,
      discount_type: inputs[i].discount?.type ?? null,
      discount_value: inputs[i].discount?.value ?? null,
      tax_group_id: tax?.id ?? null,
      tax_name: tax?.name ?? null,
      amount: line.amount,
      discount_amount: line.discount,
      document_discount_amount: line.documentDiscount,
      net_amount: line.net,
      tax_amount: line.tax,
      taxes: line.taxParts.map((part) => {
        const rate = tax!.parts.find(({ id }) => id === part.partId)!
        return {
          tax_rate_id: rate.id,
          name: rate.name,
          jurisdiction: "other" as const,
          rate: rate.rate,
          taxable_amount: part.taxable,
          exempt_amount: part.exempt,
          amount: part.amount,
        }
      }),
    }
  })
  const number = draft ? null : (fixture.number ?? "INV-0042")
  const toClient = fixture.client ?? client
  return {
    id: "document",
    type,
    status,
    number,
    party_id: "party",
    party_name: toClient.name,
    source_document_id: null,
    issue_date: "2026-12-01",
    due_date: fixture.due === undefined ? "2026-12-31" : fixture.due,
    expires_on: fixture.expires ?? null,
    currency,
    exchange_rate: "1",
    po_number: fixture.po ?? null,
    discount_type: discount?.type ?? null,
    discount_value: discount?.value ?? null,
    is_exempt: exempt,
    organization_snapshot: draft ? null : { ...(fixture.business ?? business), ...fixture.look },
    party_snapshot: draft ? null : toClient,
    notes: fixture.notes ?? null,
    terms: fixture.terms ?? null,
    subtotal: totals.subtotal,
    discount_total: totals.discountTotal,
    shipping_total: totals.shippingTotal,
    taxable_total: totals.taxableTotal,
    exempt_total: totals.exemptTotal,
    nontaxable_total: totals.nontaxableTotal,
    tax_total: totals.taxTotal,
    total: totals.total,
    state: status,
    paid,
    credited,
    balance: status === "void" ? 0 : totals.total - paid - credited,
    lines,
  } as DocumentDetails
}

const logo = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="56"><rect width="56" height="56" fill="#245c4f"/><text x="68" y="36" font-family="sans-serif" font-size="22" fill="#222">Harbor Pine</text></svg>'
)}`

const long = "Consolidated Intercontinental Manufacturing, Distribution and Professional Services Holdings"

export const fixtures: Record<string, PaperProps> = {
  short: {
    document: documentOf({
      lines: [
        { name: "Brand design", quantity: "12", unit: "hours", price: "140", tax: salesTax },
        { name: "Domain registration", price: "18", description: "One year" },
      ],
      notes: "Thank you for your business.",
      terms: "Payment is due within 30 days.\nChecks payable to Harbor and Pine LLC.",
      po: "PO-7781",
      look: { accent_color: "#245c4f" },
    }),
    logo,
  },
  sixtyLines: {
    document: documentOf({
      number: "INV-0060",
      lines: Array.from({ length: 60 }, (_, i) => ({
        name: `Line ${i + 1}: site visit`,
        description: i % 4 === 0 ? "Includes travel, setup and a written summary of what was found." : undefined,
        quantity: "1.5",
        unit: "hr",
        price: "95",
        tax: threePartTax,
      })),
      notes: Array.from({ length: 4 }, (_, i) => `Note ${i + 1}: work was completed as scheduled.`).join("\n"),
      terms: "Net 30.",
      look: { accent_color: "#ffd400" },
    }),
  },
  longNames: {
    document: documentOf({
      number: "INV-2026-000000000000123456",
      po: "PURCHASEORDERREFERENCE-0000000000000000000000000000000000000000001",
      business: {
        ...business,
        name: `${long} of the Pacific Northwest Incorporated`,
        legal_name: null,
        email: "accounts.receivable.department.northwest.region@consolidated-intercontinental-manufacturing.example",
        address_line1: "Building 14, Floor 7, 123456 North Martin Luther King Junior Boulevard Extension East",
      },
      client: {
        ...client,
        name: long.replace("Consolidated", "Amalgamated"),
        billing_address: address(
          "Attention Central Accounts Processing, 99887766 Southwest Old Scholls Ferry Road Annex",
          "Rancho Santa Margarita",
          "CA",
          "92688-1234"
        ),
        shipping_address: address("Unit 5, Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch", "Anglesey", "", "LL61 5UJ", "GB"),
      },
      lines: [
        {
          name: "Supercalifragilisticexpialidocious_part_number_AB1234567890CDEFGHIJ1234567890KLMNOPQRSTUVWXYZ",
          description: `${long}. `.repeat(3),
          quantity: "1234567.125",
          unit: "cubic yards",
          price: "0.000125",
          discount: { type: "percent", value: "12.5" },
          tax: salesTax,
        },
        { name: "Large order", quantity: "1000", price: "987654.321", tax: salesTax },
      ],
    }),
  },
  threePartTax: {
    document: documentOf({
      lines: [
        { name: "Chairs", quantity: "8", price: "189.99", tax: threePartTax },
        { name: "Desks", quantity: "3", price: "649", tax: threePartTax },
        { kind: "shipping", name: "Freight", price: "85", tax: threePartTax },
      ],
      look: { accent_color: "#8a1c5c" },
    }),
  },
  exempt: {
    document: documentOf({
      exempt: true,
      client: {
        ...client,
        exemptions: [{ state: "TX", certificate_number: "TX-EX-55102", expires_on: "2028-06-30" }],
      },
      lines: [{ name: "Catering", quantity: "40", unit: "plates", price: "22.50", tax: threePartTax }],
    }),
  },
  yen: {
    document: documentOf({
      currency: "JPY",
      client: {
        ...client,
        name: "株式会社サンプル",
        contact: null,
        billing_address: address("千代田区丸の内1-1", "東京都", "", "100-0005", "JP"),
        shipping_address: null,
      },
      lines: [
        { name: "翻訳 Translation", quantity: "3500", unit: "words", price: "12.5", tax: salesTax },
        { name: "Layout", price: "48000", tax: salesTax },
      ],
    }),
  },
  discounts: {
    document: documentOf({
      discount: { type: "percent", value: "10" },
      lines: [
        { name: "Workshop", quantity: "2", price: "900", discount: { type: "fixed", value: "150" }, tax: salesTax },
        { name: "Materials", quantity: "20", price: "12", discount: { type: "percent", value: "25" }, tax: salesTax },
        { name: "Venue", price: "300" },
        { kind: "shipping", name: "Shipping", price: "40", discount: { type: "percent", value: "50" } },
      ],
      look: { accent_color: "#ffffff", paper_size: "a4" },
    }),
  },
  partlyPaid: {
    document: documentOf({
      paid: 50000,
      credited: 2500,
      lines: [{ name: "Retainer", price: "1800" }],
    }),
  },
  void: {
    document: documentOf({
      status: "void",
      lines: [{ name: "Consulting", quantity: "5", price: "150", tax: salesTax }],
    }),
  },
  draft: {
    document: documentOf({
      status: "draft",
      due: null,
      lines: [{ name: "Retainer", price: "1800", tax: salesTax }],
    }),
    business,
    client,
    look: { accent_color: "#00a3ff" },
  },
  quote: {
    document: documentOf({
      type: "quote",
      number: "QUO-0007",
      due: null,
      expires: "2027-01-15",
      lines: [{ name: "Kitchen remodel", price: "12400", tax: salesTax }],
    }),
  },
  creditNote: {
    document: documentOf({
      type: "credit_note",
      number: "CN-0003",
      due: null,
      credited: 5000,
      lines: [{ name: "Returned lamp", quantity: "2", price: "64", tax: salesTax }],
    }),
  },
  salesReceipt: {
    document: documentOf({
      type: "sales_receipt",
      number: "SR-0011",
      due: null,
      paid: 3248,
      lines: [{ name: "Print, framed", price: "30", tax: salesTax }],
    }),
  },
  purchaseOrder: {
    document: documentOf({
      type: "purchase_order",
      number: "PO-0004",
      lines: [{ name: "Oak boards", quantity: "40", unit: "bd ft", price: "7.85" }],
    }),
  },
}
