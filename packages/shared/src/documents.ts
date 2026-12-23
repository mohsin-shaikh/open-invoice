export const DOCUMENT_TYPES = [
  "invoice",
  "quote",
  "credit_note",
  "sales_receipt",
  "purchase_order",
] as const
export type DocumentType = (typeof DOCUMENT_TYPES)[number]

export const DOCUMENT_STATUSES = [
  "draft",
  "issued",
  "accepted",
  "declined",
  "closed",
  "void",
] as const
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number]

type Lifecycle = Partial<Record<DocumentStatus, readonly DocumentStatus[]>>

const VOIDABLE: Lifecycle = { draft: ["issued"], issued: ["void"], void: [] }

/** A type's stored statuses are the keys; each lists what it can move to. */
export const LIFECYCLES: Record<DocumentType, Lifecycle> = {
  invoice: VOIDABLE,
  quote: {
    draft: ["issued"],
    issued: ["accepted", "declined", "void"],
    accepted: ["void"],
    declined: [],
    void: [],
  },
  credit_note: VOIDABLE,
  sales_receipt: VOIDABLE,
  purchase_order: { draft: ["issued"], issued: ["closed", "void"], closed: [], void: [] },
}

export function statusesFor(type: DocumentType): DocumentStatus[] {
  return Object.keys(LIFECYCLES[type]) as DocumentStatus[]
}

export function canTransition(type: DocumentType, from: DocumentStatus, to: DocumentStatus): boolean {
  return LIFECYCLES[type][from]?.includes(to) ?? false
}
