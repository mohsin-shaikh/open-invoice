export type LineItem = {
  id: string
  description: string
  quantity: number | null
  rate: number | null
}

export type Payment = {
  id: string
  paidOn: string
  amount: number
  method: string
  note: string
}

export const paymentMethods = [
  { value: "bank_transfer", label: "Bank transfer" },
  { value: "card", label: "Card" },
  { value: "cash", label: "Cash" },
  { value: "check", label: "Check" },
  { value: "other", label: "Other" },
] as const

export function paymentMethodLabel(method: string) {
  return paymentMethods.find((option) => option.value === method)?.label ?? "Other"
}

export const invoiceStatuses = [
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Sent" },
  { value: "paid", label: "Paid" },
] as const

export type InvoiceStatus = (typeof invoiceStatuses)[number]["value"]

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

export function blankPayment(start: Partial<Payment> = {}, today = new Date()): Payment {
  return {
    id: crypto.randomUUID(),
    paidOn: isoDate(today),
    amount: 0,
    method: "bank_transfer",
    note: "",
    ...start,
  }
}

export function totals(invoice: Invoice) {
  const subtotal = invoice.items.reduce((sum, item) => sum + lineAmount(item), 0)
  const discount = Math.min(invoice.discount ?? 0, subtotal)
  const taxable = subtotal - discount
  const tax = taxable * (invoice.taxRate ?? 0)
  return { subtotal, discount, tax, total: taxable + tax }
}

function minorDigits(currency: string) {
  try {
    const format = new Intl.NumberFormat("en", { style: "currency", currency })
    return format.resolvedOptions().maximumFractionDigits ?? 2
  } catch {
    return 2
  }
}

// An amount in its currency's smallest unit (cents for USD, yen for JPY), as the database keeps it.
// toPrecision drops binary noise first, so 1.005 rounds to 1.01 as formatMoney shows it.
export function toMinor(value: number, currency: string) {
  return Math.round(Number((value * 10 ** minorDigits(currency)).toPrecision(15))) || 0
}

export function fromMinor(value: number, currency: string) {
  return value / 10 ** minorDigits(currency)
}

// What the client still owes: the grand total minus payments recorded, floored at zero.
// Drafts are not billable yet, so they never count as paid.
export function paidAmount(payments: Payment[]) {
  return payments.reduce((sum, payment) => sum + payment.amount, 0)
}

export function balanceDue(invoice: Invoice, payments: Payment[] = []) {
  if (invoice.status === "draft") return totals(invoice).total
  // Whole cents, so paying the 33.33 shown for a total of 33.333 settles the invoice.
  const { currency } = invoice
  const due = toMinor(totals(invoice).total, currency) - toMinor(paidAmount(payments), currency)
  return Math.max(0, fromMinor(due, currency))
}

// "paid" means settled in full once payments exist; a partly paid invoice stays "sent".
export function settled(invoice: Invoice, payments: Payment[] = []) {
  return invoice.status === "paid" || (payments.length > 0 && balanceDue(invoice, payments) === 0)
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

export function isoDay(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)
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
