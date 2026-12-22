import type { DocumentType } from "@open-invoice/shared"
import { kindOf } from "../core/invoices/kinds"
import { rows } from "../db/query"
import { getSetting } from "../db/repos/settings"
import type { Query } from "../db/store"

export type FoundRecord = { id: string; label: string; hint: string; path: string }

// Few enough to read through, and to stay quick with thousands of documents.
const LIMIT = 6

/**
 * Clients by name, and issued invoices and credit notes by number or client. Also issued quotes,
 * unarchived schedules by name and projects by name, while their modules are on.
 */
export const findRecords = (text: string): Query<FoundRecord[]> => ({
  key: `find:${text}`,
  areas: [],
  read: (db) => {
    const wanted = text.trim()
    const modules = getSetting(db, "modules")
    const clients = rows<{ id: string; name: string }>(
      db,
      `SELECT id, name FROM parties
       WHERE is_client = 1 AND instr(lower(name), lower(?)) > 0
       ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE LIMIT ${LIMIT}`,
      [wanted],
    )
    const types: DocumentType[] = ["invoice", "credit_note"]
    if (modules.includes("quotes")) types.push("quote")
    const documents = rows<{ id: string; type: DocumentType; number: string; name: string }>(
      db,
      `SELECT d.id, d.type, d.number, p.name FROM documents d JOIN parties p ON p.id = d.party_id
       WHERE d.type IN (${types.map((type) => `'${type}'`)}) AND d.status <> 'draft'
         AND (instr(lower(d.number), lower(?1)) > 0 OR instr(lower(p.name), lower(?1)) > 0)
       ORDER BY instr(lower(d.number), lower(?1)) = 0, d.issue_date DESC, d.number DESC
       LIMIT ${LIMIT}`,
      [wanted],
    )
    const schedules = modules.includes("recurring")
      ? rows<{ id: string; name: string }>(
          db,
          `SELECT id, name FROM schedules
           WHERE archived_at IS NULL AND instr(lower(name), lower(?)) > 0
           ORDER BY name COLLATE NOCASE LIMIT ${LIMIT}`,
          [wanted],
        )
      : []
    const projects = modules.includes("time")
      ? rows<{ id: string; name: string; client: string }>(
          db,
          `SELECT pr.id, pr.name, c.name AS client FROM projects pr
           JOIN parties c ON c.id = pr.party_id WHERE instr(lower(pr.name), lower(?)) > 0
           ORDER BY pr.archived_at IS NOT NULL, pr.name COLLATE NOCASE LIMIT ${LIMIT}`,
          [wanted],
        )
      : []
    return [
      ...clients.map(({ id, name }) => ({
        id: `client:${id}`,
        label: name,
        hint: "Client",
        path: `clients/${id}`,
      })),
      ...documents.map(({ id, type, number, name }) => ({
        id: `document:${id}`,
        label: `${kindOf(type).name} ${number}`,
        hint: name,
        path: `${kindOf(type).path}/${id}`,
      })),
      ...schedules.map(({ id, name }) => ({
        id: `schedule:${id}`,
        label: name,
        hint: "Recurring invoice",
        path: `recurring/${id}`,
      })),
      ...projects.map(({ id, name, client }) => ({
        id: `project:${id}`,
        label: name,
        hint: `Project for ${client}`,
        path: `time/projects/${id}`,
      })),
    ]
  },
})
