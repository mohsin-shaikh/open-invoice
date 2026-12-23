import { minorDigits, MoneyError, parseDecimal } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { listItems, saveItem, type ItemInput } from "../../db/repos/items"
import { listParties, partyTaxIdProblem, saveParty, type PartyInput } from "../../db/repos/parties"
import { getOrganization } from "../../db/repos/settings"
import { CsvError, fromCsv } from "../csv"

export type ImportKind = "parties" | "items"

export type ImportRow = {
  line: number
  name: string
  action: "add" | "skip" | "error"
  reason: string
  party?: PartyInput
  item?: ItemInput
}

export type ImportPlan =
  | { ok: false; reason: string }
  | { ok: true; rows: ImportRow[] }

const PARTY_REQUIRED = ["name"] as const
const ITEM_REQUIRED = ["name", "type"] as const

const fold = (value: string) => value.trim().toLowerCase()

const cell = (row: readonly string[], index: number | undefined) =>
  index === undefined ? "" : (row[index] ?? "").trim()

function headersOf(row: readonly string[]) {
  const found = new Map<string, number>()
  row.forEach((name, index) => {
    const key = fold(name)
    if (key && !found.has(key)) found.set(key, index)
  })
  return found
}

function missingHeader(headers: Map<string, number>, required: readonly string[]) {
  return required.find((name) => !headers.has(name))
}

function yesNo(value: string, field: string): boolean | string {
  const folded = fold(value)
  if (folded === "yes") return true
  if (folded === "no") return false
  return `${field} must be yes or no`
}

function currencyCode(value: string): string | null {
  if (!value) return null
  const code = value.trim().toUpperCase()
  try {
    minorDigits(code)
    return code
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    return null
  }
}

function decimal(value: string): string | null {
  if (!value) return null
  try {
    parseDecimal(value, "value")
    return value.trim()
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    return null
  }
}

function existingNames(names: readonly string[]) {
  return new Set(names.map(fold))
}

function planPartyRow(
  row: readonly string[],
  line: number,
  headers: Map<string, number>,
  taken: Set<string>,
): ImportRow {
  const name = cell(row, headers.get("name"))
  if (!name) return { line, name, action: "error", reason: "Name is required" }

  const email = cell(row, headers.get("email"))
  const phone = cell(row, headers.get("phone"))
  const notes = cell(row, headers.get("notes"))
  const currencyText = cell(row, headers.get("currency"))
  const currency = currencyCode(currencyText)
  if (currencyText && !currency) {
    return { line, name, action: "error", reason: "Currency isn't a currency code" }
  }

  const taxId = cell(row, headers.get("tax_id"))
  const taxIdProblem = partyTaxIdProblem(taxId)
  if (taxIdProblem) return { line, name, action: "error", reason: `Tax ID ${taxIdProblem}` }

  const hasClient = headers.has("client")
  const hasSupplier = headers.has("supplier")
  let is_client = !hasClient && !hasSupplier
  let is_supplier = false
  if (hasClient) {
    const flag = yesNo(cell(row, headers.get("client")), "Client")
    if (typeof flag === "string") return { line, name, action: "error", reason: flag }
    is_client = flag
  }
  if (hasSupplier) {
    const flag = yesNo(cell(row, headers.get("supplier")), "Supplier")
    if (typeof flag === "string") return { line, name, action: "error", reason: flag }
    is_supplier = flag
  }
  if (!is_client && !is_supplier) {
    return { line, name, action: "error", reason: "A row must be a client, a supplier, or both" }
  }

  if (taken.has(fold(name))) {
    return { line, name, action: "skip", reason: "A client or supplier with this name already exists" }
  }
  taken.add(fold(name))
  return {
    line,
    name,
    action: "add",
    reason: is_client && is_supplier ? "Add as a client and supplier" : is_supplier ? "Add as a supplier" : "Add as a client",
    party: {
      name,
      email: email || null,
      phone: phone || null,
      tax_id: taxId || null,
      notes: notes || null,
      currency,
      is_client,
      is_supplier,
    },
  }
}

function planItemRow(
  row: readonly string[],
  line: number,
  headers: Map<string, number>,
  taken: Set<string>,
  businessCurrency: string,
): ImportRow {
  const name = cell(row, headers.get("name"))
  if (!name) return { line, name, action: "error", reason: "Name is required" }

  const typeText = fold(cell(row, headers.get("type")))
  if (typeText !== "service" && typeText !== "product") {
    return { line, name, action: "error", reason: "Type must be service or product" }
  }

  const description = cell(row, headers.get("description"))
  const sku = cell(row, headers.get("sku"))
  const unit = cell(row, headers.get("unit"))
  const priceText = cell(row, headers.get("price"))
  const costText = cell(row, headers.get("cost"))
  const currencyText = cell(row, headers.get("currency"))
  const taxableText = cell(row, headers.get("taxable"))

  const price = decimal(priceText)
  if (priceText && price === null) {
    return { line, name, action: "error", reason: "Price must be a number such as 12.50" }
  }
  const cost = decimal(costText)
  if (costText && cost === null) {
    return { line, name, action: "error", reason: "Cost must be a number such as 12.50" }
  }

  const currency = currencyText ? currencyCode(currencyText) : businessCurrency
  if (!currency) return { line, name, action: "error", reason: "Currency isn't a currency code" }

  let is_taxable = true
  if (taxableText) {
    const flag = yesNo(taxableText, "Taxable")
    if (typeof flag === "string") return { line, name, action: "error", reason: flag }
    is_taxable = flag
  }

  if (taken.has(fold(name))) {
    return { line, name, action: "skip", reason: "An item with this name already exists" }
  }
  taken.add(fold(name))
  return {
    line,
    name,
    action: "add",
    reason: `Add as a ${typeText}`,
    item: {
      type: typeText,
      name,
      description: description || null,
      sku: sku || null,
      unit_label: unit || null,
      cost,
      is_taxable,
      prices: price ? [{ currency, unit_price: price }] : undefined,
    },
  }
}

export function planImport(text: string, kind: ImportKind, db: Database): ImportPlan {
  let table: string[][]
  try {
    table = fromCsv(text)
  } catch (error) {
    if (error instanceof CsvError) return { ok: false, reason: error.message }
    throw error
  }
  if (!table.length) return { ok: false, reason: "The file has no header row." }

  const headers = headersOf(table[0])
  const required = kind === "items" ? ITEM_REQUIRED : PARTY_REQUIRED
  const missing = missingHeader(headers, required)
  if (missing) return { ok: false, reason: `The file is missing the ${missing} column.` }

  const taken =
    kind === "items"
      ? existingNames(listItems(db, { includeArchived: true }).map((item) => item.name))
      : existingNames(listParties(db, { includeArchived: true }).map((party) => party.name))
  const currency = getOrganization(db).default_currency
  const rows: ImportRow[] = []
  table.slice(1).forEach((row, index) => {
    const line = index + 2
    rows.push(
      kind === "items"
        ? planItemRow(row, line, headers, taken, currency)
        : planPartyRow(row, line, headers, taken),
    )
  })
  return { ok: true, rows }
}

export function writeImport(db: Database, rows: readonly ImportRow[], actor: string) {
  for (const row of rows) {
    if (row.action !== "add") continue
    if (row.party) saveParty(db, row.party, actor)
    if (row.item) saveItem(db, row.item, actor)
  }
}
