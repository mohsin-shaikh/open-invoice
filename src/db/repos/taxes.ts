import { MoneyError, parseDecimal } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { rows } from "../query.ts"
import type { Query } from "../store.ts"
import { check, find, record, setArchived, syncChildren, upsert, type Problem } from "./common.ts"

export type Jurisdiction = "state" | "county" | "city" | "other"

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
  const problems: Problem[] = []
  if (!String(input.name ?? current?.name ?? "").trim()) {
    problems.push({ field: "name", message: "is required" })
  }
  try {
    parseDecimal(String(input.rate ?? current?.rate ?? ""), "rate")
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    problems.push({ field: "rate", message: error.message.slice("rate ".length) })
  }
  check(problems)
  return upsert(db, "tax_rates", input.id, input, actor)
}

export function saveTaxGroup(db: Database, input: TaxGroupInput, actor = "local") {
  const { rate_ids, ...fields } = input
  const current = input.id ? find(db, "tax_groups", input.id) : undefined
  const problems: Problem[] = []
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
