import { rows } from "../db/query"
import type { Query } from "../db/store"

export type FoundRecord = { id: string; label: string; hint: string; path: string }

// Few enough to read through, and to stay quick with thousands of documents.
const LIMIT = 6

/** Clients by name, and issued invoices and credit notes by number or client. */
export const findRecords = (text: string): Query<FoundRecord[]> => ({
  key: `find:${text}`,
  areas: [],
  read: (db) => {
    const wanted = text.trim()
    const clients = rows<{ id: string; name: string }>(
      db,
      `SELECT id, name FROM parties
       WHERE is_client = 1 AND instr(lower(name), lower(?)) > 0
       ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE LIMIT ${LIMIT}`,
      [wanted],
    )
    const documents = rows<{ id: string; type: string; number: string; name: string }>(
      db,
      `SELECT d.id, d.type, d.number, p.name FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.type IN ('invoice', 'credit_note') AND d.status <> 'draft'
         AND (instr(lower(d.number), lower(?1)) > 0 OR instr(lower(p.name), lower(?1)) > 0)
       ORDER BY instr(lower(d.number), lower(?1)) = 0, d.issue_date DESC, d.number DESC
       LIMIT ${LIMIT}`,
      [wanted],
    )
    return [
      ...clients.map(({ id, name }) => ({
        id: `client:${id}`,
        label: name,
        hint: "Client",
        path: `clients/${id}`,
      })),
      ...documents.map(({ id, type, number, name }) => ({
        id: `document:${id}`,
        label: `${type === "credit_note" ? "Credit note" : "Invoice"} ${number}`,
        hint: name,
        path: `${type === "credit_note" ? "credit-notes" : "invoices"}/${id}`,
      })),
    ]
  },
})
