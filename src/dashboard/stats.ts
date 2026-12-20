import {
  balanceDue,
  settled,
  totals,
  type Invoice,
  type Payment,
} from "../invoices/invoice"

export type Month = { key: string; label: string; total: number; count: number }

const monthKey = (iso: string) => iso.slice(0, 7)

function shiftMonth(key: string, by: number) {
  const [year, month] = key.split("-").map(Number)
  const date = new Date(year, month - 1 + by, 1)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`
}

export const isoDay = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`

export function currenciesByUse(invoices: Invoice[]) {
  const counts = new Map<string, number>()
  for (const invoice of invoices)
    counts.set(invoice.currency, (counts.get(invoice.currency) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([code]) => code)
}

export function monthlyTotals(invoices: Invoice[], today: Date, months = 12): Month[] {
  const last = monthKey(isoDay(today))
  const keys = Array.from({ length: months }, (_, index) => shiftMonth(last, index - months + 1))
  const byKey = new Map(keys.map((key) => [key, { total: 0, count: 0 }]))
  for (const invoice of invoices) {
    const slot = invoice.issueDate && byKey.get(monthKey(invoice.issueDate))
    if (!slot) continue
    slot.total += totals(invoice).total
    slot.count++
  }
  return keys.map((key) => {
    const [year, month] = key.split("-").map(Number)
    return {
      key,
      label: new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" }).format(
        new Date(year, month - 1, 1),
      ),
      ...byKey.get(key)!,
    }
  })
}

export function topClients(invoices: Invoice[], limit = 5) {
  const byClient = new Map<string, { name: string; total: number; count: number }>()
  for (const invoice of invoices) {
    const name = invoice.toName.trim()
    if (!name) continue
    const key = invoice.clientId ?? `name:${name.toLowerCase()}`
    const entry = byClient.get(key) ?? { name, total: 0, count: 0 }
    entry.total += totals(invoice).total
    entry.count++
    byClient.set(key, entry)
  }
  return [...byClient.values()].sort((a, b) => b.total - a.total).slice(0, limit)
}

export function summary(invoices: Invoice[], today: Date) {
  const day = isoDay(today)
  const thisMonth = monthKey(day)
  const thisYear = day.slice(0, 4)
  const sum = (list: Invoice[]) => list.reduce((total, invoice) => total + totals(invoice).total, 0)
  const issuedIn = (prefix: string) =>
    invoices.filter((invoice) => invoice.issueDate?.startsWith(prefix))
  return {
    count: invoices.length,
    total: sum(invoices),
    year: sum(issuedIn(thisYear)),
    month: sum(issuedIn(thisMonth)),
    average: invoices.length ? sum(invoices) / invoices.length : 0,
  }
}

export type Overdue = { count: number; total: number }

// Unpaid means balance due above zero, so partly paid invoices count for what is left.
export function outstanding(invoice: Invoice, payments: Payment[] = []) {
  return invoice.status !== "draft" && !settled(invoice, payments)
}

export function overdue(
  invoices: Invoice[],
  today: Date,
  paymentsFor: (invoiceId: string) => Payment[] = () => [],
): Overdue {
  const day = isoDay(today)
  const late = invoices.filter(
    (invoice) => outstanding(invoice, paymentsFor(invoice.id)) && invoice.dueDate !== null && invoice.dueDate < day,
  )
  return {
    count: late.length,
    total: late.reduce(
      (sum, invoice) => sum + balanceDue(invoice, paymentsFor(invoice.id)),
      0,
    ),
  }
}

export function upcomingDue(
  invoices: Invoice[],
  today: Date,
  limit = 5,
  paymentsFor: (invoiceId: string) => Payment[] = () => [],
) {
  const day = isoDay(today)
  return invoices
    .filter(
      (invoice) =>
        outstanding(invoice, paymentsFor(invoice.id)) && invoice.dueDate && invoice.dueDate >= day,
    )
    .sort((a, b) => a.dueDate!.localeCompare(b.dueDate!))
    .slice(0, limit)
}

export function niceMax(value: number) {
  if (value <= 0) return 1
  const power = 10 ** Math.floor(Math.log10(value))
  const step = [1, 2, 2.5, 5, 10].find((candidate) => candidate * power >= value)!
  return step * power
}
