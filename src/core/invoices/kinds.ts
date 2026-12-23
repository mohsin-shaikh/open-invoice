import type { DocumentType } from "@open-invoice/shared"

// What differs between the documents that share the editor, the issue dialog and the print page.
const KINDS = {
  invoice: { noun: "invoice", name: "Invoice", list: "Invoices", path: "invoices" },
  credit_note: {
    noun: "credit note",
    name: "Credit note",
    list: "Credit notes",
    path: "credit-notes",
  },
  quote: { noun: "quote", name: "Quote", list: "Quotes", path: "quotes" },
  sales_receipt: {
    noun: "sales receipt",
    name: "Sales receipt",
    list: "Sales receipts",
    path: "sales-receipts",
  },
  purchase_order: {
    noun: "purchase order",
    name: "Purchase order",
    list: "Purchase orders",
    path: "purchase-orders",
  },
} satisfies Record<DocumentType, object>

export const kindOf = (type: DocumentType) => KINDS[type]
