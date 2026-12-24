import { balanceDue, paidAmount, totals, type Invoice, type LineItem, type Payment } from "./invoice"

export function csvCell(value: string | number | null) {
  const text = value == null ? "" : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
}

export function csvRow(values: (string | number | null)[]) {
  return values.map(csvCell).join(",")
}

export const itemText = (item: LineItem) => item.description

export function invoicesCsv(
  invoices: Invoice[],
  paymentsFor: (invoiceId: string) => Payment[] = () => [],
) {
  const header = [
    "Number",
    "Status",
    "Client name",
    "Client email",
    "Currency",
    "Issue date",
    "Due date",
    "Items",
    "Subtotal",
    "Discount",
    "Tax rate",
    "Tax",
    "Total",
    "Paid",
    "Balance due",
    "Notes",
  ]
  const round = (value: number) => Math.round(value * 100) / 100
  const rows = invoices.map((invoice) => {
    const money = totals(invoice)
    const payments = paymentsFor(invoice.id)
    return [
      invoice.number,
      invoice.status,
      invoice.toName,
      invoice.toEmail,
      invoice.currency,
      invoice.issueDate,
      invoice.dueDate,
      invoice.items.map(itemText).filter(Boolean).join("; "),
      round(money.subtotal),
      round(money.discount),
      invoice.taxRate,
      round(money.tax),
      round(money.total),
      round(paidAmount(payments)),
      round(balanceDue(invoice, payments)),
      invoice.notes,
    ]
  })
  // A leading BOM keeps Excel from mangling UTF-8 client names.
  return "\uFEFF" + [csvRow(header), ...rows.map(csvRow)].join("\r\n")
}