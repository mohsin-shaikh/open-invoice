// Sales receipts: goods sold and paid for on the spot, and given back.
import type { Database } from "sql.js"
import { transaction } from "../query.ts"
import { check, find, isDate } from "./common.ts"
import {
  blankDraft,
  issueAnyDocument,
  voidAnyDocument,
  type DocumentDraft,
} from "./documents.ts"
import { payReceipt, recordRefund, reverseReceiptPayment } from "./payments.ts"
import { getSetting } from "./settings.ts"
import { suggestReceiptTax } from "./taxes.ts"

export type ReceiptPayment = { method: string | null; reference?: string | null }

export type ReturnInput = {
  restock: boolean
  refund: ReceiptPayment & { paid_on: string }
}

/** A new sales receipt with one empty line, for a customer or nobody in particular. Not saved. */
export function newReceipt(
  db: Database,
  { party_id = null, today }: { party_id?: string | null; today: string }
): DocumentDraft {
  const blank = blankDraft(db, party_id)
  blank.lines[0].tax_group_id = suggestReceiptTax(db, blank.party_id)?.id ?? null
  return {
    type: "sales_receipt",
    ...blank,
    issue_date: today,
    notes: getSetting(db, "notes") || null,
  }
}

function requireReceipt(db: Database, id: string) {
  const found = find(db, "documents", id)
  if (!found) throw new Error(`No document ${id}`)
  if (found.type !== "sales_receipt") check([{ field: "id", message: "isn't a sales receipt" }])
}

/** Issues a receipt and takes its payment, all or nothing. Returns its number. */
export function issueReceipt(db: Database, id: string, payment: ReceiptPayment, actor = "local"): string {
  return transaction(db, () => {
    requireReceipt(db, id)
    const number = issueAnyDocument(db, id, false, actor)
    if (Number(find(db, "documents", id)!.total) > 0) payReceipt(db, id, payment, actor)
    return number
  })
}

/** Voids a receipt: its payment is reversed and its stock put back. */
export function voidReceipt(db: Database, id: string, actor = "local") {
  transaction(db, () => {
    requireReceipt(db, id)
    // Rolled back if the receipt can't be voided.
    reverseReceiptPayment(db, id, actor)
    voidAnyDocument(db, id, actor)
  })
}

/** Issues a receipt's credit note and refunds it in full. Returns its number. */
export function issueReturn(db: Database, id: string, { restock, refund }: ReturnInput, actor = "local"): string {
  return transaction(db, () => {
    const note = find(db, "documents", id)
    if (!note) throw new Error(`No document ${id}`)
    const source = note.source_document_id ? find(db, "documents", String(note.source_document_id)) : undefined
    if (note.type !== "credit_note" || source?.type !== "sales_receipt") {
      check([{ field: "id", message: "isn't a sales receipt's credit note" }])
    }
    if (!isDate(refund.paid_on)) check([{ field: "refund.paid_on", message: "must be a date" }])
    const number = issueAnyDocument(db, id, restock, actor)
    const amount = Number(find(db, "documents", id)!.total)
    if (amount > 0) {
      const { method, reference, paid_on } = refund
      recordRefund(db, { source: { kind: "credit_note", id }, amount, paid_on, method, reference }, actor)
    }
    return number
  })
}
