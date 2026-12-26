import {
  calculateTotals,
  canTransition,
  formatMoney,
  minorDigits,
  MoneyError,
  parseDecimal,
  type Discount,
  type DocumentStatus,
  type DocumentTotals,
  type DocumentType,
  type Tax,
  compareTaxLevels,
  type CountryPack,
} from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { insert, row, rows, transaction, update, type Row } from "../query.ts"
import type { Area, Query } from "../store.ts"
import {
  addDays,
  check,
  find,
  groupBy,
  isDate,
  omit,
  organizationId,
  record,
  syncChildren,
  text,
  updateChanged,
  ValidationError,
  type Problem,
  type ProblemInput,
} from "./common.ts"
import { getParty, type Address, type Contact, type Exemption } from "./parties.ts"
import {
  businessPack,
  formatNumber,
  getOrganization,
  getSetting,
  type Organization,
  type Settings,
} from "./settings.ts"
import {
  exemptionsFor,
  getTaxGroup,
  groupRates,
  suggestTaxGroup,
  type Jurisdiction,
  type TaxGroup,
} from "./taxes.ts"
import { returnStock, reverseStock, sellStock, stockProblems } from "./stock.ts"
import { findWork, freeWork, linkedWork, workKinds, type WorkIds } from "./work.ts"

export type { WorkIds }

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
  /** The time and expenses it bills. Saving links what's named here and never unlinks. */
  billed?: WorkIds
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
  /** The schedule that made it, and for which date. Set when the draft is first saved, then kept. */
  schedule_id?: string | null
  schedule_date?: string | null
  lines: DraftLine[]
}

export type OrganizationSnapshot = Omit<Organization, "id" | "default_currency"> &
  Pick<Settings, "accent_color" | "layout" | "paper_size">

export type PartySnapshot = {
  name: string
  email: string | null
  phone: string | null
  tax_id: string | null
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
  /** Only on a line that bills work. */
  billed?: WorkIds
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
  schedule_id: string | null
  schedule_date: string | null
}

/**
 * A draft is read as issuing it now would leave it: totals and taxes from the current rates, both
 * snapshots from the current records, and a blank line name or unit taken from its item.
 */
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

export type DocumentFilter = {
  type?: DocumentType
  partyId?: string
  status?: DocumentStatus
  /** Made from this document, such as an invoice's credit notes. */
  sourceId?: string
  scheduleId?: string
}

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
    ["d.source_document_id", filter.sourceId],
    ["d.schedule_id", filter.scheduleId],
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

/** What is filled in but can't be read. Missing values are fine in a draft. */
export function malformed(draft: DocumentDraft) {
  const problems: ProblemInput[] = []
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
  type: string
  source_document_id: string | null
  currency: string
  discount_type: string | null
  discount_value: string | null
  is_exempt: boolean
}

const discountOf = (type: string | null, value: string | null): Discount | null =>
  type && value ? { type: type as Discount["type"], value } : null

/**
 * The tax groups a credit note's invoice used, with the rates it was issued with, so the note gives
 * back what was charged even if the rates have changed since. Empty for any other document.
 */
function invoiceTaxes(db: Database, { type, source_document_id }: Header) {
  const groups = new Map<string, TaxGroup>()
  if (type !== "credit_note" || !source_document_id) return groups
  const taxes = rows<LineTax & { tax_group_id: string; tax_name: string; tax_rate_id: string }>(
    db,
    `SELECT l.tax_group_id, l.tax_name, t.tax_rate_id, t.name, t.jurisdiction, t.rate
     FROM documents d
     JOIN document_lines l ON l.document_id = d.id
     JOIN line_taxes t ON t.document_line_id = l.id
     WHERE d.id = ? AND d.type IN ('invoice', 'sales_receipt') AND d.status <> 'draft'
       AND l.tax_group_id IS NOT NULL`,
    [source_document_id]
  )
  const order = byJurisdiction(businessPack(db))
  for (const [id, own] of groupBy(taxes, (tax) => tax.tax_group_id)) {
    // Stored taxes keep no order, and it decides who gets an odd cent: the group's own, as at issue.
    const ids = groupRates(db, id).map((rate) => rate.id)
    const place = (rate: string) => (ids.includes(rate) ? ids.indexOf(rate) : ids.length)
    const rates = new Map(
      own.sort(order).map(({ tax_rate_id, name, jurisdiction, rate }) => [
        tax_rate_id,
        { id: tax_rate_id, name, jurisdiction, rate, archived_at: null },
      ])
    )
    groups.set(id, {
      id,
      name: own[0].tax_name,
      archived_at: null,
      rates: [...rates.values()].sort((a, b) => place(a.id) - place(b.id)),
    })
  }
  return groups
}

/** Totals of the lines under the current tax groups and rates, missing numbers counted as zero. */
function calculate(db: Database, header: Header, lines: Calculable[]) {
  const groups = invoiceTaxes(db, header)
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

// Stored line taxes have no order of their own, and the group they came from can change later.
function byJurisdiction(pack: CountryPack) {
  const levels = compareTaxLevels(pack)
  return (a: LineTax, b: LineTax) => levels(a.jurisdiction, b.jurisdiction) || a.name.localeCompare(b.name)
}

/** The stored columns of each line that follow from the calculation, and its line taxes. */
function calculatedLines(
  pack: CountryPack,
  totals: DocumentTotals,
  lines: Calculable[],
  groups: Map<string, TaxGroup>
) {
  const order = byJurisdiction(pack)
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
    taxes.sort(order)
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
  freeWork(db, lineId, actor)
}

/**
 * What stops the draft holding the work it would hold once saved: what its remaining lines bill
 * already, and what its lines name in `billed`.
 */
function billedProblems(db: Database, draft: DocumentDraft, header: { party_id: string | null; currency: string }) {
  const current = draft.id ? find(db, "documents", draft.id) : undefined
  const stored = current ? linkedWork(db, String(current.id)) : new Map<string, WorkIds>()
  const kept = new Set(draft.lines.map((line) => line.id))
  const problems = new Map<string, string>()
  // The draft's own links: the client and currency they were made for can't move from under them.
  if ([...stored.keys()].some((id) => kept.has(id))) {
    if (header.party_id !== current!.party_id) {
      problems.set("party_id", "can't change while the invoice has billed work")
    }
    if (header.currency !== current!.currency) {
      problems.set("currency", "can't change while the invoice has billed work")
    }
  }
  const claimed = new Set<string>()
  draft.lines.forEach((line, i) => {
    for (const [kind] of workKinds) {
      for (const id of new Set(line.billed?.[kind])) {
        const problem = (message: string) => problems.set(`lines[${i}].billed`, message)
        if (draft.type !== "invoice") {
          problem("work can only go on an invoice")
          continue
        }
        const work = findWork(db, kind, id)
        if (!work) {
          problem("work has been deleted since")
          continue
        }
        // A line removed by this same save gives its work up first.
        const elsewhere = work.document_line_id !== line.id && kept.has(work.document_line_id ?? "")
        const taken = work.document_line_id !== null && !stored.has(work.document_line_id)
        if (claimed.has(id) || elsewhere || taken) {
          problem("work is already on another invoice line")
          continue
        }
        claimed.add(id)
        if (work.document_line_id === line.id) continue
        if (!work.is_billable) problem("work isn't billable")
        if (work.running) problem("work is a timer that's still running")
        if (work.client_id !== header.party_id && !problems.has("party_id")) {
          problems.set("party_id", "isn't the billed work's client")
        }
        if (work.currency !== header.currency && !problems.has("currency")) {
          problems.set("currency", `must be ${work.currency}, as the billed work is`)
        }
      }
    }
  })
  return [...problems].map(([field, message]) => ({ field, message }))
}

function requireDocument(db: Database, id: string) {
  const found = find(db, "documents", id)
  if (!found) throw new Error(`No document ${id}`)
  return found
}

/** The columns a draft would be stored with, and their totals. Refuses what can't be saved. */
function prepare(db: Database, draft: DocumentDraft) {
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
    // Paid on the spot, so never due.
    due_date: draft.type === "sales_receipt" ? null : text(draft.due_date),
    expires_on: text(draft.expires_on),
    currency: draft.currency ?? getOrganization(db).default_currency,
    exchange_rate: text(draft.exchange_rate) ?? "1",
    po_number: text(draft.po_number),
    discount_type: draft.discount?.type ?? null,
    discount_value: text(draft.discount?.value),
    is_exempt: draft.is_exempt ?? false,
    notes: draft.notes || null,
    terms: draft.terms || null,
    schedule_id: (current ? (current.schedule_id as string | null) : draft.schedule_id) || null,
    schedule_date: (current ? (current.schedule_date as string | null) : draft.schedule_date) || null,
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
  const { totals } = calculate(db, { ...header, type: draft.type }, lines)
  return { current, header, lines, totals }
}

/** Saves a new or existing draft and returns its id, writing only the rows that differ. */
export function saveDraft(db: Database, draft: DocumentDraft, actor = "local") {
  return transaction(db, () => {
    const { current, header, lines, totals } = prepare(db, draft)
    check(billedProblems(db, draft, header))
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
    for (const line of draft.lines) {
      for (const [kind, table] of workKinds) {
        for (const workId of new Set(line.billed?.[kind])) {
          if (findWork(db, kind, workId)!.document_line_id === line.id) continue
          update(db, table, workId, { document_line_id: line.id }, actor)
        }
      }
    }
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

/** `at` is when it happened, for what the server tells of. */
export function addEvent(db: Database, document: Row, type: string, data: object | null, actor: string, at?: string) {
  // One write can add several within a millisecond, so their times alone don't order them.
  const { before } = row(
    db,
    "SELECT count(*) AS before FROM events WHERE document_id IS ? AND party_id IS ?",
    [document.id, document.party_id]
  )!
  const event = {
    sort_order: before,
    organization_id: organizationId(db),
    document_id: document.id,
    party_id: document.party_id,
    type,
    actor,
    data: data && JSON.stringify(data),
    created_at: at,
  }
  insert(db, "events", event, actor)
}

function organizationSnapshot(db: Database): OrganizationSnapshot {
  // The logo is an ID, so the picture itself is stored once.
  return {
    ...omit(getOrganization(db), "id", "default_currency"),
    accent_color: getSetting(db, "accent_color"),
    layout: getSetting(db, "layout"),
    paper_size: getSetting(db, "paper_size"),
  }
}

function partySnapshot(db: Database, partyId: string, exempt: boolean, on: string): PartySnapshot {
  const { name, email, phone, tax_id, contacts, addresses, exemptions } = getParty(db, partyId)!
  const address = (kind: Address["kind"]) => {
    const found = addresses.find((candidate) => candidate.kind === kind)
    return found ? omit(found, "id", "kind") : null
  }
  const contact = contacts.find((candidate) => candidate.is_primary)
  return {
    name,
    email,
    phone,
    tax_id,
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

type StoredLine = Calculable & Row

const headerOf = (document: Row) =>
  ({ ...document, is_exempt: Boolean(document.is_exempt) }) as unknown as Header

const itemOf = (db: Database, id: unknown) => (id ? find(db, "items", String(id)) : undefined)

/** The line's own name and unit, else its item's. */
export function lineLabels(db: Database, line: Record<string, unknown>) {
  const item = itemOf(db, line.item_id)
  const own = String(line.name ?? "")
  return {
    name: own.trim() ? own : String(item?.name ?? ""),
    unit_label: (line.unit_label ?? item?.unit_label ?? null) as string | null,
  }
}

/**
 * A quote's net (before tax), and the net of its issued and its draft invoices. `except` leaves one
 * invoice out.
 */
export function quoteAmounts(db: Database, quote_id: string, except?: string) {
  const net = (status: string) =>
    `(SELECT coalesce(sum(i.total - i.tax_total), 0) FROM documents i
      WHERE i.source_document_id = d.id AND i.type = 'invoice' AND i.status = '${status}'
        AND i.id IS NOT ?1)`
  return row<{ net: number; invoiced: number; drafted: number }>(
    db,
    `SELECT d.total - d.tax_total AS net, ${net("issued")} AS invoiced, ${net("draft")} AS drafted
     FROM documents d WHERE d.id = ?2`,
    [except ?? null, quote_id]
  )!
}

/** Everything that stops a draft being issued, and what is worth a second look. */
function issueProblems(db: Database, document: Row) {
  const lines = storedLines(db, String(document.id)) as unknown as StoredLine[]
  const sequence = row(
    db,
    "SELECT * FROM number_sequences WHERE organization_id = ? AND document_type = ?",
    [document.organization_id, document.type]
  )

  const problems: ProblemInput[] = []
  const required = (field: string, value: unknown) => {
    if (value == null || String(value).trim() === "") {
      problems.push({ field, message: "is required" })
    }
  }
  required("organization.name", getOrganization(db).name)
  const source = document.source_document_id
    ? find(db, "documents", String(document.source_document_id))
    : undefined
  const credited =
    document.type === "credit_note" && (source?.type === "invoice" || source?.type === "sales_receipt")
      ? source
      : undefined
  // A sale on the spot needs no customer, and nor do the goods that come back from it.
  const spot = document.type === "sales_receipt" || credited?.type === "sales_receipt"
  if (!spot) required("party_id", document.party_id)
  if (document.type === "purchase_order" && document.party_id) {
    if (!find(db, "parties", String(document.party_id))?.is_supplier) {
      problems.push({ field: "party_id", message: "isn't a supplier" })
    }
  }
  if (spot && document.is_exempt && !document.party_id) {
    problems.push({ field: "is_exempt", message: "needs a customer" })
  }
  required("issue_date", document.issue_date)
  if (!lines.length) problems.push({ field: "lines", message: "needs at least one line" })
  const charged = invoiceTaxes(db, headerOf(document))
  lines.forEach((line, i) => {
    required(`lines[${i}].name`, lineLabels(db, line).name)
    required(`lines[${i}].quantity`, line.quantity)
    required(`lines[${i}].unit_price`, line.unit_price)
    const group = line.tax_group_id ? getTaxGroup(db, line.tax_group_id) : null
    if (group && !group.rates.length && !charged.has(group.id)) {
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
  const quoted = document.type === "invoice" && source?.type === "quote" ? source : undefined
  if (quoted) {
    if (quoted.status !== "issued" && quoted.status !== "accepted") {
      problems.push({ field: "source_document_id", message: `is ${quoted.status}` })
    }
    if (document.party_id && document.party_id !== quoted.party_id) {
      problems.push({ field: "party_id", message: "isn't the quote's client" })
    }
    if (document.currency !== quoted.currency) {
      problems.push({ field: "currency", message: `must be ${quoted.currency}` })
    }
  }
  if (credited) {
    if (credited.status !== "issued") {
      problems.push({ field: "source_document_id", message: `is ${credited.status}` })
    }
    if (credited.type === "sales_receipt") {
      // The receipt's customer, or nobody, as it has.
      if (document.party_id !== credited.party_id) {
        problems.push({ field: "party_id", message: "isn't the receipt's customer" })
      }
    } else if (document.party_id && document.party_id !== credited.party_id) {
      problems.push({ field: "party_id", message: "isn't the invoice's client" })
    }
    if (document.currency !== credited.currency) {
      problems.push({ field: "currency", message: `must be ${credited.currency}` })
    }
  }
  try {
    const { totals } = calculate(db, headerOf(document), lines)
    if (
      credited?.status === "issued" &&
      totals.total > creditable(db, String(credited.id), String(document.id))
    ) {
      const message = `come to more than is left to credit on ${credited.number}`
      problems.push({ field: "lines", message })
    }
    if (quoted && document.currency === quoted.currency) {
      const { net, invoiced } = quoteAmounts(db, String(quoted.id), String(document.id))
      const left = Math.max(0, net - invoiced)
      if (totals.total - totals.taxTotal > left) {
        const amount = formatMoney(left, String(quoted.currency))
        const message = `come to more before tax than the ${amount} left of ${quoted.number}; work beyond the quote goes on its own invoice`
        problems.push({ field: "lines", message })
      }
    }
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    for (const { field, message } of error.problems) {
      problems.push({ field: field.replace("unitPrice", "unit_price"), message })
    }
  }

  const issued = document.issue_date ? String(document.issue_date) : ""
  if (document.due_date && issued && String(document.due_date) < issued) {
    problems.push({ field: "due_date", message: "is before the issue date", level: "warning" })
  }
  problems.push(...stockProblems(db, document.type as DocumentType, lines))
  const party =
    document.is_exempt && document.party_id ? getParty(db, String(document.party_id)) : null
  if (
    party &&
    !exemptionsFor(party).some(
      (e) => e.certificate_number?.trim() && (!e.expires_on || e.expires_on >= issued)
    )
  ) {
    const message = "the client's exemption certificate is missing or expired"
    problems.push({ field: "is_exempt", message, level: "warning" })
  }
  return { problems, lines, sequence, number }
}

function requireIssuable(db: Database, id: string) {
  const document = requireDocument(db, id)
  const status = document.status as DocumentStatus
  if (!canTransition(document.type as DocumentType, status, "issued")) {
    throw new StatusError(status, "issued")
  }
  return document
}

export function checkIssue(db: Database, id: string): Problem[] {
  const { problems } = issueProblems(db, requireIssuable(db, id))
  return problems.map((problem) => ({ level: "error", ...problem }))
}

const isReceipt = (db: Database, id: unknown) =>
  Boolean(id) && find(db, "documents", String(id))?.type === "sales_receipt"

/**
 * Fixes a draft as it stands, under today's tax rates, and gives it the next number. A credit note
 * puts its goods back in stock only if asked. Sales receipts and their credit notes are issued in
 * sales.ts, with their money.
 */
export function issueDocument(
  db: Database,
  id: string,
  actor = "local",
  { restock = false }: { restock?: boolean } = {}
) {
  const document = requireDocument(db, id)
  if (document.type === "sales_receipt") {
    check([{ field: "type", message: "is a sales receipt, which is issued by taking payment" }])
  }
  if (document.type === "credit_note" && isReceipt(db, document.source_document_id)) {
    check([{ field: "type", message: "is a sales receipt's credit note, which is issued with its refund" }])
  }
  return issueAnyDocument(db, id, restock, actor)
}

/** `issueDocument` for any type: the money a receipt and its returns need is up to the caller. */
export function issueAnyDocument(db: Database, id: string, restock: boolean, actor: string) {
  return transaction(db, () => {
    const document = requireIssuable(db, id)
    const { problems, lines, sequence, number } = issueProblems(db, document)
    check(problems.filter((problem) => problem.level !== "warning"))

    const header = headerOf(document)
    const { totals, groups } = calculate(db, header, lines)
    calculatedLines(businessPack(db), totals, lines, groups).forEach(({ amounts, taxes }, i) => {
      const line = lines[i]
      const values = { ...amounts, ...lineLabels(db, line) }
      updateChanged(db, "document_lines", line, values, actor)
      deleteLineTaxes(db, line.id)
      for (const tax of taxes) {
        const fields = { organization_id: document.organization_id, document_line_id: line.id }
        insert(db, "line_taxes", { ...fields, ...tax }, actor)
      }
    })

    const snapshot = document.party_id
      ? partySnapshot(db, String(document.party_id), header.is_exempt, String(document.issue_date))
      : null
    update(
      db,
      "documents",
      id,
      {
        ...columns(totals),
        organization_snapshot: JSON.stringify(organizationSnapshot(db)),
        party_snapshot: snapshot && JSON.stringify(snapshot),
        status: "issued",
        number,
        issued_at: new Date().toISOString(),
      },
      actor
    )
    const next = Number(sequence!.next_value) + 1
    update(db, "number_sequences", String(sequence!.id), { next_value: next }, actor)
    // After the status, which is what lets a line move stock.
    const type = document.type
    if (type === "invoice" || type === "sales_receipt") sellStock(db, id, actor)
    if (type === "credit_note" && restock) {
      returnStock(db, id, document.source_document_id as string | null, actor)
    }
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
    if (to === "void") {
      const paid = row(db, "SELECT paid, credited FROM document_balances WHERE document_id = ?", [id])!
      check(
        (["paid", "credited"] as const)
          .filter((field) => paid[field] !== 0)
          .map((field) => ({ field, message: "must be nothing before the document is voided" }))
      )
      const note = row(
        db,
        `SELECT number FROM documents
         WHERE source_document_id = ? AND type = 'credit_note' AND status = 'issued'`,
        [id]
      )
      if ((document.type === "invoice" || document.type === "sales_receipt") && note) {
        const from = document.type === "invoice" ? "invoice" : "receipt"
        const message = `${note.number} was made from this ${from} and must be voided first`
        check([{ field: "credit_notes", message }])
      }
      const received = row(
        db,
        `SELECT 1 FROM document_lines l JOIN stock_movements m ON m.document_line_id = l.id
         WHERE l.document_id = ? AND m.reason = 'receipt'
           AND NOT EXISTS (SELECT 1 FROM stock_movements v WHERE v.reverses_movement_id = m.id)`,
        [id]
      )
      if (document.type === "purchase_order" && received) {
        check([{ field: "received", message: "goods must be undone before the order is voided" }])
      }
    }
    if ((to === "void" || to === "declined") && document.type === "quote") {
      const invoice = row(
        db,
        `SELECT number FROM documents
         WHERE source_document_id = ? AND type = 'invoice' AND status <> 'void'
         ORDER BY number IS NULL, number`,
        [id]
      )
      if (invoice) {
        const message = invoice.number
          ? `${invoice.number} was made from this quote and must be voided first`
          : "a draft invoice was made from this quote and must be deleted first"
        check([{ field: "invoices", message }])
      }
    }
    update(db, "documents", id, { status: to, [timestamp]: new Date().toISOString() }, actor)
    // After the status, which is what lets an issued invoice's work go.
    if (to === "void") {
      for (const line of storedLines(db, id)) freeWork(db, String(line.id), actor)
      reverseStock(db, id, actor)
    }
    addEvent(db, document, event, null, actor)
  })
}

/** `voidDocument` for any type: a receipt's payment has to be reversed first. */
export const voidAnyDocument = (db: Database, id: string, actor: string) =>
  move(db, id, "void", "voided_at", "voided", actor)

export function voidDocument(db: Database, id: string, actor = "local") {
  if (requireDocument(db, id).type === "sales_receipt") {
    check([{ field: "type", message: "is a sales receipt, which is voided with its payment" }])
  }
  voidAnyDocument(db, id, actor)
}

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
  const billed = linkedWork(db, id)
  const order = byJurisdiction(businessPack(db))
  const lines = storedLines(db, id).map((line) => {
    const own = (taxes.get(String(line.id)) ?? []).map(
      (tax) => omit(record<Row>(tax), "id", "document_line_id") as unknown as LineTax
    )
    const fields = omit(record<Row>(line), "document_id") as unknown as DocumentLine
    const work = billed.get(fields.id)
    return { ...fields, taxes: own.sort(order), ...(work && { billed: work }) }
  })

  if (document.status !== "draft") return { ...document, ...view, lines }

  const read = readDraft(db, document, lines)
  return { ...read, ...view, balance: read.total - view.paid - view.credited }
}

/** A draft as issuing it now would leave it. */
function readDraft(db: Database, document: DocumentRecord, lines: DocumentLine[]) {
  const { totals, groups } = calculate(db, document, lines)
  const calculated = calculatedLines(businessPack(db), totals, lines, groups)
  const { party_id, is_exempt, issue_date } = document
  const known = party_id && find(db, "parties", party_id)
  return {
    ...document,
    ...columns(totals),
    organization_snapshot: organizationSnapshot(db),
    party_snapshot: known ? partySnapshot(db, party_id, is_exempt, issue_date ?? "") : null,
    lines: lines.map((line, i) => ({
      ...line,
      ...lineLabels(db, line),
      ...calculated[i].amounts,
      taxes: calculated[i].taxes,
    })),
  }
}

/** A draft's total under today's taxes, refusing what couldn't be saved. */
export const draftTotal = (db: Database, draft: DocumentDraft) => prepare(db, draft).totals.total

/** What `getDocument` would give if the draft were saved now, without saving it. */
export function previewDraft(db: Database, draft: DocumentDraft): DocumentDetails {
  const { header, lines } = prepare(db, draft)
  const unset = { issued_at: null, accepted_at: null, declined_at: null, closed_at: null }
  const document: DocumentRecord = {
    id: draft.id ?? "",
    type: draft.type,
    status: "draft",
    number: null,
    ...(header as Omit<typeof header, "discount_type"> & { discount_type: Discount["type"] | null }),
    organization_snapshot: null,
    party_snapshot: null,
    subtotal: 0,
    discount_total: 0,
    shipping_total: 0,
    taxable_total: 0,
    exempt_total: 0,
    nontaxable_total: 0,
    tax_total: 0,
    total: 0,
    ...unset,
    voided_at: null,
  }
  const stored = lines.map((line, i) => ({
    ...line,
    ...(draft.lines[i].billed && { billed: draft.lines[i].billed }),
    tax_name: null,
    amount: 0,
    discount_amount: 0,
    document_discount_amount: 0,
    net_amount: 0,
    tax_amount: 0,
    taxes: [],
  }))
  const read = readDraft(db, document, stored as DocumentLine[])
  const party = header.party_id ? find(db, "parties", header.party_id) : undefined
  const party_name = party ? String(party.name) : null
  return { ...read, party_name, state: "draft", paid: 0, credited: 0, balance: read.total }
}

/** For editing: the draft that saves as these details. */
export function draftOf(details: DocumentDetails): DocumentDraft {
  const discount = (type: Discount["type"] | null, value: string | null): Discount | null =>
    type ? { type, value: value ?? "" } : null
  return {
    id: details.id || undefined,
    type: details.type,
    party_id: details.party_id,
    source_document_id: details.source_document_id,
    issue_date: details.issue_date,
    due_date: details.due_date,
    expires_on: details.expires_on,
    currency: details.currency,
    exchange_rate: details.exchange_rate,
    po_number: details.po_number,
    discount: discount(details.discount_type, details.discount_value),
    is_exempt: details.is_exempt,
    notes: details.notes,
    terms: details.terms,
    schedule_id: details.schedule_id,
    schedule_date: details.schedule_date,
    lines: details.lines.map((line) => ({
      id: line.id,
      kind: line.kind,
      item_id: line.item_id,
      name: line.name,
      description: line.description,
      quantity: line.quantity,
      unit_label: line.unit_label,
      unit_price: line.unit_price,
      discount: discount(line.discount_type, line.discount_value),
      tax_group_id: line.tax_group_id,
      ...(line.billed && { billed: line.billed }),
    })),
  }
}

export const termsDays = (db: Database, partyId: string | null) =>
  (partyId ? (find(db, "parties", partyId)?.terms_days as number | null | undefined) : null) ??
  getSetting(db, "terms_days")

/** The client's currency, exemption and tax on one empty line: where every new document starts. */
export function blankDraft(db: Database, party_id: string | null) {
  const party = party_id ? getParty(db, party_id) : null
  return {
    party_id: party?.id ?? null,
    currency: party?.currency || getOrganization(db).default_currency,
    is_exempt: party ? exemptionsFor(party).length > 0 : false,
    lines: [
      {
        id: crypto.randomUUID(),
        kind: "item" as const,
        name: "",
        quantity: "1",
        unit_price: null,
        tax_group_id: party ? (suggestTaxGroup(db, party.id)?.id ?? null) : null,
      },
    ],
  }
}

/** A new invoice with one empty line and the client's defaults. Not saved. */
export function newInvoice(
  db: Database,
  { party_id = null, today }: { party_id?: string | null; today: string }
): DocumentDraft {
  const blank = blankDraft(db, party_id)
  return {
    type: "invoice",
    ...blank,
    issue_date: today,
    due_date: addDays(today, termsDays(db, blank.party_id)),
    notes: getSetting(db, "notes") || null,
    terms: getSetting(db, "terms") || null,
  }
}

/** A credit note for all of an issued invoice or sales receipt, to trim as needed. Not saved. */
export function newCreditNote(
  db: Database,
  { document_id, today }: { document_id: string; today: string }
): DocumentDraft {
  const source = getDocument(db, document_id)
  if (!source) throw new Error(`No document ${document_id}`)
  if (source.type !== "invoice" && source.type !== "sales_receipt") {
    throw new ValidationError([{ field: "document_id", message: "isn't an invoice or sales receipt" }])
  }
  if (source.status !== "issued") {
    throw new ValidationError([{ field: "document_id", message: `is ${source.status}` }])
  }
  const { party_id, currency, exchange_rate, discount, is_exempt, lines } = draftOf(source)
  return {
    type: "credit_note",
    party_id,
    source_document_id: document_id,
    issue_date: today,
    currency,
    exchange_rate,
    discount,
    is_exempt,
    lines: newLines(lines),
  }
}

/**
 * How much of an invoice or sales receipt can still be credited: its total less its other issued
 * credit notes.
 */
export function creditable(db: Database, invoice_id: string, except?: string) {
  const found = row<{ left: number }>(
    db,
    `SELECT total - (SELECT coalesce(sum(n.total), 0) FROM documents n
       WHERE n.source_document_id = d.id AND n.type = 'credit_note' AND n.status = 'issued'
         AND n.id IS NOT ?) AS left
     FROM documents d WHERE d.id = ?`,
    [except ?? null, invoice_id]
  )
  if (!found) throw new Error(`No document ${invoice_id}`)
  return found.left
}

/** Notes that a reminder was opened. Whether it was then sent isn't known. */
export function recordReminderOpened(db: Database, invoice_id: string, actor = "local") {
  transaction(db, () => {
    const invoice = requireDocument(db, invoice_id)
    if (invoice.type !== "invoice" || invoice.status !== "issued") {
      check([{ field: "invoice_id", message: "isn't an issued invoice" }])
    }
    const { balance } = row(db, "SELECT balance FROM document_balances WHERE document_id = ?", [
      invoice_id,
    ])!
    const data = { amount: balance, currency: invoice.currency }
    addEvent(db, invoice, "reminder_opened", data, actor)
  })
}

/** The same lines for another document, which bills none of their work. */
export const newLines = (lines: DraftLine[]) =>
  lines.map((line) => ({ ...omit(line, "billed"), id: crypto.randomUUID() }) as DraftLine)

/** A new draft like this document, dated today. */
export function copyDocument(db: Database, id: string, today: string, actor = "local") {
  const source = getDocument(db, id)
  if (!source) throw new Error(`No document ${id}`)
  const draft = draftOf(source)
  // A purchase order's date is when it should arrive, which is agreed for each order.
  const due = source.type !== "purchase_order" && (source.type === "invoice" || source.due_date)
  const validFor =
    source.expires_on && source.issue_date
      ? (Date.parse(source.expires_on) - Date.parse(source.issue_date)) / 86_400_000
      : null
  return saveDraft(
    db,
    {
      ...draft,
      id: undefined,
      source_document_id: null,
      schedule_id: null,
      schedule_date: null,
      issue_date: today,
      due_date: due ? addDays(today, termsDays(db, source.party_id)) : null,
      expires_on: validFor === null ? null : addDays(today, validFor),
      lines: newLines(draft.lines),
    },
    actor
  )
}

/** Brings back a deleted draft under new IDs, with all the work it billed or not at all. */
export function restoreDraft(db: Database, draft: DocumentDraft, actor = "local") {
  const source = draft.source_document_id
  const { schedule_id, schedule_date } = draft
  // Another draft may have taken the schedule's date since this one was deleted.
  const taken = row(db, "SELECT 1 FROM documents WHERE schedule_id = ? AND schedule_date = ?", [
    schedule_id ?? null,
    schedule_date ?? null,
  ])
  const restored: DocumentDraft = {
    ...draft,
    ...(taken && { schedule_id: null, schedule_date: null }),
    id: undefined,
    source_document_id: source && find(db, "documents", source) ? source : null,
    lines: draft.lines.map((line) => ({ ...line, id: crypto.randomUUID() })),
  }
  const header = {
    party_id: draft.party_id || null,
    currency: draft.currency ?? getOrganization(db).default_currency,
  }
  if (billedProblems(db, restored, header).length) {
    const message = "can't be brought back: some of the time or expenses on them have been billed or changed since"
    check([{ field: "lines", message }])
  }
  return saveDraft(db, restored, actor)
}

export type DocumentEvent = {
  id: string
  type: string
  actor: string
  data: Record<string, unknown> | null
  created_at: string
}

export const documentEventsQuery = (id: string): Query<DocumentEvent[]> => ({
  key: `events:${id}`,
  areas: ["events"],
  read: (db) =>
    rows<Row>(
      db,
      `SELECT id, type, actor, data, created_at FROM events WHERE document_id = ?
       ORDER BY created_at, sort_order, id`,
      [id]
    ).map((event) => ({
      ...(event as unknown as DocumentEvent),
      data: event.data ? JSON.parse(String(event.data)) : null,
    })),
})

// A state can turn on payments, receipts (stock and whether an item is tracked) and today's date.
export const READS: Area[] = ["documents", "parties", "payments", "stock", "items"]

export const documentsQuery = (filter: DocumentFilter = {}): Query<DocumentListItem[]> => ({
  key: `documents:${filter.type ?? ""}:${filter.partyId ?? ""}:${filter.status ?? ""}:${filter.sourceId ?? ""}:${filter.scheduleId ?? ""}`,
  areas: READS,
  daily: true,
  read: (db) => listDocuments(db, filter),
})

export const documentQuery = (id: string): Query<DocumentDetails | null> => ({
  key: `document:${id}`,
  areas: [...READS, "taxes", "settings", "work", "expenses"],
  daily: true,
  read: (db) => getDocument(db, id),
})
