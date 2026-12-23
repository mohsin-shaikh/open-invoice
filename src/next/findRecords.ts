import { minorDigits, minorToDecimal, type DocumentType } from "@open-invoice/shared"
import { kindOf } from "../core/invoices/kinds"
import { rows } from "../db/query"
import { getSetting } from "../db/repos/settings"
import { TRACKED } from "../db/repos/stock"
import type { Query } from "../db/store"
import type { Database } from "sql.js"

export type FoundRecord = { id: string; label: string; hint: string; path: string }

// Few enough to read through, and to stay quick with thousands of documents.
const LIMIT = 6

/** For a typed number, each currency's total in its smallest unit that equals it. */
function totalsOf(db: Database, wanted: string) {
  if (!/^\d+(\.\d+)?$/.test(wanted)) return []
  const [whole, part = ""] = wanted.split(".")
  return rows<{ currency: string }>(db, "SELECT DISTINCT currency FROM documents").flatMap(
    ({ currency }) => {
      const digits = minorDigits(currency)
      return part.length > digits ? [] : [[currency, Number(whole + part.padEnd(digits, "0"))]]
    },
  )
}

/**
 * Clients and suppliers by name, and issued invoices and credit notes by number, party or total.
 * Also, while their modules are on: issued quotes, unarchived schedules and projects by name, and
 * Stock's issued sales receipts and purchase orders and its items by name or code.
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
    const stock = modules.includes("stock")
    if (stock) types.push("sales_receipt", "purchase_order")
    const totals = totalsOf(db, wanted)
    const documents = rows<{
      id: string
      type: DocumentType
      number: string
      name: string | null
      currency: string
      total: number
      by_total: number
    }>(
      db,
      `SELECT d.id, d.type, d.number, p.name, d.currency, d.total,
         (d.currency, d.total) IN
           (SELECT value ->> 0, value ->> 1 FROM json_each(?2)) AS by_total
       FROM documents d LEFT JOIN parties p ON p.id = d.party_id
       WHERE d.type IN (${types.map((type) => `'${type}'`)}) AND d.status <> 'draft'
         AND (instr(lower(d.number), lower(?1)) > 0 OR instr(lower(p.name), lower(?1)) > 0
           OR by_total)
       ORDER BY instr(lower(d.number), lower(?1)) = 0, d.issue_date DESC, d.number DESC
       LIMIT ${LIMIT}`,
      [wanted, JSON.stringify(totals)],
    )
    const suppliers = rows<{ id: string; name: string }>(
      db,
      `SELECT id, name FROM parties
       WHERE is_supplier = 1 AND instr(lower(name), lower(?)) > 0
       ORDER BY archived_at IS NOT NULL, name COLLATE NOCASE LIMIT ${LIMIT}`,
      [wanted],
    )
    const items = stock
      ? rows<{ id: string; name: string; sku: string | null; barcode: string | null }>(
          db,
          `SELECT id, name, sku, barcode FROM items
           WHERE ${TRACKED} AND archived_at IS NULL
             AND (instr(lower(name), lower(?1)) > 0 OR instr(lower(sku), lower(?1)) > 0
               OR instr(barcode, ?1) > 0)
           ORDER BY name COLLATE NOCASE LIMIT ${LIMIT}`,
          [wanted],
        )
      : []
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
      ...suppliers.map(({ id, name }) => ({
        id: `supplier:${id}`,
        label: name,
        hint: "Supplier",
        path: `suppliers/${id}`,
      })),
      ...documents.map(({ id, type, number, name, currency, total, by_total }) => {
        const party = name ?? "No customer"
        return {
          id: `document:${id}`,
          label: `${kindOf(type).name} ${number}`,
          // The menu filters by what it shows, so a total found has to be in it.
          hint: by_total ? `${party} · ${minorToDecimal(total, currency)} ${currency}` : party,
          path: `${kindOf(type).path}/${id}`,
        }
      }),
      ...items.map(({ id, name, sku, barcode }) => ({
        id: `item:${id}`,
        label: name,
        hint: ["Stock item", sku, barcode].filter(Boolean).join(" · "),
        path: `stock/${id}`,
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
