import { MoneyError, parseDecimal } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { row, rows } from "../query.ts"
import type { Query } from "../store.ts"
import { check, find, record, setArchived, syncChildren, upsert, type ProblemInput } from "./common.ts"
import { getParty, type PartyDetails } from "./parties.ts"
import { businessPack } from "./settings.ts"

/** A value of the country pack's `tax_levels`. */
export type Jurisdiction = string

export type TaxRate = {
  id: string
  name: string
  rate: string
  jurisdiction: Jurisdiction
  archived_at: string | null
}

export type TaxGroup = { id: string; name: string; archived_at: string | null; rates: TaxRate[] }

export type TaxRateInput = Partial<Omit<TaxRate, "archived_at">>

/** `rate_ids`, if given, replaces the group's rates, in that order. */
export type TaxGroupInput = { id?: string; name?: string; rate_ids?: string[] }

export type TaxFilter = { includeArchived?: boolean }

const listed = (db: Database, table: string, { includeArchived }: TaxFilter) =>
  rows(
    db,
    `SELECT * FROM ${table} ${includeArchived ? "" : "WHERE archived_at IS NULL"}
     ORDER BY name COLLATE NOCASE, id`
  )

export const listTaxRates = (db: Database, filter: TaxFilter = {}) =>
  listed(db, "tax_rates", filter).map((found) => record<TaxRate>(found))

/** A group's rates include archived ones: the group still charges them. */
export function groupRates(db: Database, groupId: string) {
  return rows(
    db,
    `SELECT r.* FROM tax_group_rates g JOIN tax_rates r ON r.id = g.tax_rate_id
     WHERE g.tax_group_id = ? ORDER BY g.sort_order, g.id`,
    [groupId]
  ).map((found) => record<TaxRate>(found))
}

export function getTaxGroup(db: Database, id: string): TaxGroup | null {
  const found = find(db, "tax_groups", id)
  return found
    ? { ...record<Omit<TaxGroup, "rates">>(found), rates: groupRates(db, id) }
    : null
}

export const listTaxGroups = (db: Database, filter: TaxFilter = {}): TaxGroup[] =>
  listed(db, "tax_groups", filter).map((found) => ({
    ...record<Omit<TaxGroup, "rates">>(found),
    rates: groupRates(db, String(found.id)),
  }))

export function saveTaxRate(db: Database, input: TaxRateInput, actor = "local") {
  const current = input.id ? find(db, "tax_rates", input.id) : undefined
  const problems: ProblemInput[] = []
  if (!String(input.name ?? current?.name ?? "").trim()) {
    problems.push({ field: "name", message: "is required" })
  }
  try {
    parseDecimal(String(input.rate ?? current?.rate ?? ""), "rate")
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    problems.push({ field: "rate", message: error.message.slice("rate ".length) })
  }
  const { jurisdiction } = input
  if (jurisdiction !== undefined && !businessPack(db).tax_levels.some(({ value }) => value === jurisdiction)) {
    problems.push({ field: "jurisdiction", message: "isn't a tax level of this country" })
  }
  check(problems)
  return upsert(db, "tax_rates", input.id, input, actor)
}

export function saveTaxGroup(db: Database, input: TaxGroupInput, actor = "local") {
  const { rate_ids, ...fields } = input
  const current = input.id ? find(db, "tax_groups", input.id) : undefined
  const problems: ProblemInput[] = []
  if (!String(input.name ?? current?.name ?? "").trim()) {
    problems.push({ field: "name", message: "is required" })
  }
  if (rate_ids && new Set(rate_ids).size !== rate_ids.length) {
    problems.push({ field: "rate_ids", message: "repeats a rate" })
  }
  check(problems)

  const id = upsert(db, "tax_groups", input.id, fields, actor)
  if (rate_ids) {
    const values = rate_ids.map((tax_rate_id, sort_order) => ({ tax_rate_id, sort_order }))
    const children = { table: "tax_group_rates", parent: "tax_group_id", parentId: id, actor }
    syncChildren(db, { ...children, key: "tax_rate_id", values })
  }
  return id
}

export const archiveTaxRate = (db: Database, id: string, actor = "local", archived = true) =>
  setArchived(db, "tax_rates", id, archived, actor)

export const archiveTaxGroup = (db: Database, id: string, actor = "local", archived = true) =>
  setArchived(db, "tax_groups", id, archived, actor)

/** Where the client's goods go: the shipping address, else the billing one. */
export const shipTo = (party: PartyDetails) =>
  party.addresses.find((a) => a.kind === "shipping") ??
  party.addresses.find((a) => a.kind === "billing")

/** The client's exemptions for where they're shipped to; all of them if that state isn't known. */
export function exemptionsFor(party: PartyDetails) {
  const state = shipTo(party)?.state?.trim().toUpperCase()
  return state
    ? party.exemptions.filter((e) => e.state.trim().toUpperCase() === state)
    : party.exemptions
}

const activeGroup = (db: Database, id: string | null) => {
  const group = id ? getTaxGroup(db, id) : null
  return group && !group.archived_at ? group : null
}

/** The tax on the last invoice issued to the same ship-to state, city and ZIP code. */
function taxLastUsedAt(db: Database, state: string, city: string, postalCode: string) {
  const at = (field: string) =>
    `lower(trim(coalesce(CASE WHEN json_type(d.party_snapshot, '$.shipping_address') = 'object'
       THEN json_extract(d.party_snapshot, '$.shipping_address.${field}')
       ELSE json_extract(d.party_snapshot, '$.billing_address.${field}') END, '')))`
  const found = row(
    db,
    `SELECT (SELECT l.tax_group_id FROM document_lines l
             WHERE l.document_id = d.id AND l.tax_group_id IS NOT NULL
             ORDER BY l.sort_order, l.id LIMIT 1) AS tax_group_id
     FROM documents d
     WHERE d.type = 'invoice' AND d.status = 'issued' AND d.is_exempt = 0
       AND ${at("state")} = lower(?) AND ${at("city")} = lower(?) AND ${at("postal_code")} = lower(?)
     ORDER BY d.issued_at DESC, d.number DESC LIMIT 1`,
    [state, city, postalCode]
  )
  return (found?.tax_group_id as string | null | undefined) ?? null
}

/**
 * What a sales receipt starts with: the tax on the last one issued, else the only tax there is. A sale
 * on the spot is taxed where the shop is, so the customer's address doesn't count, only an exemption.
 */
export function suggestReceiptTax(db: Database, party_id: string | null): TaxGroup | null {
  const party = party_id ? getParty(db, party_id) : null
  if (party && exemptionsFor(party).length) return null
  const last = row<{ tax_group_id: string | null }>(
    db,
    `SELECT (SELECT l.tax_group_id FROM document_lines l
             WHERE l.document_id = d.id AND l.tax_group_id IS NOT NULL
             ORDER BY l.sort_order, l.id LIMIT 1) AS tax_group_id
     FROM documents d
     WHERE d.type = 'sales_receipt' AND d.status = 'issued' AND d.is_exempt = 0
     ORDER BY d.issued_at DESC, d.number DESC LIMIT 1`
  )
  const used = activeGroup(db, last?.tax_group_id ?? null)
  if (used) return used
  const all = listTaxGroups(db)
  return all.length === 1 ? all[0] : null
}

export function suggestTaxGroup(db: Database, party_id: string): TaxGroup | null {
  const party = getParty(db, party_id)
  if (!party || exemptionsFor(party).length) return null
  const preferred = activeGroup(db, party.default_tax_group_id)
  if (preferred) return preferred
  const address = shipTo(party)
  const state = address?.state?.trim()
  if (!state) return null
  const city = address!.city?.trim() ?? ""
  return activeGroup(db, taxLastUsedAt(db, state, city, address!.postal_code?.trim() ?? ""))
}

export const taxRatesQuery = (filter: TaxFilter = {}): Query<TaxRate[]> => ({
  key: `taxRates:${Boolean(filter.includeArchived)}`,
  areas: ["taxes"],
  read: (db) => listTaxRates(db, filter),
})

export const taxGroupsQuery = (filter: TaxFilter = {}): Query<TaxGroup[]> => ({
  key: `taxGroups:${Boolean(filter.includeArchived)}`,
  areas: ["taxes"],
  read: (db) => listTaxGroups(db, filter),
})
