import {
  calculateTotals,
  canTransition,
  minorDigits,
  MoneyError,
  parseDecimal,
  type Discount,
  type DocumentStatus,
  type DocumentTotals,
  type DocumentType,
  type Tax,
} from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { insert, row, rows, transaction, update, type Row } from "../query.ts"
import type { Area, Query } from "../store.ts"
import {
  check,
  find,
  groupBy,
  omit,
  organizationId,
  record,
  syncChildren,
  updateChanged,
  ValidationError,
  type Problem,
} from "./common.ts"
import { getParty, type Address, type Contact, type Exemption } from "./parties.ts"
import { getOrganization, type Organization } from "./settings.ts"
import { getTaxGroup, type Jurisdiction, type TaxGroup } from "./taxes.ts"

export type LineKind = "item" | "shipping"

export type DraftLine = {
  /** Made by the caller and kept from one save to the next. */
  id: string
  kind?: LineKind
  item_id?: string | null
  name?: string
  description?: string | null
  quantity?: string | null
  unit_label?: string | null
  unit_price?: string | null
  discount?: Discount | null
  tax_group_id?: string | null
}

/** The whole draft: anything left out is cleared or goes back to its default. */
export type DocumentDraft = {
  id?: string
  type: DocumentType
  party_id?: string | null
  source_document_id?: string | null
  issue_date?: string | null
  due_date?: string | null
  expires_on?: string | null
  currency?: string
  exchange_rate?: string
  po_number?: string | null
  discount?: Discount | null
  is_exempt?: boolean
  notes?: string | null
  terms?: string | null
  lines: DraftLine[]
}

export type OrganizationSnapshot = Omit<Organization, "id" | "logo" | "default_currency">

export type PartySnapshot = {
  name: string
  email: string | null
  phone: string | null
  contact: Omit<Contact, "id" | "is_primary"> | null
  billing_address: Omit<Address, "id" | "kind"> | null
  shipping_address: Omit<Address, "id" | "kind"> | null
  exemptions: Omit<Exemption, "id">[]
}

export type LineTax = {
  tax_rate_id: string | null
  name: string
  jurisdiction: Jurisdiction
  rate: string
  taxable_amount: number
  exempt_amount: number
  amount: number
}

export type DocumentLine = {
  id: string
  sort_order: number
  kind: LineKind
  item_id: string | null
  name: string
  description: string | null
  quantity: string | null
  unit_label: string | null
  unit_price: string | null
  discount_type: Discount["type"] | null
  discount_value: string | null
  tax_group_id: string | null
  tax_name: string | null
  amount: number
  discount_amount: number
  document_discount_amount: number
  net_amount: number
  tax_amount: number
  taxes: LineTax[]
}

type Totals = {
  subtotal: number
  discount_total: number
  shipping_total: number
  taxable_total: number
  exempt_total: number
  nontaxable_total: number
  tax_total: number
  total: number
}

export type DocumentRecord = Totals & {
  id: string
  type: DocumentType
  status: DocumentStatus
  number: string | null
  party_id: string | null
  source_document_id: string | null
  issue_date: string | null
  due_date: string | null
  expires_on: string | null
  currency: string
  exchange_rate: string
  po_number: string | null
  discount_type: Discount["type"] | null
  discount_value: string | null
  is_exempt: boolean
  organization_snapshot: OrganizationSnapshot | null
  party_snapshot: PartySnapshot | null
  notes: string | null
  terms: string | null
  issued_at: string | null
  accepted_at: string | null
  declined_at: string | null
  closed_at: string | null
  voided_at: string | null
}

/** A draft's totals, line amounts and taxes are worked out from the current rates as it's read. */
export type DocumentDetails = DocumentRecord & {
  party_name: string | null
  state: string
  paid: number
  credited: number
  balance: number
  lines: DocumentLine[]
}

export type DocumentListItem = {
  id: string
  type: DocumentType
  status: DocumentStatus
  number: string | null
  party_id: string | null
  party_name: string | null
  issue_date: string | null
  due_date: string | null
  expires_on: string | null
  currency: string
  total: number
  state: string
  balance: number
}

export type DocumentFilter = { type?: DocumentType; partyId?: string; status?: DocumentStatus }

export class StatusError extends Error {
  readonly from: DocumentStatus
  constructor(from: DocumentStatus, to: string) {
    super(`A document that is ${from} can't be ${to}`)
    this.name = "StatusError"
    this.from = from
  }
}

export function listDocuments(db: Database, filter: DocumentFilter = {}) {
  const where = ["1"]
  const params: SqlValue[] = []
  for (const [column, value] of [
    ["d.type", filter.type],
    ["d.party_id", filter.partyId],
    ["d.status", filter.status],
  ] as const) {
    if (value === undefined) continue
    where.push(`${column} = ?`)
    params.push(value)
  }
  return rows<DocumentListItem>(
    db,
    `SELECT d.id, d.type, d.status, d.number, d.party_id, p.name AS party_name, d.issue_date,
       d.due_date, d.expires_on, d.currency, d.total, s.state, b.balance
     FROM documents d
     JOIN document_states s ON s.document_id = d.id
     JOIN document_balances b ON b.document_id = d.id
     LEFT JOIN parties p ON p.id = d.party_id
     WHERE ${where.join(" AND ")}
     ORDER BY coalesce(d.issue_date, substr(d.created_at, 1, 10)) DESC, d.created_at DESC, d.number DESC`,
    params
  )
}

const text = (value: string | null | undefined) => value?.trim() || null

function isDate(value: string) {
  const time = Date.parse(`${value}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(time) &&
    new Date(time).toISOString().startsWith(value)
}

/** What is filled in but can't be read. Missing values are fine in a draft. */
function malformed(draft: DocumentDraft) {
  const problems: Problem[] = []
  const attempt = (field: string, run: () => unknown) => {
    try {
      run()
    } catch (error) {
      if (!(error instanceof MoneyError)) throw error
      problems.push({ field, message: error.message.slice(error.field.length + 1) })
    }
  }
  const number = (field: string, value: string | null | undefined) => {
    if (text(value)) attempt(field, () => parseDecimal(value!, field))
  }
  const discount = (field: string, value: Discount | null | undefined) => {
    number(`${field}.value`, value?.value)
    if (value?.type === "percent" && Number(value.value) > 100) {
      problems.push({ field: `${field}.value`, message: "can't be more than 100%" })
    }
  }
  for (const field of ["issue_date", "due_date", "expires_on"] as const) {
    const value = text(draft[field])
    if (value && !isDate(value)) problems.push({ field, message: "must be a date" })
  }
  if (draft.currency !== undefined) attempt("currency", () => minorDigits(draft.currency!))
  number("exchange_rate", draft.exchange_rate)
  discount("discount", draft.discount)
  draft.lines.forEach((line, i) => {
    number(`lines[${i}].quantity`, line.quantity)
    number(`lines[${i}].unit_price`, line.unit_price)
    discount(`lines[${i}].discount`, line.discount)
    if (draft.lines.findIndex((other) => other.id === line.id) !== i) {
      problems.push({ field: `lines[${i}].id`, message: "is used twice" })
    }
  })
  return problems
}

type Calculable = {
  id: string
  kind: LineKind
  quantity: string | null
  unit_price: string | null
  discount_type: string | null
  discount_value: string | null
  tax_group_id: string | null
}

type Header = {
  currency: string
  discount_type: string | null
  discount_value: string | null
  is_exempt: boolean
}

const discountOf = (type: string | null, value: string | null): Discount | null =>
  type && value ? { type: type as Discount["type"], value } : null

/** Totals of the lines under the current tax groups and rates, missing numbers counted as zero. */
function calculate(db: Database, header: Header, lines: Calculable[]) {
  const groups = new Map<string, TaxGroup>()
  const taxOf = (id: string | null): Tax | null => {
    if (!id) return null
    let group = groups.get(id)
    if (!group) {
      const found = getTaxGroup(db, id)
      if (!found) throw new ValidationError([{ field: "tax_group_id", message: "doesn't exist" }])
      groups.set(id, (group = found))
    }
    if (!group.rates.length) return null
    const parts = group.rates.map(({ id, name, rate }) => ({ id, name, rate }))
    return { id, name: group.name, parts }
  }
  try {
    const totals = calculateTotals({
      currency: header.currency,
      exempt: header.is_exempt,
      discount: discountOf(header.discount_type, header.discount_value),
      lines: lines.map((line) => ({
        id: line.id,
        kind: line.kind,
        quantity: line.quantity ?? "0",
        unitPrice: line.unit_price ?? "0",
        discount: discountOf(line.discount_type, line.discount_value),
        tax: taxOf(line.tax_group_id),
      })),
    })
    return { totals, groups }
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    const message = error.message.slice(error.field.length + 1)
    throw new ValidationError([{ field: error.field, message }])
  }
}

const columns = (totals: DocumentTotals): Totals => ({
  subtotal: totals.subtotal,
  discount_total: totals.discountTotal,
  shipping_total: totals.shippingTotal,
  taxable_total: totals.taxableTotal,
  exempt_total: totals.exemptTotal,
  nontaxable_total: totals.nontaxableTotal,
  tax_total: totals.taxTotal,
  total: totals.total,
})

const JURISDICTIONS: Jurisdiction[] = ["state", "county", "city", "other"]

// Stored line taxes have no order of their own, and the group they came from can change later.
const byJurisdiction = (a: LineTax, b: LineTax) =>
  JURISDICTIONS.indexOf(a.jurisdiction) - JURISDICTIONS.indexOf(b.jurisdiction) ||
  a.name.localeCompare(b.name)

/** The stored columns of each line that follow from the calculation, and its line taxes. */
function calculatedLines(totals: DocumentTotals, lines: Calculable[], groups: Map<string, TaxGroup>) {
  return totals.lines.map((line, i) => {
    const group = groups.get(lines[i].tax_group_id ?? "")
    const taxes: LineTax[] = line.taxParts.map((part) => {
      const rate = group!.rates.find(({ id }) => id === part.partId)!
      return {
        tax_rate_id: rate.id,
        name: rate.name,
        jurisdiction: rate.jurisdiction,
        rate: rate.rate,
        taxable_amount: part.taxable,
        exempt_amount: part.exempt,
        amount: part.amount,
      }
    })
    taxes.sort(byJurisdiction)
    return {
      amounts: {
        tax_name: group?.rates.length ? group.name : null,
        amount: line.amount,
        discount_amount: line.discount,
        document_discount_amount: line.documentDiscount,
        net_amount: line.net,
        tax_amount: line.tax,
      },
      taxes,
    }
  })
}

const storedLines = (db: Database, documentId: string) =>
  rows(db, "SELECT * FROM document_lines WHERE document_id = ? ORDER BY sort_order, id", [documentId])

const deleteLineTaxes = (db: Database, lineId: string) =>
  db.run("DELETE FROM line_taxes WHERE document_line_id = ?", [lineId])

// Before a draft line is deleted: its taxes go, and whatever it billed is free to bill again.
function releaseLine(db: Database, lineId: string, actor: string) {
  deleteLineTaxes(db, lineId)
  for (const table of ["time_entries", "expenses"]) {
    const billed = rows(db, `SELECT id FROM ${table} WHERE document_line_id = ?`, [lineId])
    for (const { id } of billed) update(db, table, String(id), { document_line_id: null }, actor)
  }
}

function requireDocument(db: Database, id: string) {
  const found = find(db, "documents", id)
  if (!found) throw new Error(`No document ${id}`)
  return found
}

/** Saves a new or existing draft and returns its id, writing only the rows that differ. */
export function saveDraft(db: Database, draft: DocumentDraft, actor = "local") {
  return transaction(db, () => {
    check(malformed(draft))
    const current = draft.id ? find(db, "documents", draft.id) : undefined
    if (current && current.status !== "draft") {
      throw new StatusError(current.status as DocumentStatus, "edited")
    }
    if (current && current.type !== draft.type) {
      throw new ValidationError([{ field: "type", message: "can't change" }])
    }
    const header = {
      party_id: draft.party_id || null,
      source_document_id: draft.source_document_id || null,
      issue_date: text(draft.issue_date),
      due_date: text(draft.due_date),
      expires_on: text(draft.expires_on),
      currency: draft.currency ?? getOrganization(db).default_currency,
      exchange_rate: text(draft.exchange_rate) ?? "1",
      po_number: text(draft.po_number),
      discount_type: draft.discount?.type ?? null,
      discount_value: text(draft.discount?.value),
      is_exempt: draft.is_exempt ?? false,
      notes: draft.notes || null,
      terms: draft.terms || null,
    }
    const lines = draft.lines.map((line, sort_order) => ({
      id: line.id,
      sort_order,
      kind: line.kind ?? "item",
      item_id: line.item_id || null,
      name: line.name ?? "",
      description: line.description || null,
      quantity: text(line.quantity),
      unit_label: line.unit_label || null,
      unit_price: text(line.unit_price),
      discount_type: line.discount?.type ?? null,
      discount_value: text(line.discount?.value),
      tax_group_id: line.tax_group_id || null,
    }))
    const { totals } = calculate(db, header, lines)

    const values = { ...header, ...columns(totals) }
    let id: string
    if (current) {
      id = String(current.id)
      updateChanged(db, "documents", current, values, actor)
    } else {
      const fields = { ...values, id: draft.id, type: draft.type }
      id = insert(db, "documents", { organization_id: organizationId(db), ...fields }, actor)
    }
    // A draft stores only what a line says by itself; shares of the discount and tax are set at issue.
    syncChildren(db, {
      table: "document_lines",
      parent: "document_id",
      parentId: id,
      actor,
      beforeDelete: (lineId) => releaseLine(db, lineId, actor),
      values: lines.map((line, i) => ({
        ...line,
        tax_name: null,
        amount: totals.lines[i].amount,
        discount_amount: totals.lines[i].discount,
        document_discount_amount: 0,
        net_amount: 0,
        tax_amount: 0,
      })),
    })
    return id
  })
}

export function deleteDraft(db: Database, id: string, actor = "local") {
  transaction(db, () => {
    const current = requireDocument(db, id)
    if (current.status !== "draft") throw new StatusError(current.status as DocumentStatus, "deleted")
    for (const line of storedLines(db, id)) {
      releaseLine(db, String(line.id), actor)
      db.run("DELETE FROM document_lines WHERE id = ?", [line.id])
    }
    for (const other of rows(db, "SELECT id FROM documents WHERE source_document_id = ?", [id])) {
      update(db, "documents", String(other.id), { source_document_id: null }, actor)
    }
    db.run("DELETE FROM documents WHERE id = ?", [id])
  })
}

function addEvent(db: Database, document: Row, type: string, data: object | null, actor: string) {
  const event = {
    organization_id: organizationId(db),
    document_id: document.id,
    party_id: document.party_id,
    type,
    actor,
    data: data && JSON.stringify(data),
  }
  insert(db, "events", event, actor)
}

function organizationSnapshot(db: Database): OrganizationSnapshot {
  // The logo stays out: a data URL in every document, and again in its history, would swell the file.
  return omit(getOrganization(db), "id", "logo", "default_currency")
}

function partySnapshot(db: Database, partyId: string, exempt: boolean, on: string): PartySnapshot {
  const { name, email, phone, contacts, addresses, exemptions } = getParty(db, partyId)!
  const address = (kind: Address["kind"]) => {
    const found = addresses.find((candidate) => candidate.kind === kind)
    return found ? omit(found, "id", "kind") : null
  }
  const contact = contacts.find((candidate) => candidate.is_primary)
  return {
    name,
    email,
    phone,
    contact: contact
      ? { name: contact.name, email: contact.email, phone: contact.phone, role: contact.role }
      : null,
    billing_address: address("billing"),
    shipping_address: address("shipping"),
    exemptions: exempt
      ? exemptions
          .filter((exemption) => !exemption.expires_on || exemption.expires_on >= on)
          .map((exemption) => omit(exemption, "id"))
      : [],
  }
}

const formatNumber = (prefix: string, value: number, digits: number) =>
  prefix + String(value).padStart(digits, "0")

/** Fixes a draft as it stands, under today's tax rates, and gives it the next number. */
export function issueDocument(db: Database, id: string, actor = "local") {
  return transaction(db, () => {
    const document = requireDocument(db, id)
    const status = document.status as DocumentStatus
    if (!canTransition(document.type as DocumentType, status, "issued")) {
      throw new StatusError(status, "issued")
    }
    const lines = storedLines(db, id) as unknown as (Calculable & Row)[]
    const sequence = row(
      db,
      "SELECT * FROM number_sequences WHERE organization_id = ? AND document_type = ?",
      [document.organization_id, document.type]
    )

    const problems: Problem[] = []
    const required = (field: string, value: unknown) => {
      if (value == null || value === "") problems.push({ field, message: "is required" })
    }
    required("party_id", document.party_id)
    required("issue_date", document.issue_date)
    if (!lines.length) problems.push({ field: "lines", message: "needs at least one line" })
    lines.forEach((line, i) => {
      required(`lines[${i}].quantity`, line.quantity)
      required(`lines[${i}].unit_price`, line.unit_price)
      const group = line.tax_group_id ? getTaxGroup(db, line.tax_group_id) : null
      if (group && !group.rates.length) {
        problems.push({ field: `lines[${i}].tax_group_id`, message: "has no rates" })
      }
    })
    let number = ""
    if (!sequence) {
      problems.push({ field: "number", message: "has no sequence for this type" })
    } else {
      number = formatNumber(
        String(sequence.prefix),
        Number(sequence.next_value),
        Number(sequence.min_digits)
      )
      const taken = row(
        db,
        "SELECT 1 FROM documents WHERE organization_id = ? AND type = ? AND number = ?",
        [document.organization_id, document.type, number]
      )
      if (taken) problems.push({ field: "number", message: `${number} is already used` })
    }
    check(problems)

    const header = { ...document, is_exempt: Boolean(document.is_exempt) } as unknown as Header
    const { totals, groups } = calculate(db, header, lines)
    calculatedLines(totals, lines, groups).forEach(({ amounts, taxes }, i) => {
      const line = lines[i]
      const item = line.item_id ? find(db, "items", String(line.item_id)) : undefined
      updateChanged(
        db,
        "document_lines",
        line,
        {
          ...amounts,
          name: String(line.name) || String(item?.name ?? ""),
          unit_label: line.unit_label ?? item?.unit_label,
        },
        actor
      )
      deleteLineTaxes(db, line.id)
      for (const tax of taxes) {
        const fields = { organization_id: document.organization_id, document_line_id: line.id }
        insert(db, "line_taxes", { ...fields, ...tax }, actor)
      }
    })

    const snapshot = partySnapshot(
      db,
      String(document.party_id),
      header.is_exempt,
      String(document.issue_date)
    )
    update(
      db,
      "documents",
      id,
      {
        ...columns(totals),
        organization_snapshot: JSON.stringify(organizationSnapshot(db)),
        party_snapshot: JSON.stringify(snapshot),
        status: "issued",
        number,
        issued_at: new Date().toISOString(),
      },
      actor
    )
    const next = Number(sequence!.next_value) + 1
    update(db, "number_sequences", String(sequence!.id), { next_value: next }, actor)
    addEvent(db, document, "issued", { number, total: totals.total }, actor)
    return number
  })
}

function move(
  db: Database,
  id: string,
  to: DocumentStatus,
  timestamp: string,
  event: string,
  actor: string
) {
  transaction(db, () => {
    const document = requireDocument(db, id)
    const from = document.status as DocumentStatus
    if (!canTransition(document.type as DocumentType, from, to)) throw new StatusError(from, event)
    update(db, "documents", id, { status: to, [timestamp]: new Date().toISOString() }, actor)
    addEvent(db, document, event, null, actor)
  })
}

export const voidDocument = (db: Database, id: string, actor = "local") =>
  move(db, id, "void", "voided_at", "voided", actor)

export const acceptQuote = (db: Database, id: string, actor = "local") =>
  move(db, id, "accepted", "accepted_at", "accepted", actor)

export const declineQuote = (db: Database, id: string, actor = "local") =>
  move(db, id, "declined", "declined_at", "declined", actor)

export const closePurchaseOrder = (db: Database, id: string, actor = "local") =>
  move(db, id, "closed", "closed_at", "closed", actor)

export function getDocument(db: Database, id: string): DocumentDetails | null {
  const found = find(db, "documents", id)
  if (!found) return null
  const view = row(
    db,
    `SELECT p.name AS party_name, s.state, b.paid, b.credited, b.balance
     FROM documents d
     JOIN document_states s ON s.document_id = d.id
     JOIN document_balances b ON b.document_id = d.id
     LEFT JOIN parties p ON p.id = d.party_id
     WHERE d.id = ?`,
    [id]
  ) as unknown as Pick<DocumentDetails, "party_name" | "state" | "paid" | "credited" | "balance">

  const document = record<DocumentRecord>(found, ["is_exempt"])
  for (const column of ["organization_snapshot", "party_snapshot"] as const) {
    const json = found[column]
    document[column] = json ? JSON.parse(String(json)) : null
  }

  const taxes = groupBy(
    rows(
      db,
      `SELECT t.* FROM line_taxes t JOIN document_lines l ON l.id = t.document_line_id
       WHERE l.document_id = ?`,
      [id]
    ),
    (tax) => String(tax.document_line_id)
  )
  const lines = storedLines(db, id).map((line) => {
    const own = (taxes.get(String(line.id)) ?? []).map(
      (tax) => omit(record<Row>(tax), "id", "document_line_id") as unknown as LineTax
    )
    const fields = omit(record<Row>(line), "document_id") as unknown as DocumentLine
    return { ...fields, taxes: own.sort(byJurisdiction) }
  })

  if (document.status !== "draft") return { ...document, ...view, lines }

  const { totals, groups } = calculate(db, document, lines)
  const calculated = calculatedLines(totals, lines, groups)
  return {
    ...document,
    ...columns(totals),
    ...view,
    balance: totals.total - view.paid - view.credited,
    lines: lines.map((line, i) => ({ ...line, ...calculated[i].amounts, taxes: calculated[i].taxes })),
  }
}

// A state can turn on payments, receipts (stock and whether an item is tracked) and today's date.
const READS: Area[] = ["documents", "parties", "payments", "stock", "items"]

export const documentsQuery = (filter: DocumentFilter = {}): Query<DocumentListItem[]> => ({
  key: `documents:${filter.type ?? ""}:${filter.partyId ?? ""}:${filter.status ?? ""}`,
  areas: READS,
  daily: true,
  read: (db) => listDocuments(db, filter),
})

export const documentQuery = (id: string): Query<DocumentDetails | null> => ({
  key: `document:${id}`,
  areas: [...READS, "taxes"],
  daily: true,
  read: (db) => getDocument(db, id),
})
