// What reports are made of: dated, signed amounts, each from one record. A figure is the sum of
// those under its key, and its records are those same ones, so the two can't disagree.
import {
  addDecimals,
  allocate,
  lineAmount,
  parseDecimal,
  type Decimal,
  type DocumentType,
  compareTaxLevels,
  type CountryPack,
} from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { row } from "../query.ts"
import { businessPack, type Basis } from "./settings.ts"
import type { Jurisdiction } from "./taxes.ts"

export type Period = { from: string; to: string }

export type ReportRecord = {
  key: string
  date: string
  type: DocumentType | "payment" | "refund" | "expense" | "movement" | "time"
  id: string
  number: string | null
  party_id: string | null
  party_name: string | null
  detail: string | null
  /** What a record without its own page is shown on: a movement's item, a time entry's project. */
  parent_id?: string
  /** In the unit of the figure: money, minutes, or decimal text for a quantity. */
  amount: number | string
}

export type Source = Omit<ReportRecord, "key" | "amount">

export type Unit = "money" | "minutes" | "quantity"

/** A figure as a report's row has it: its key, and what it comes to. */
export type Sum<T = number> = { figure: string; amount: T }

export type FigureRecords = {
  label: string
  unit: Unit
  /** Of a money figure. */
  currency: string | null
  records: ReportRecord[]
  total: number | string
}

/** A key from fixed words, IDs and, escaped, the few free texts a figure is named by. */
export const figureKey = (...parts: string[]) => parts.map((part) => encodeURIComponent(part)).join(":")

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

const zero: Decimal = { units: 0n, scale: 0 }

const signed = (value: string): Decimal => {
  const negative = value.startsWith("-")
  const { units, scale } = parseDecimal(negative ? value.slice(1) : value, "quantity")
  return { units: negative ? -units : units, scale }
}

function decimalText({ units, scale }: Decimal) {
  const digits = String(units < 0n ? -units : units).padStart(scale + 1, "0")
  const whole = digits.slice(0, digits.length - scale)
  const fraction = digits.slice(digits.length - scale).replace(/0+$/, "")
  return `${units < 0n ? "-" : ""}${whole}${fraction && `.${fraction}`}`
}

/**
 * Adds entries up by figure. Records are kept only for the figure `wanted` (for all of them with
 * true, as the tests do), merged into one for each source record.
 */
export function ledger(wanted?: string | true) {
  const money = new Map<string, number>()
  const quantities = new Map<string, Decimal>()
  const records = new Map<string, Map<string, { source: Source; amount: number | Decimal }>>()
  const figures = new Map<string, Omit<FigureRecords, "records" | "total">>()

  const keep = (figure: string, source: Source, amount: number | Decimal) => {
    if (wanted !== true && figure !== wanted) return
    let kept = records.get(figure)
    if (!kept) records.set(figure, (kept = new Map()))
    const id = `${source.type}:${source.id}`
    const record = kept.get(id)
    if (!record) {
      kept.set(id, { source: { ...source }, amount })
      return
    }
    record.amount =
      typeof amount === "number"
        ? (record.amount as number) + amount
        : addDecimals(record.amount as Decimal, amount)
    const { detail } = source
    const held = record.source.detail
    if (detail && detail !== held && !held?.split(", ").includes(detail)) {
      record.source.detail = held ? `${held}, ${detail}` : detail
    }
  }
  const name = (key: string, label: string, unit: Unit, currency: string | null) => {
    figures.set(key, { label, unit, currency })
  }
  const quantityOf = (key: string) => decimalText(quantities.get(key) ?? zero)

  return {
    /** An amount of money, or of minutes. */
    add(key: string, source: Source, amount: number) {
      money.set(key, (money.get(key) ?? 0) + amount)
      keep(key, source, amount)
    },
    addQuantity(key: string, source: Source, quantity: string) {
      const amount = signed(quantity)
      quantities.set(key, addDecimals(quantities.get(key) ?? zero, amount))
      keep(key, source, amount)
    },
    /** A money figure, once everything is added. */
    sum(key: string, label: string, currency: string): Sum {
      name(key, label, "money", currency)
      return { figure: key, amount: money.get(key) ?? 0 }
    },
    minutes(key: string, label: string): Sum {
      name(key, label, "minutes", null)
      return { figure: key, amount: money.get(key) ?? 0 }
    },
    quantity(key: string, label: string): Sum<string> {
      name(key, label, "quantity", null)
      return { figure: key, amount: quantityOf(key) }
    },
    /** The records of a figure, if the report had it. */
    answer(figure: string): FigureRecords | null {
      const found = figures.get(figure)
      if (!found) return null
      const listed = [...(records.get(figure)?.values() ?? [])]
        .map(({ source, amount }) => ({
          key: `${source.type}:${source.id}`,
          ...source,
          amount: typeof amount === "number" ? amount : decimalText(amount),
        }))
        // By code points: thousands of records, and dates, numbers and IDs need no locale.
        .sort((a, b) => order(a.date, b.date) || order(a.number ?? "", b.number ?? "") || order(a.id, b.id))
      const total = found.unit === "quantity" ? quantityOf(figure) : (money.get(figure) ?? 0)
      return { ...found, records: listed, total }
    },
  }
}

export type Ledger = ReturnType<typeof ledger>

/** Rows as arrays, in one string: sql.js takes far longer to hand over tens of thousands one by one. */
export function arrays<T extends unknown[]>(
  db: Database,
  columns: string,
  from: string,
  params: SqlValue[] = []
) {
  const sql = `SELECT json_group_array(json_array(${columns})) AS list FROM ${from}`
  return JSON.parse(String(row(db, sql, params)!.list)) as T[]
}

export type SaleTax = { name: string; jurisdiction: Jurisdiction; rate: string; amount: number }

/**
 * What one document line counts for: the whole of it on the invoiced basis, one payment's or
 * refund's share of it on the cash basis. A credit note's amounts are negative.
 */
export type SaleLine = {
  source: Source
  credit: boolean
  kind: "item" | "shipping"
  item_id: string | null
  item_type: "service" | "product" | null
  /** On the invoiced basis only, negative on a credit note. */
  quantity: string | null
  net: number
  /** Whether the net of a line with taxes was exempt rather than taxable. */
  exempt: boolean
  taxes: SaleTax[]
  /** Where it was taxed: trimmed capitals, empty if not given. */
  state: string
}

export type Sales = {
  lines: SaleLine[]
  /** Cash basis: money applied to nothing, and its refunds. */
  unapplied: { source: Source; amount: number }[]
}

type Line = Pick<SaleLine, "kind" | "item_id" | "item_type" | "quantity" | "net" | "taxes"> & {
  id: string
  order: number
}

type SaleDocument = {
  id: string
  type: "invoice" | "sales_receipt" | "credit_note"
  number: string
  date: string
  party_id: string | null
  party_name: string | null
  exempt: boolean
  state: string
  lines: Line[]
}

/** By jurisdiction in the pack's order, then name and rate. */
export function byRate(pack: CountryPack) {
  const levels = compareTaxLevels(pack)
  return (a: Omit<SaleTax, "amount">, b: Omit<SaleTax, "amount">) =>
    levels(a.jurisdiction, b.jurisdiction) || a.name.localeCompare(b.name) || a.rate.localeCompare(b.rate)
}

const stateCode = (value: string | null) => (value ?? "").trim().toUpperCase()

/** Documents with their lines, `where` being a condition on documents `d`. */
function saleDocuments(db: Database, where: string, params: SqlValue[], withTaxes: boolean) {
  const found = new Map<string, SaleDocument>()
  const state = (snapshot: string, path: string) => `json_extract(x.${snapshot}, '$.${path}')`
  // x is where the tax was charged: a credit note's source, else the document itself. A sale on the
  // spot is where the business is.
  for (const [id, type, number, date, party_id, party_name, exempt, spot, shop, ship, bill] of arrays<
    [string, SaleDocument["type"], string, string, string | null, string | null, number, number,
      string | null, string | null, string | null]
  >(
    db,
    `d.id, d.type, d.number, d.issue_date, d.party_id, p.name, d.is_exempt,
     x.type = 'sales_receipt', ${state("organization_snapshot", "state")},
     ${state("party_snapshot", "shipping_address.state")}, ${state("party_snapshot", "billing_address.state")}`,
    `documents d
     LEFT JOIN documents s ON d.type = 'credit_note' AND s.id = d.source_document_id
       AND s.type IN ('invoice', 'sales_receipt')
     JOIN documents x ON x.id = coalesce(s.id, d.id)
     LEFT JOIN parties p ON p.id = d.party_id
     WHERE ${where}`,
    params
  )) {
    found.set(id, {
      id,
      type,
      number,
      date,
      party_id,
      party_name,
      exempt: Boolean(exempt),
      state: spot ? stateCode(shop) : stateCode(ship) || stateCode(bill),
      lines: [],
    })
  }

  const lines = new Map<string, Line>()
  for (const [documentId, id, order, kind, item_id, item_type, quantity, net] of arrays<
    [string, string, number, Line["kind"], string | null, Line["item_type"], string | null, number]
  >(
    db,
    "l.document_id, l.id, l.sort_order, l.kind, l.item_id, i.type, l.quantity, l.net_amount",
    `documents d
     CROSS JOIN document_lines l ON l.document_id = d.id
     LEFT JOIN items i ON i.id = l.item_id
     WHERE ${where}`,
    params
  )) {
    const line = { id, order, kind, item_id, item_type, quantity, net, taxes: [] }
    lines.set(id, line)
    found.get(documentId)!.lines.push(line)
  }
  // All of them in one pass: joining them to the period's lines takes several times as long.
  for (const [lineId, name, jurisdiction, rate, amount] of withTaxes
    ? arrays<[string, string, Jurisdiction, string, number]>(
        db,
        "document_line_id, name, jurisdiction, rate, amount",
        "line_taxes"
      )
    : []) {
    lines.get(lineId)?.taxes.push({ name, jurisdiction, rate, amount })
  }
  // The order decides who gets an odd cent when a payment is split.
  const order = byRate(businessPack(db))
  for (const document of found.values()) {
    document.lines.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
    for (const line of document.lines) line.taxes.sort((a, b) => order(a, b) || a.amount - b.amount)
  }
  return found
}

function invoiced(db: Database, currency: string, { from, to }: Period, withTaxes: boolean): Sales {
  const where = `d.type IN ('invoice', 'sales_receipt', 'credit_note') AND d.status = 'issued'
    AND d.currency = ? AND d.issue_date BETWEEN ? AND ?`
  const lines: SaleLine[] = []
  for (const document of saleDocuments(db, where, [currency, from, to], withTaxes).values()) {
    const { date, type, id, number, party_id, party_name, exempt, state } = document
    const source: Source = { date, type, id, number, party_id, party_name, detail: null }
    const credit = type === "credit_note"
    const sign = credit ? -1 : 1
    for (const { kind, item_id, item_type, quantity, net, taxes } of document.lines) {
      lines.push({
        source,
        credit,
        kind,
        item_id,
        item_type,
        quantity: quantity && credit ? `-${quantity}` : quantity,
        net: sign * net,
        exempt,
        taxes: taxes.map((tax) => ({ ...tax, amount: sign * tax.amount })),
        state,
      })
    }
  }
  return { lines, unapplied: [] }
}

const live = (alias: string) =>
  `NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = ${alias}.id)`

type Applied = [
  documentId: string, id: string, kind: "payment" | "refund", paid_on: string, created_at: string,
  party_id: string | null, party_name: string | null, reference: string | null, amount: number,
]

/**
 * Money on the day it was paid. What a payment or refund has on a document is split over its lines
 * and tax parts as the running total paid, after less before, in order of date paid, then recorded:
 * a document paid in full gives exactly its own amounts.
 */
function cash(db: Database, currency: string, { from, to }: Period): Sales {
  const inPeriod = (date: string) => date >= from && date <= to
  const applied = arrays<Applied>(
    db,
    "a.document_id, p.id, p.kind, p.paid_on, p.created_at, p.party_id, c.name, p.reference, a.amount",
    `(SELECT document_id, payment_id, sum(amount) AS amount FROM payment_allocations
      WHERE payment_id IS NOT NULL GROUP BY document_id, payment_id HAVING sum(amount) <> 0) a
     JOIN payments p ON p.id = a.payment_id
     LEFT JOIN parties c ON c.id = p.party_id
     WHERE p.kind IN ('payment', 'refund') AND p.currency = ? AND ${live("p")}`,
    [currency]
  ).sort(
    (a, b) => a[3].localeCompare(b[3]) || a[4].localeCompare(b[4]) || a[1].localeCompare(b[1])
  )
  const touched = new Set(applied.filter((found) => inPeriod(found[3])).map(([id]) => id))
  const documents = saleDocuments(
    db,
    "d.id IN (SELECT value FROM json_each(?))",
    [JSON.stringify([...touched])],
    true
  )

  const lines: SaleLine[] = []
  const paid = new Map<string, { total: number; parts: number[]; weights: number[] }>()
  for (const [documentId, id, kind, date, , party_id, party_name, reference, amount] of applied) {
    const document = documents.get(documentId)
    if (!document) continue
    let running = paid.get(documentId)
    if (!running) {
      const weights = document.lines.flatMap((line) => [line.net, ...line.taxes.map((tax) => tax.amount)])
      running = { total: 0, weights, parts: weights.map(() => 0) }
      paid.set(documentId, running)
    }
    // A refund of a credit note is allocated to it as a negative amount.
    const credit = document.type === "credit_note"
    const sign = credit ? -1 : 1
    running.total += sign * amount
    const after = allocate(running.total, running.weights)
    const before = running.parts
    running.parts = after
    if (!inPeriod(date)) continue

    const detail = document.number
    const source: Source = { date, type: kind, id, number: reference, party_id, party_name, detail }
    let at = 0
    const share = () => {
      const part = sign * (after[at] - before[at])
      at++
      return part
    }
    for (const { kind, item_id, item_type, taxes } of document.lines) {
      lines.push({
        source,
        credit,
        kind,
        item_id,
        item_type,
        quantity: null,
        net: share(),
        exempt: document.exempt,
        taxes: taxes.map((tax) => ({ ...tax, amount: share() })),
        state: document.state,
      })
    }
  }

  // What was never applied, and what went back out of it.
  const unapplied = arrays<
    [string, "payment" | "refund", string, string | null, string | null, string | null, number]
  >(
    db,
    "p.id, p.kind, p.paid_on, p.party_id, c.name, p.reference, p.rest",
    `(SELECT p.id, p.kind, p.paid_on, p.party_id, p.reference,
        CASE p.kind WHEN 'refund' THEN -p.amount ELSE p.amount - coalesce(
          (SELECT sum(a.amount) FROM payment_allocations a WHERE a.payment_id = p.id), 0) END AS rest
      FROM payments p
      WHERE (p.kind = 'payment' OR (p.kind = 'refund' AND p.refunds_payment_id IS NOT NULL))
        AND p.currency = ? AND p.paid_on BETWEEN ? AND ? AND ${live("p")}) p
     LEFT JOIN parties c ON c.id = p.party_id
     WHERE p.rest <> 0`,
    [currency, from, to]
  ).map(([id, kind, date, party_id, party_name, reference, amount]) => ({
    source: { date, type: kind, id, number: reference, party_id, party_name, detail: null },
    amount,
  }))
  return { lines, unapplied }
}

/** The sales entries of a period. Lines carry their taxes on the cash basis, or if asked. */
export const salesEntries = (
  db: Database,
  { currency, basis, from, to }: Period & { currency: string; basis: Basis },
  withTaxes = false
) =>
  basis === "cash"
    ? cash(db, currency, { from, to })
    : invoiced(db, currency, { from, to }, withTaxes)

export type CostEntry = {
  source: Source
  item_id: string
  /** The sale's, not the cost's. */
  currency: string
  /** Positive for a sale, negative for goods put back. */
  amount: number
  unknown: boolean
}

/**
 * The cost of what was sold, on each sale's issue date: `unit_cost` × quantity of every sale and
 * return not taken back, rounded once each. Costs are in the business's currency, whatever the
 * sale's.
 */
export function costEntries(db: Database, business: string, { from, to }: Period): CostEntry[] {
  return arrays<
    [string, DocumentType, string, string, string | null, string | null, string, string, string,
      string | null, string]
  >(
    db,
    `d.id, d.type, d.number, d.issue_date, d.party_id, p.name, d.currency, l.item_id, m.quantity,
     m.unit_cost, l.name`,
    `documents d
     CROSS JOIN document_lines l ON l.document_id = d.id
     CROSS JOIN stock_movements m ON m.document_line_id = l.id
     LEFT JOIN parties p ON p.id = d.party_id
     WHERE d.status = 'issued' AND d.issue_date BETWEEN ? AND ? AND m.reason IN ('sale', 'return')
       AND NOT EXISTS (SELECT 1 FROM stock_movements v WHERE v.reverses_movement_id = m.id)`,
    [from, to]
  ).map(([id, type, number, date, party_id, party_name, currency, item_id, quantity, cost, name]) => {
    const out = quantity.startsWith("-")
    const amount = cost === null ? 0 : lineAmount(out ? quantity.slice(1) : quantity, cost, business)
    const detail = cost === null ? `Cost unknown: ${name}` : null
    return {
      source: { date, type, id, number, party_id, party_name, detail },
      item_id,
      currency,
      amount: out ? amount : -amount,
      unknown: cost === null,
    }
  })
}

export type ExpenseEntry = {
  source: Source
  amount: number
  currency: string
  category_id: string | null
  category_name: string
  schedule_c_line: string | null
  supplier_id: string | null
  /** Empty if none was given. */
  method: string
  miles: string | null
}

/** Expenses of a period, in every currency, on their dates. */
export function expenseEntries(db: Database, { from, to }: Period): ExpenseEntry[] {
  return arrays<
    [string, string, number, string, string | null, string | null, string | null, string | null,
      string | null, string | null, string | null, string | null]
  >(
    db,
    `e.id, e.expense_date, e.amount, e.currency, e.category_id, cat.name, cat.schedule_c_line,
     e.supplier_id, s.name, e.description, e.payment_method, e.miles`,
    `expenses e
     LEFT JOIN expense_categories cat ON cat.id = e.category_id
     LEFT JOIN parties s ON s.id = e.supplier_id
     WHERE e.expense_date BETWEEN ? AND ?`,
    [from, to]
  ).map(([id, date, amount, currency, category_id, category, line, supplier_id, supplier, description, method, miles]) => {
    const category_name = category ?? "No category"
    return {
      source: {
        date,
        type: "expense",
        id,
        number: null,
        party_id: supplier_id,
        party_name: supplier,
        detail: description ?? category_name,
      },
      amount,
      currency,
      category_id,
      category_name,
      schedule_c_line: line,
      supplier_id,
      method: method?.trim() ?? "",
      miles,
    }
  })
}
