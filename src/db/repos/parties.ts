import type { Database } from "sql.js"
import { row, rows, type Row } from "../query.ts"
import type { Query } from "../store.ts"
import {
  check,
  find,
  omit,
  record,
  setArchived,
  syncChildren,
  text,
  upsert,
  type ProblemInput,
} from "./common.ts"

export type Contact = {
  id: string
  name: string
  email: string | null
  phone: string | null
  role: string | null
  is_primary: boolean
}

export type Address = {
  id: string
  kind: "billing" | "shipping"
  line1: string | null
  line2: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  country_code: string | null
}

export type Exemption = {
  id: string
  state: string
  certificate_number: string | null
  expires_on: string | null
}

export type Party = {
  id: string
  name: string
  email: string | null
  phone: string | null
  tax_id: string | null
  is_client: boolean
  is_supplier: boolean
  is_contractor_1099: boolean
  currency: string | null
  terms_days: number | null
  default_tax_group_id: string | null
  notes: string | null
  archived_at: string | null
}

export type PartyDetails = Party & {
  contacts: Contact[]
  addresses: Address[]
  exemptions: Exemption[]
}

type Input<T, Required extends keyof T> = Partial<T> & Pick<T, Required>

/** Anything left out stays as it is. A child list that is given replaces the stored one. */
export type PartyInput = Partial<Omit<Party, "archived_at">> & {
  contacts?: Input<Contact, "name">[]
  addresses?: Input<Address, "kind">[]
  exemptions?: Input<Exemption, "state">[]
}

export type PartyFilter = { role?: "client" | "supplier"; includeArchived?: boolean }

const FLAGS = ["is_client", "is_supplier", "is_contractor_1099"]

export function listParties(db: Database, { role, includeArchived }: PartyFilter = {}) {
  const where = ["1"]
  if (role) where.push(role === "client" ? "is_client = 1" : "is_supplier = 1")
  if (!includeArchived) where.push("archived_at IS NULL")
  return rows(
    db,
    `SELECT * FROM parties WHERE ${where.join(" AND ")} ORDER BY name COLLATE NOCASE, id`
  ).map((found) => record<Party>(found, FLAGS))
}

const children = (db: Database, table: string, partyId: string, order: string) =>
  rows(db, `SELECT * FROM ${table} WHERE party_id = ? ORDER BY ${order}, id`, [partyId])

const child = <T>(found: Row, flags: string[] = []) =>
  omit(record<Row>(found, flags), "party_id") as unknown as T

export function getParty(db: Database, id: string): PartyDetails | null {
  const found = find(db, "parties", id)
  if (!found) return null
  return {
    ...record<Party>(found, FLAGS),
    contacts: children(db, "contacts", id, "is_primary DESC, name").map((c) =>
      child<Contact>(c, ["is_primary"])
    ),
    addresses: children(db, "addresses", id, "kind, created_at").map((a) => child<Address>(a)),
    exemptions: children(db, "exemptions", id, "state").map((e) => child<Exemption>(e)),
  }
}

// Records that open on the client's or the supplier's page, which goes with the role.
const USES = {
  is_client: `SELECT 1 FROM documents WHERE party_id = ?1 AND type <> 'purchase_order'
    UNION ALL SELECT 1 FROM payments WHERE party_id = ?1
    UNION ALL SELECT 1 FROM projects WHERE party_id = ?1
    UNION ALL SELECT 1 FROM schedules WHERE party_id = ?1
    UNION ALL SELECT 1 FROM expenses WHERE client_id = ?1 LIMIT 1`,
  is_supplier: `SELECT 1 FROM documents WHERE party_id = ?1 AND type = 'purchase_order'
    UNION ALL SELECT 1 FROM expenses WHERE supplier_id = ?1 LIMIT 1`,
}

/** Why this can't be kept as a client's or supplier's tax ID, or null. */
export function partyTaxIdProblem(taxId: string | null | undefined) {
  return /^\d{3}-\d{2}-\d{4}$/.test(taxId?.trim() ?? "")
    ? "looks like a Social Security number. The books aren't encrypted, so those aren't kept"
    : null
}

export function saveParty(db: Database, input: PartyInput, actor = "local") {
  const { contacts, addresses, exemptions, ...fields } = input
  const current = input.id ? row(db, "SELECT * FROM parties WHERE id = ?", [input.id]) : undefined
  const name = fields.name ?? current?.name
  const problems: ProblemInput[] = []
  if (!String(name ?? "").trim()) problems.push({ field: "name", message: "is required" })
  if (!(fields.is_client ?? current?.is_client) && !(fields.is_supplier ?? current?.is_supplier)) {
    problems.push({ field: "is_client", message: "or is_supplier must be set" })
  }
  for (const role of ["is_client", "is_supplier"] as const) {
    if (current?.[role] && fields[role] === false && row(db, USES[role], [String(current.id)])) {
      problems.push({ field: role, message: "can't be turned off while records use it" })
    }
  }
  contacts?.forEach((contact, i) => {
    if (!contact.name.trim()) problems.push({ field: `contacts[${i}].name`, message: "is required" })
  })
  exemptions?.forEach((exemption, i) => {
    if (!exemption.state) problems.push({ field: `exemptions[${i}].state`, message: "is required" })
  })
  const taxIdProblem = partyTaxIdProblem(fields.tax_id)
  if (taxIdProblem) problems.push({ field: "tax_id", message: taxIdProblem })
  check(problems)
  if (fields.tax_id !== undefined) fields.tax_id = text(fields.tax_id)

  const id = upsert(db, "parties", input.id, fields, actor)
  for (const [table, values] of [
    ["contacts", contacts],
    ["addresses", addresses],
    ["exemptions", exemptions],
  ] as const) {
    if (values) syncChildren(db, { table, parent: "party_id", parentId: id, values, actor })
  }
  return id
}

export const archiveParty = (db: Database, id: string, actor = "local", archived = true) =>
  setArchived(db, "parties", id, archived, actor)

export const partiesQuery = (filter: PartyFilter = {}): Query<Party[]> => ({
  key: `parties:${filter.role ?? ""}:${Boolean(filter.includeArchived)}`,
  areas: ["parties"],
  read: (db) => listParties(db, filter),
})

export const partyQuery = (id: string): Query<PartyDetails | null> => ({
  key: `party:${id}`,
  areas: ["parties"],
  read: (db) => getParty(db, id),
})
