import { DOCUMENT_TYPES, minorDigits, type DocumentType } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { insert, row } from "../query.ts"
import type { Query } from "../store.ts"
import {
  check,
  organizationId,
  record,
  updateChanged,
  upsert,
  type Problem,
} from "./common.ts"

export type ModuleId = "quotes" | "recurring" | "expenses" | "time" | "stock"

const MODULE_ORDER: readonly ModuleId[] = ["quotes", "recurring", "expenses", "time", "stock"]

export type Settings = {
  modules: ModuleId[]
  payment_methods: string[]
  terms_days: number
  notes: string
  terms: string
  paper_size: "letter" | "a4"
}

export const DEFAULT_SETTINGS: Settings = {
  modules: [],
  payment_methods: ["Check", "ACH", "Card"],
  terms_days: 30,
  notes: "",
  terms: "",
  paper_size: "letter",
}

export type Organization = {
  id: string
  name: string
  legal_name: string | null
  email: string | null
  phone: string | null
  website: string | null
  ein: string | null
  address_line1: string | null
  address_line2: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  country_code: string | null
  logo: string | null
  default_currency: string
}

export type OrganizationChanges = Partial<Omit<Organization, "id">>

const PREFIXES: Record<DocumentType, string> = {
  invoice: "INV-",
  quote: "QUO-",
  credit_note: "CN-",
  sales_receipt: "SR-",
  purchase_order: "PO-",
}

export type Setup = { name?: string; currency?: string; modules?: ModuleId[] }

/** What a new database starts with. */
export function seed(db: Database, setup: Setup = {}, actor = "local") {
  const { name = "", currency = "USD", modules = [] } = setup
  minorDigits(currency)
  const organization_id = insert(db, "organizations", { name, default_currency: currency }, actor)
  for (const type of DOCUMENT_TYPES) {
    const sequence = { organization_id, document_type: type, prefix: PREFIXES[type], min_digits: 4 }
    insert(db, "number_sequences", sequence, actor)
  }
  setSetting(db, "modules", modules, actor)
}

export function getOrganization(db: Database) {
  return record<Organization>(row(db, "SELECT * FROM organizations")!)
}

export function updateOrganization(db: Database, changes: OrganizationChanges, actor = "local") {
  const problems: Problem[] = []
  if (changes.name === null) problems.push({ field: "name", message: "is required" })
  if (changes.default_currency !== undefined && !/^[A-Z]{3}$/.test(changes.default_currency)) {
    problems.push({ field: "default_currency", message: "isn't a currency code" })
  }
  check(problems)
  const current = row(db, "SELECT * FROM organizations")!
  updateChanged(db, "organizations", current, changes, actor)
}

const settingRow = (db: Database, key: string) =>
  row(db, "SELECT id, value FROM settings WHERE organization_id = ? AND key = ?", [
    organizationId(db),
    key,
  ])

export function getSetting<K extends keyof Settings>(db: Database, key: K): Settings[K] {
  const found = settingRow(db, key)
  return found ? (JSON.parse(String(found.value)) as Settings[K]) : DEFAULT_SETTINGS[key]
}

export function setSetting<K extends keyof Settings>(
  db: Database,
  key: K,
  value: Settings[K],
  actor = "local"
) {
  const id = settingRow(db, key)?.id as string | undefined
  upsert(db, "settings", id, { key, value: JSON.stringify(value) }, actor)
}

/** Turns one module on or off in the stored list, keeping ids this version doesn't know. */
export function setModule(db: Database, id: ModuleId, on: boolean, actor = "local") {
  const enabled = new Set(getSetting(db, "modules"))
  if (on) enabled.add(id)
  else enabled.delete(id)
  const known = MODULE_ORDER.filter((other) => enabled.has(other))
  const unknown = [...enabled].filter((other) => !MODULE_ORDER.includes(other))
  setSetting(db, "modules", [...known, ...unknown], actor)
}

export const organizationQuery: Query<Organization> = {
  key: "organization",
  areas: ["settings"],
  read: getOrganization,
}

export const settingQuery = <K extends keyof Settings>(key: K): Query<Settings[K]> => ({
  key: `setting:${key}`,
  areas: ["settings"],
  read: (db) => getSetting(db, key),
})

export const modulesQuery = settingQuery("modules")
