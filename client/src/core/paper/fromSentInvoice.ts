// The public invoice page draws the paper with this and has no database, so nothing here may
// import the books' code: types only.
import type { SentInvoice } from "@open-invoice/shared"
import type { DocumentDetails, OrganizationSnapshot } from "../../db/repos/documents.ts"
import type { PaperProps } from "./types.ts"

/** An invoice as it was sent, with nothing paid or credited yet. */
export function fromSentInvoice(sent: SentInvoice): PaperProps {
  const { books_id: _books, version: _version, document_id, organization_snapshot, party_snapshot, logo, lines, ...document } = sent
  const { contact } = party_snapshot
  const details: DocumentDetails = {
    ...document,
    id: document_id,
    status: "issued",
    state: "issued",
    party_id: null,
    party_name: party_snapshot.name,
    source_document_id: null,
    exchange_rate: "1",
    organization_snapshot: organization_snapshot as OrganizationSnapshot,
    party_snapshot: { ...party_snapshot, contact: contact && { ...contact, role: null } },
    issued_at: null,
    accepted_at: null,
    declined_at: null,
    closed_at: null,
    voided_at: null,
    schedule_id: null,
    schedule_date: null,
    paid: 0,
    credited: 0,
    balance: document.total,
    lines: lines.map((line, sort_order) => ({
      ...line,
      sort_order,
      item_id: null,
      taxes: line.taxes.map((tax) => ({ ...tax, jurisdiction: "other" })),
    })),
  }
  return { document: details, logo }
}
