import type { Invoice, InvoiceStatus } from "./invoice"
import { blankInvoice, nextNumber } from "./invoice"

export function copyInvoice(source: Invoice, numbers: string[], today = new Date()): Invoice {
  // Dates are recomputed from `today`; content is copied verbatim.
  const copy = blankInvoice(
    {
      clientId: source.clientId,
      number: nextNumber(numbers),
      currency: source.currency,
      status: "draft" satisfies InvoiceStatus,
      fromName: source.fromName,
      fromEmail: source.fromEmail,
      fromAddress: source.fromAddress,
      toName: source.toName,
      toEmail: source.toEmail,
      toAddress: source.toAddress,
      items: source.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
      taxRate: source.taxRate,
      discount: source.discount,
      notes: source.notes,
    },
    today,
  )
  return copy
}