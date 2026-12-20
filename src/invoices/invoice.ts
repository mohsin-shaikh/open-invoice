export type LineItem = {
  id: string
  description: string
  quantity: number | null
  rate: number | null
}

export const invoiceStatuses = [
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Sent" },
  { value: "paid", label: "Paid" },
] as const

export type InvoiceStatus = (typeof invoiceStatuses)[number]["value"]

export function invoiceStatus(value: unknown): InvoiceStatus {
  return value === "sent" || value === "paid" ? value : "draft"
}

export function statusLabel(status: InvoiceStatus) {
  return invoiceStatuses.find((option) => option.value === status)?.label ?? "Draft"
}

export type Invoice = {
  id: string
  clientId: string | null
  number: string
  issueDate: string | null
  dueDate: string | null
  currency: string
  status: InvoiceStatus
  fromName: string
  fromEmail: string
  fromAddress: string
  toName: string
  toEmail: string
  toAddress: string
  items: LineItem[]
  taxRate: number | null
  discount: number | null
  notes: string
}

export const currencies = [
  { value: "USD", label: "US dollar (USD)" },
  { value: "EUR", label: "Euro (EUR)" },
  { value: "GBP", label: "British pound (GBP)" },
  { value: "INR", label: "Indian rupee (INR)" },
  { value: "JPY", label: "Japanese yen (JPY)" },
  { value: "CAD", label: "Canadian dollar (CAD)" },
  { value: "AUD", label: "Australian dollar (AUD)" },
]

export function newItem(): LineItem {
  return { id: crypto.randomUUID(), description: "", quantity: 1, rate: 0 }
}

function isoDate(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)
}

export function blankInvoice(start: Partial<Invoice> = {}, today = new Date()): Invoice {
  const due = new Date(today)
  due.setDate(due.getDate() + 30)
  return {
    id: crypto.randomUUID(),
    clientId: null,
    number: "INV-0001",
    issueDate: isoDate(today),
    dueDate: isoDate(due),
    currency: "USD",
    status: "draft",
    fromName: "",
    fromEmail: "",
    fromAddress: "",
    toName: "",
    toEmail: "",
    toAddress: "",
    items: [newItem()],
    taxRate: 0,
    discount: 0,
    notes: "",
    ...start,
  }
}

export function nextNumber(numbers: string[]) {
  let last = { prefix: "INV-", value: 0, width: 4 }
  for (const number of numbers) {
    const match = /^(.*?)(\d+)$/.exec(number)
    if (match && Number(match[2]) >= last.value) {
      last = { prefix: match[1], value: Number(match[2]), width: match[2].length }
    }
  }
  return last.prefix + String(last.value + 1).padStart(last.width, "0")
}

export function lineAmount(item: LineItem) {
  return (item.quantity ?? 0) * (item.rate ?? 0)
}

export function totals(invoice: Invoice) {
  const subtotal = invoice.items.reduce((sum, item) => sum + lineAmount(item), 0)
  const discount = Math.min(invoice.discount ?? 0, subtotal)
  const taxable = subtotal - discount
  const tax = taxable * (invoice.taxRate ?? 0)
  return { subtotal, discount, tax, total: taxable + tax }
}

export function formatMoney(value: number, currency: string) {
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(value)
}

export function formatCompactMoney(value: number, currency: string) {
  return new Intl.NumberFormat(undefined, {
    style: "currency",
    currency,
    notation: "compact",
    maximumFractionDigits: value < 1000 ? 0 : 1,
  }).format(value)
}

export function formatDate(iso: string | null) {
  if (!iso) return "—"
  const [year, month, day] = iso.split("-").map(Number)
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(
    new Date(year, month - 1, day),
  )
}

const storageKey = "invoice-builder:draft"

export function takeLocalDraft(): Invoice | null {
  try {
    const saved = localStorage.getItem(storageKey)
    if (saved) return { ...blankInvoice(), ...JSON.parse(saved) }
  } catch {
    // A corrupt or blocked draft is skipped.
  }
  return null
}

export function forgetLocalDraft() {
  localStorage.removeItem(storageKey)
}
