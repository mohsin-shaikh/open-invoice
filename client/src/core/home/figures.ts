import { divideRounded } from "@open-invoice/shared"
import type { DocumentListItem } from "../../db/repos/documents"

const total = (invoices: DocumentListItem[]) =>
  invoices.reduce((sum, invoice) => sum + invoice.total, 0)

/** Sums of the issued invoices in one currency's list. */
export function invoicedTotals(invoices: DocumentListItem[], today: string) {
  const issued = invoices.filter((invoice) => invoice.status === "issued")
  const since = (prefix: string) =>
    total(issued.filter((invoice) => invoice.issue_date?.startsWith(prefix)))
  const all = total(issued)
  return {
    all,
    month: since(today.slice(0, 7)),
    year: since(today.slice(0, 4)),
    count: issued.length,
    average: issued.length ? Number(divideRounded(BigInt(all), BigInt(issued.length))) : 0,
  }
}

/** Unpaid invoices not yet late, the soonest first. */
export const upcoming = (invoices: DocumentListItem[], today: string, limit = 5) =>
  invoices
    .filter(
      (invoice) =>
        invoice.status === "issued" &&
        invoice.balance > 0 &&
        invoice.due_date !== null &&
        invoice.due_date >= today,
    )
    .sort((a, b) => a.due_date!.localeCompare(b.due_date!))
    .slice(0, limit)
