import { minorToDecimal } from "@open-invoice/shared"
import type { DocumentDetails } from "../../db/repos/documents"
import { toCsv } from "../csv"
import { documentState } from "../documentStates"

export { csvCell, download } from "../csv"

const HEADER = [
  "Number",
  "Status",
  "Client",
  "Client email",
  "Currency",
  "Issue date",
  "Due date",
  "PO number",
  "Items",
  "Subtotal",
  "Discount",
  "Shipping",
  "Taxes",
  "Tax",
  "Total",
  "Paid",
  "Credited",
  "Balance due",
  "Notes",
]

export function invoicesCsv(invoices: readonly DocumentDetails[]) {
  const rows = invoices.map((invoice) => {
    const money = (minor: number) => minorToDecimal(minor, invoice.currency)
    const taxes = new Set(invoice.lines.flatMap((line) => line.tax_name ?? []))
    return [
      invoice.number ?? "",
      documentState(invoice.state).label,
      invoice.party_name ?? "",
      invoice.party_snapshot?.email ?? "",
      invoice.currency,
      invoice.issue_date ?? "",
      invoice.due_date ?? "",
      invoice.po_number ?? "",
      invoice.lines
        .filter((line) => line.kind === "item" && line.name)
        .map((line) => line.name)
        .join("; "),
      money(invoice.subtotal),
      money(invoice.discount_total),
      money(invoice.shipping_total),
      [...taxes].join("; "),
      money(invoice.tax_total),
      money(invoice.total),
      money(invoice.paid),
      money(invoice.credited),
      money(invoice.status === "void" ? 0 : invoice.balance),
      invoice.notes ?? "",
    ]
  })
  return toCsv([HEADER, ...rows])
}
