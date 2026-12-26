import {
  countryPack,
  DOCUMENT_TYPES,
  findCountryPack,
  minorDigits,
  parseDecimal,
  readPaymentLink,
  type DocumentType,
} from "@open-invoice/shared"
import type { Database } from "sql.js"
import { insert, row, rows, transaction } from "../query.ts"
import type { Query } from "../store.ts"
import {
  check,
  find,
  organizationId,
  record,
  updateChanged,
  upsert,
  ValidationError,
  type ProblemInput,
} from "./common.ts"
import { stopTimer } from "./work.ts"

export const PAYMENT_LINK_PROBLEM = "must be an https link to Stripe, Square, PayPal or Venmo"

export type ModuleId = "quotes" | "recurring" | "expenses" | "time" | "stock"

const MODULE_ORDER: readonly ModuleId[] = ["quotes", "recurring", "expenses", "time", "stock"]

export type Settings = {
  modules: ModuleId[]
  payment_methods: string[]
  terms_days: number
  notes: string
  terms: string
  paper_size: "letter" | "a4"
  accent_color: string
  layout: "classic" | "modern"
  /** Both take {client} {number} {balance} {due_date} {days_late} {business}. */
  reminder_subject: string
  reminder_body: string
  quote_valid_days: number
  quote_notes: string
  quote_terms: string
  /** What a mile is worth, as a decimal. Empty until the person enters it. */
  mileage_rate: string
  /** Which basis reports start with. */
  report_basis: Basis
  /** The cloud account these books are with, "" for none, and the usual payment link. */
  cloud: { business_id: string; payment_link: string }
}

/** Whether income counts when invoiced or when the money comes in. */
export type Basis = "invoiced" | "cash"

export const DEFAULT_SETTINGS: Settings = {
  modules: [],
  payment_methods: ["Check", "ACH", "Card"],
  terms_days: 30,
  notes: "",
  terms: "",
  paper_size: "letter",
  accent_color: "#2563eb",
  layout: "classic",
  reminder_subject: "Reminder: invoice {number} from {business}",
  reminder_body: `Hi {client},

Invoice {number} still has {balance} to pay.
Due date: {due_date}

If you've already sent it, please ignore this note.

Thank you,
{business}`,
  quote_valid_days: 30,
  quote_notes: "",
  quote_terms: "",
  mileage_rate: "",
  report_basis: "invoiced",
  cloud: { business_id: "", payment_link: "" },
}

export const MAX_LOGO_BYTES = 300 * 1024

export type Organization = {
  id: string
  name: string
  legal_name: string | null
  email: string | null
  phone: string | null
  website: string | null
  tax_id: string | null
  /** Whose rules the books follow. Not the country of the address. */
  tax_country: string
  address_line1: string | null
  address_line2: string | null
  city: string | null
  state: string | null
  postal_code: string | null
  country_code: string | null
  logo_image_id: string | null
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

export type Setup = { name?: string; currency?: string; country?: string; modules?: ModuleId[] }

/** What a new database starts with. */
export function seed(db: Database, setup: Setup = {}, actor = "local") {
  const { name = "", country = "US", modules = [] } = setup
  const pack = countryPack(country)
  const currency = setup.currency ?? pack.currency
  minorDigits(currency)
  const organization = { name, default_currency: currency, tax_country: pack.code }
  const organization_id = insert(db, "organizations", organization, actor)
  for (const type of DOCUMENT_TYPES) {
    const sequence = { organization_id, document_type: type, prefix: PREFIXES[type], min_digits: 4 }
    insert(db, "number_sequences", sequence, actor)
  }
  for (const category of pack.expense_categories) {
    const values = { organization_id, name: category.name, schedule_c_line: category.line }
    insert(db, "expense_categories", values, actor)
  }
  setSetting(db, "modules", modules, actor)
  if (pack.paper_size !== DEFAULT_SETTINGS.paper_size) setSetting(db, "paper_size", pack.paper_size, actor)
}

export function getOrganization(db: Database) {
  return record<Organization>(row(db, "SELECT * FROM organizations")!)
}

/** The rules of the business's tax country. */
export const businessPack = (db: Database) => countryPack(getOrganization(db).tax_country)

export function updateOrganization(db: Database, changes: OrganizationChanges, actor = "local") {
  const problems: ProblemInput[] = []
  if (changes.name === null) problems.push({ field: "name", message: "is required" })
  if (changes.default_currency !== undefined && !/^[A-Z]{3}$/.test(changes.default_currency)) {
    problems.push({ field: "default_currency", message: "isn't a currency code" })
  }
  const current = row(db, "SELECT * FROM organizations")!
  const { tax_country } = changes
  if (tax_country !== undefined && tax_country !== current.tax_country) {
    if (!findCountryPack(tax_country)) {
      problems.push({ field: "tax_country", message: "isn't a supported country" })
    } else if (row(db, "SELECT 1 FROM documents WHERE status <> 'draft' LIMIT 1")) {
      problems.push({ field: "tax_country", message: "can't change once a document is issued" })
    }
  }
  check(problems)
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
  if (key === "accent_color" && !/^#[0-9a-f]{6}$/i.test(String(value))) {
    throw new ValidationError([{ field: key, message: "must be a color such as #2563eb" }])
  }
  if (key === "layout" && value !== "classic" && value !== "modern") {
    throw new ValidationError([{ field: key, message: "must be classic or modern" }])
  }
  if (key === "report_basis" && value !== "invoiced" && value !== "cash") {
    throw new ValidationError([{ field: key, message: "must be invoiced or cash" }])
  }
  if (key === "cloud") {
    const { payment_link } = value as Settings["cloud"]
    if (payment_link && !readPaymentLink(payment_link)) {
      throw new ValidationError([{ field: "payment_link", message: PAYMENT_LINK_PROBLEM }])
    }
  }
  if (key === "mileage_rate" && value !== "") {
    try {
      parseDecimal(String(value), key)
    } catch {
      throw new ValidationError([{ field: key, message: "must be a number such as 0.70" }])
    }
  }
  const id = settingRow(db, key)?.id as string | undefined
  upsert(db, "settings", id, { key, value: JSON.stringify(value) }, actor)
}

/** Turns one module on or off in the stored list, keeping ids this version doesn't know. */
export function setModule(db: Database, id: ModuleId, on: boolean, actor = "local") {
  transaction(db, () => {
    // Nothing would be left to stop it with.
    if (id === "time" && !on) stopTimer(db, new Date(), actor)
    storeModule(db, id, on, actor)
  })
}

function storeModule(db: Database, id: ModuleId, on: boolean, actor: string) {
  const enabled = new Set(getSetting(db, "modules"))
  if (on) enabled.add(id)
  else enabled.delete(id)
  const known = MODULE_ORDER.filter((other) => enabled.has(other))
  const unknown = [...enabled].filter((other) => !MODULE_ORDER.includes(other))
  setSetting(db, "modules", [...known, ...unknown], actor)
}

function logoProblem(dataUrl: string) {
  const match = /^data:image\/(?:png|jpeg|webp);base64,([A-Za-z0-9+/]+)(={0,2})$/.exec(dataUrl)
  if (!match) return "must be a PNG, JPEG or WebP picture"
  const bytes = Math.floor(((match[1].length + match[2].length) * 3) / 4) - match[2].length
  return bytes > MAX_LOGO_BYTES ? "must be 300 KB or smaller" : null
}

/** Sets or, with null, removes the logo. Pictures are kept: issued documents still show them. */
export function saveLogo(db: Database, dataUrl: string | null, actor = "local") {
  const problem = dataUrl === null ? null : logoProblem(dataUrl)
  check(problem ? [{ field: "logo", message: problem }] : [])
  transaction(db, () => {
    let id: string | null = null
    if (dataUrl !== null) {
      const found = row(db, "SELECT id FROM images WHERE data = ?", [dataUrl])
      const image = { organization_id: organizationId(db), data: dataUrl }
      id = found ? String(found.id) : insert(db, "images", image, actor)
    }
    updateOrganization(db, { logo_image_id: id }, actor)
  })
}

export function getImage(db: Database, id: string) {
  const found = find(db, "images", id)
  return found ? String(found.data) : null
}

export type Sequence = {
  document_type: DocumentType
  prefix: string
  next_value: number
  min_digits: number
}

export const formatNumber = (prefix: string, value: number, digits: number) =>
  prefix + String(value).padStart(digits, "0")

export function listSequences(db: Database) {
  const stored = rows<Sequence>(
    db,
    "SELECT document_type, prefix, next_value, min_digits FROM number_sequences WHERE organization_id = ?",
    [organizationId(db)]
  )
  const order = (sequence: Sequence) => DOCUMENT_TYPES.indexOf(sequence.document_type)
  return stored.sort((a, b) => order(a) - order(b))
}

export function saveSequence(db: Database, input: Sequence, actor = "local") {
  const { document_type, prefix, next_value, min_digits } = input
  const current = row(
    db,
    "SELECT * FROM number_sequences WHERE organization_id = ? AND document_type = ?",
    [organizationId(db), document_type]
  )
  const problems: ProblemInput[] = []
  if (!current) problems.push({ field: "document_type", message: "has no sequence" })
  if (!Number.isSafeInteger(next_value) || next_value < 1) {
    problems.push({ field: "next_value", message: "must be a whole number from 1" })
  }
  if (!Number.isInteger(min_digits) || min_digits < 0 || min_digits > 20) {
    problems.push({ field: "min_digits", message: "must be a whole number from 0 to 20" })
  }
  check(problems)
  // Any number further on would stop an issue later, when the sequence gets there.
  const taken = rows<{ number: string }>(
    db,
    `SELECT number FROM documents WHERE organization_id = ? AND type = ? AND number IS NOT NULL
     ORDER BY length(number), number`,
    [organizationId(db), document_type]
  ).find(({ number }) => {
    const value = number.startsWith(prefix) ? number.slice(prefix.length) : ""
    return (
      /^\d+$/.test(value) &&
      Number(value) >= next_value &&
      formatNumber(prefix, Number(value), min_digits) === number
    )
  })
  if (taken) check([{ field: "next_value", message: `${taken.number} is already used` }])
  updateChanged(db, "number_sequences", current!, { prefix, next_value, min_digits }, actor)
}

export const imageQuery = (id: string): Query<string | null> => ({
  key: `image:${id}`,
  areas: ["settings"],
  read: (db) => getImage(db, id),
})

export const sequencesQuery: Query<Sequence[]> = {
  key: "sequences",
  areas: ["settings"],
  read: listSequences,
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
