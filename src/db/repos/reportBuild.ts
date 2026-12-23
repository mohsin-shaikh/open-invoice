// Each report as a grouping of entries into a ledger's figures. Asking for one figure's records
// runs the same code as the report, so there is no second calculation.
import { minorDigits } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { rows } from "../query.ts"
import { localDay } from "./common.ts"
import { agingKey, type AgingKey } from "./home.ts"
import {
  arrays,
  byRate,
  costEntries,
  expenseEntries,
  figureKey,
  salesEntries,
  type Ledger,
  type Period,
  type SaleLine,
  type Source,
  type Sum,
} from "./reportEntries.ts"
import { businessPack, getOrganization, type Basis } from "./settings.ts"
import { stockAsOf, type MovementReason, type StockChange } from "./stock.ts"
import type { Jurisdiction } from "./taxes.ts"
import { groupTime, running, TIME_SELECT, timeAmount, type TimeRow } from "./work.ts"

export type ReportSpec =
  | ({ report: "profit" | "tax"; currency: string; basis: Basis } & Period)
  | ({ report: "clients" | "items"; currency: string } & Period)
  | { report: "aging"; currency: string; today: string }
  | ({ report: "time" } & Period)
  | { report: "stock"; on: string }
  | { report: "year"; year: number; basis: Basis }

export type Spec<R extends ReportSpec["report"]> = ReportSpec & { report: R }

const businessCurrency = (db: Database) => getOrganization(db).default_currency

export type IncomeKey = "services" | "products" | "other" | "shipping" | "returns" | "unapplied"

const INCOME: Record<IncomeKey, string> = {
  services: "Sales of services",
  products: "Sales of products",
  other: "Sales without an item",
  shipping: "Shipping",
  returns: "Returns and credits",
  unapplied: "Not yet applied to an invoice",
}

function incomeKey({ credit, kind, item_type }: SaleLine): IncomeKey {
  if (credit) return "returns"
  if (kind === "shipping") return "shipping"
  return item_type === "service" ? "services" : item_type === "product" ? "products" : "other"
}

export type ProfitReport = {
  income: { key: IncomeKey; label: string; total: Sum }[]
  total_income: Sum
  /** Null in any currency but the business's, as costs are in that one. */
  cost_of_goods: Sum | null
  /** How many sales and returns have no known cost, and so count as nothing. */
  unknown_costs: number
  gross_profit: Sum
  /** `category_id` is null for expenses without one. */
  expenses: { category_id: string | null; name: string; total: Sum }[]
  total_expenses: Sum
  profit: Sum
}

export function profitReport(db: Database, spec: Spec<"profit">, book: Ledger): ProfitReport {
  const { currency, basis } = spec
  const income = (key: IncomeKey, source: Source, amount: number) => {
    for (const figure of [`income:${key}`, "income", "gross", "profit"]) book.add(figure, source, amount)
  }
  const sales = salesEntries(db, spec)
  for (const line of sales.lines) income(incomeKey(line), line.source, line.net)
  for (const { source, amount } of sales.unapplied) income("unapplied", source, amount)

  const business = currency === businessCurrency(db)
  let unknown = 0
  for (const cost of business ? costEntries(db, currency, spec) : []) {
    if (cost.unknown) unknown++
    book.add("cogs", cost.source, cost.amount)
    book.add("gross", cost.source, -cost.amount)
    book.add("profit", cost.source, -cost.amount)
  }

  const categories = new Map<string, { category_id: string | null; name: string }>()
  for (const expense of expenseEntries(db, spec)) {
    if (expense.currency !== currency) continue
    const { category_id, category_name, source, amount } = expense
    categories.set(category_id ?? "none", { category_id, name: category_name })
    book.add(figureKey("expenses", category_id ?? "none"), source, amount)
    book.add("expenses", source, amount)
    book.add("profit", source, -amount)
  }

  const keys = (Object.keys(INCOME) as IncomeKey[]).filter(
    (key) => key !== "unapplied" || basis === "cash"
  )
  const label = (key: IncomeKey) =>
    key === "returns" && basis === "cash" ? "Refunds of credit notes" : INCOME[key]
  return {
    income: keys.map((key) => ({
      key,
      label: label(key),
      total: book.sum(`income:${key}`, label(key), currency),
    })),
    total_income: book.sum("income", "Income", currency),
    cost_of_goods: business ? book.sum("cogs", "Cost of goods sold", currency) : null,
    unknown_costs: unknown,
    gross_profit: book.sum("gross", "Gross profit", currency),
    expenses: [...categories.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((category) => ({
        ...category,
        total: book.sum(figureKey("expenses", category.category_id ?? "none"), category.name, currency),
      })),
    total_expenses: book.sum("expenses", "Expenses", currency),
    profit: book.sum("profit", "Profit", currency),
  }
}

const BUCKETS: [AgingKey, string][] = [
  ["current", "Not due yet"],
  ["days_1_30", "1–30 days late"],
  ["days_31_60", "31–60 days late"],
  ["days_61_90", "61–90 days late"],
  ["over_90", "Over 90 days late"],
  ["undated", "No due date"],
]

export type AgingRow = { buckets: Record<AgingKey, Sum>; total: Sum; count: number }

export type AgingReport = {
  clients: (AgingRow & { party_id: string; name: string })[]
  totals: AgingRow
}

export function agingReport(db: Database, { currency, today }: Spec<"aging">, book: Ledger): AgingReport {
  const clients = new Map<string, { party_id: string; name: string; count: number }>()
  let count = 0
  for (const found of rows<{
    id: string; number: string; issue_date: string; due_date: string | null
    party_id: string; name: string; balance: number; bucket: AgingKey
  }>(
    db,
    `SELECT d.id, d.number, d.issue_date, d.due_date, d.party_id, p.name, b.balance,
       ${agingKey} AS bucket
     FROM documents d JOIN document_balances b ON b.document_id = d.id
     JOIN parties p ON p.id = d.party_id
     WHERE d.type = 'invoice' AND d.status = 'issued' AND b.balance > 0 AND d.currency = ?2`,
    [today, currency]
  )) {
    const { id, number, issue_date, due_date, party_id, name, balance, bucket } = found
    const source: Source = {
      date: issue_date,
      type: "invoice",
      id,
      number,
      party_id,
      party_name: name,
      detail: due_date && `Due ${due_date}`,
    }
    const client = clients.get(party_id) ?? { party_id, name, count: 0 }
    client.count++
    clients.set(party_id, client)
    count++
    for (const figure of [
      "total",
      `bucket:${bucket}`,
      figureKey("client", party_id),
      figureKey("client", party_id, bucket),
    ]) {
      book.add(figure, source, balance)
    }
  }
  const buckets = (figure: (key: AgingKey) => string, of: (label: string) => string) =>
    Object.fromEntries(
      BUCKETS.map(([key, label]) => [key, book.sum(figure(key), of(label), currency)])
    ) as Record<AgingKey, Sum>
  return {
    clients: [...clients.values()]
      .sort((a, b) => a.name.localeCompare(b.name) || a.party_id.localeCompare(b.party_id))
      .map((client) => ({
        ...client,
        buckets: buckets(
          (key) => figureKey("client", client.party_id, key),
          (label) => `${client.name}: ${label}`
        ),
        total: book.sum(figureKey("client", client.party_id), `Owed by ${client.name}`, currency),
      })),
    totals: {
      buckets: buckets((key) => `bucket:${key}`, (label) => label),
      total: book.sum("total", "Owed to you", currency),
      count,
    },
  }
}

/** `documents` counts those behind `net`: sales and credit notes. `credits` is negative. */
export type ClientSales = { documents: number; sales: Sum; credits: Sum; net: Sum }

export type ClientSalesReport = {
  /** The most net sales first. `party_id` is null for sales to no customer. */
  clients: (ClientSales & { party_id: string | null; name: string })[]
  total: ClientSales
}

export function clientSalesReport(db: Database, spec: Spec<"clients">, book: Ledger): ClientSalesReport {
  const { currency } = spec
  const clients = new Map<string, { party_id: string | null; name: string; documents: Set<string> }>()
  const all = new Set<string>()
  for (const { source, credit, net } of salesEntries(db, { ...spec, basis: "invoiced" }).lines) {
    const id = source.party_id ?? "none"
    let client = clients.get(id)
    if (!client) {
      client = { party_id: source.party_id, name: source.party_name ?? "No customer", documents: new Set() }
      clients.set(id, client)
    }
    client.documents.add(source.id)
    all.add(source.id)
    const column = credit ? "credits" : "sales"
    for (const figure of [column, "net", figureKey("client", id, column), figureKey("client", id, "net")]) {
      book.add(figure, source, net)
    }
  }
  const columns = (key: (column: string) => string, of: (label: string) => string) => ({
    sales: book.sum(key("sales"), of("Sales"), currency),
    credits: book.sum(key("credits"), of("Credits"), currency),
    net: book.sum(key("net"), of("Net sales"), currency),
  })
  return {
    clients: [...clients]
      .map(([id, { party_id, name, documents }]) => ({
        party_id,
        name,
        documents: documents.size,
        ...columns((column) => figureKey("client", id, column), (label) => `${label}: ${name}`),
      }))
      .sort((a, b) => b.net.amount - a.net.amount || a.name.localeCompare(b.name)),
    total: { documents: all.size, ...columns((column) => column, (label) => label) },
  }
}

export type ItemSales = {
  /** Null on the rows for lines without an item and for shipping. */
  item_id: string | null
  kind: "item" | "none" | "shipping"
  name: string
  unit_label: string | null
  quantity: Sum<string>
  sales: Sum
  /** Null unless the item keeps stock and the currency is the business's, as `gross` is. */
  cost: Sum | null
  gross: Sum | null
  unknown_costs: number
}

export type ItemSalesReport = {
  items: ItemSales[]
  /** `cost` and `gross` add up the rows that have them. */
  total: { sales: Sum; cost: Sum | null; gross: Sum | null }
}

export function itemSalesReport(db: Database, spec: Spec<"items">, book: Ledger): ItemSalesReport {
  const { currency } = spec
  const business = currency === businessCurrency(db)
  const names = new Map(
    arrays<[string, string, string | null, number]>(
      db,
      "id, name, unit_label, type = 'product' AND tracks_stock = 1",
      "items"
    ).map(([id, name, unit_label, tracked]) => [id, { name, unit_label, tracked: Boolean(tracked) }])
  )
  // Only of this currency's sales: another's cost beside none of its income would mislead.
  const costs = business
    ? costEntries(db, currency, spec).filter((cost) => cost.currency === currency)
    : []
  const costed = new Set(costs.map((cost) => cost.item_id))
  const hasCost = (id: string) => business && (costed.has(id) || Boolean(names.get(id)?.tracked))

  const found = new Set<string>()
  for (const { source, kind, item_id, quantity, net } of salesEntries(db, { ...spec, basis: "invoiced" }).lines) {
    const id = kind === "shipping" ? "shipping" : (item_id ?? "none")
    found.add(id)
    book.add(figureKey("item", id, "sales"), source, net)
    book.add("sales", source, net)
    if (quantity) book.addQuantity(figureKey("item", id, "quantity"), source, quantity)
    if (hasCost(id)) {
      book.add(figureKey("item", id, "gross"), source, net)
      book.add("gross", source, net)
    }
  }
  const unknown = new Map<string, number>()
  for (const { source, item_id, amount, unknown: none } of costs) {
    if (none) unknown.set(item_id, (unknown.get(item_id) ?? 0) + 1)
    book.add(figureKey("item", item_id, "cost"), source, amount)
    book.add("cost", source, amount)
    book.add(figureKey("item", item_id, "gross"), source, -amount)
    book.add("gross", source, -amount)
  }

  const items = [...found].map((id): ItemSales => {
    const item = names.get(id)
    const kind = id === "shipping" || id === "none" ? id : "item"
    const name = item?.name ?? (id === "shipping" ? "Shipping" : "No item")
    const key = (column: string) => figureKey("item", id, column)
    return {
      item_id: kind === "item" ? id : null,
      kind,
      name,
      unit_label: item?.unit_label ?? null,
      quantity: book.quantity(key("quantity"), `Quantity: ${name}`),
      sales: book.sum(key("sales"), `Net sales: ${name}`, currency),
      cost: hasCost(id) ? book.sum(key("cost"), `Cost: ${name}`, currency) : null,
      gross: hasCost(id) ? book.sum(key("gross"), `Gross profit: ${name}`, currency) : null,
      unknown_costs: unknown.get(id) ?? 0,
    }
  })
  const rank = { item: 0, none: 1, shipping: 2 }
  return {
    items: items.sort(
      (a, b) => rank[a.kind] - rank[b.kind] || b.sales.amount - a.sales.amount || a.name.localeCompare(b.name)
    ),
    total: {
      sales: book.sum("sales", "Net sales", currency),
      cost: business ? book.sum("cost", "Cost of goods sold", currency) : null,
      gross: business ? book.sum("gross", "Gross profit", currency) : null,
    },
  }
}

export type TimeColumns = { minutes: Sum; billable: Sum; billed: Sum; unbilled: Sum }

export type TimeReport = {
  projects: (TimeColumns & {
    project_id: string
    name: string
    party_id: string
    party_name: string
    currency: string
    /** What the unbilled time is worth, as billing works it out. */
    worth: Sum
    /** Unbilled entries with no rate, and so worth nothing. */
    unrated: number
  })[]
  total: TimeColumns & { worth: (Sum & { currency: string })[] }
}

export function timeReport(db: Database, { from, to }: Spec<"time">, book: Ledger): TimeReport {
  const entries = rows<TimeRow>(
    db,
    `${TIME_SELECT} WHERE t.entry_date BETWEEN ? AND ? AND NOT (${running("t")})
     ORDER BY t.entry_date, t.created_at, t.id`,
    [from, to]
  )
  const source = (entry: TimeRow): Source => ({
    date: entry.entry_date,
    type: "time",
    id: entry.id,
    number: null,
    party_id: entry.party_id,
    party_name: entry.party_name,
    detail: entry.description ? `${entry.project_name}: ${entry.description}` : entry.project_name,
    parent_id: entry.project_id,
  })
  const projects = new Map<string, TimeRow>()
  const unbilled: TimeRow[] = []
  const unrated = new Map<string, number>()
  for (const entry of entries) {
    projects.set(entry.project_id, entry)
    const free = Boolean(entry.is_billable) && entry.document_line_id === null
    const columns = [
      "minutes",
      ...(entry.is_billable ? ["billable"] : []),
      ...(entry.document_line_id !== null ? ["billed"] : []),
      ...(free ? ["unbilled"] : []),
    ]
    for (const column of columns) {
      book.add(column, source(entry), entry.minutes)
      book.add(figureKey("project", entry.project_id, column), source(entry), entry.minutes)
    }
    if (!free) continue
    unbilled.push(entry)
    if (entry.rate === null) unrated.set(entry.project_id, (unrated.get(entry.project_id) ?? 0) + 1)
  }
  // Billing rounds each project and rate once. An entry's part is what it adds to the running
  // total, so the parts come to exactly that.
  for (const { rate, entries: group } of groupTime(unbilled)) {
    let minutes = 0
    let before = 0
    for (const entry of group) {
      minutes += entry.minutes
      const after = timeAmount(minutes, rate, entry.currency) ?? 0
      book.add(figureKey("worth", entry.currency), source(entry), after - before)
      book.add(figureKey("project", entry.project_id, "worth"), source(entry), after - before)
      before = after
    }
  }

  const columns = (key: (column: string) => string, of: (label: string) => string): TimeColumns => ({
    minutes: book.minutes(key("minutes"), of("All time")),
    billable: book.minutes(key("billable"), of("Billable time")),
    billed: book.minutes(key("billed"), of("Billed time")),
    unbilled: book.minutes(key("unbilled"), of("Unbilled time")),
  })
  const listed = [...projects.values()].sort(
    (a, b) => a.party_name.localeCompare(b.party_name) || a.project_name.localeCompare(b.project_name)
  )
  return {
    projects: listed.map(({ project_id, project_name, party_id, party_name, currency }) => ({
      project_id,
      name: project_name,
      party_id,
      party_name,
      currency,
      ...columns(
        (column) => figureKey("project", project_id, column),
        (label) => `${label}: ${project_name}`
      ),
      worth: book.sum(figureKey("project", project_id, "worth"), `Unbilled work: ${project_name}`, currency),
      unrated: unrated.get(project_id) ?? 0,
    })),
    total: {
      ...columns((column) => column, (label) => label),
      worth: [...new Set(unbilled.map((entry) => entry.currency))].sort().map((currency) => ({
        currency,
        ...book.sum(figureKey("worth", currency), `Unbilled work (${currency})`, currency),
      })),
    },
  }
}

const REASONS: Record<MovementReason, string> = {
  sale: "Sale",
  return: "Return",
  receipt: "Received",
  count: "Count",
  adjustment: "Adjustment",
  void: "Taken back",
}

export type StockValueReport = {
  currency: string
  items: {
    item_id: string
    name: string
    sku: string | null
    unit_label: string | null
    archived_at: string | null
    on_hand: Sum<string>
    average_cost: string | null
    /** Null when the average cost isn't known. */
    value: Sum | null
  }[]
  /** Of the items whose value is known. */
  total: Sum
}

export function stockValueReport(db: Database, { on }: Spec<"stock">, book: Ledger): StockValueReport {
  const currency = businessCurrency(db)
  const changes: StockChange[] = []
  const stock = stockAsOf(db, on, (change) => changes.push(change))
  const documents = new Map(
    arrays<[string, string, string | null, string | null]>(
      db,
      "l.id, d.number, d.party_id, p.name",
      `document_lines l JOIN documents d ON d.id = l.document_id
       LEFT JOIN parties p ON p.id = d.party_id
       WHERE l.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(changes.map((change) => change.document_line_id))]
    ).map(([line, number, party_id, party_name]) => [line, { number, party_id, party_name }] as const)
  )
  // Archived items are listed while there's something of them.
  const items = stock.filter((item) => !item.archived_at || item.on_hand !== "0")
  const known = new Map(items.map((item) => [item.id, item]))
  for (const change of changes) {
    const item = known.get(change.item_id)
    if (!item) continue
    const source: Source = {
      date: localDay(new Date(change.created_at)),
      type: "movement",
      id: change.id,
      number: null,
      party_id: null,
      party_name: null,
      ...documents.get(change.document_line_id ?? ""),
      detail: `${item.name}: ${REASONS[change.reason]}`,
      parent_id: item.id,
    }
    if (change.quantity !== "0") {
      book.addQuantity(figureKey("item", item.id, "on_hand"), source, change.quantity)
    }
    if (change.value && item.value !== null) {
      book.add(figureKey("item", item.id, "value"), source, change.value)
      book.add("value", source, change.value)
    }
  }
  return {
    currency,
    items: items.map(({ id, name, sku, unit_label, archived_at, average_cost, value }) => ({
      item_id: id,
      name,
      sku,
      unit_label,
      archived_at,
      on_hand: book.quantity(figureKey("item", id, "on_hand"), `On hand: ${name}`),
      average_cost,
      value: value === null ? null : book.sum(figureKey("item", id, "value"), `Value: ${name}`, currency),
    })),
    total: book.sum("value", "Stock value", currency),
  }
}

export type TaxColumns = { sales: Sum; taxable: Sum; exempt: Sum; nontaxable: Sum; tax: Sum }

export type TaxReport = {
  /** By jurisdiction, in the pack's order, then name and rate. */
  rates: { jurisdiction: Jurisdiction; name: string; rate: string; taxable: Sum; exempt: Sum; tax: Sum }[]
  /** The tax of each jurisdiction that has a rate. */
  jurisdictions: { jurisdiction: Jurisdiction; tax: Sum }[]
  /** By code; the sales with none are last. */
  states: (TaxColumns & { state: string; name: string })[]
  total: TaxColumns
}

export function taxReport(db: Database, spec: Spec<"tax">, book: Ledger): TaxReport {
  const { currency } = spec
  // Keys are made once for each state and rate: there are tens of thousands of entries.
  const rates = new Map<string, { key: string; jurisdiction: Jurisdiction; name: string; rate: string }>()
  const states = new Map<string, Record<string, string>>()
  for (const { source, state, net, exempt, taxes } of salesEntries(db, spec, true).lines) {
    let inState = states.get(state)
    if (!inState) {
      const columns = ["sales", "taxable", "exempt", "nontaxable", "tax"]
      inState = Object.fromEntries(columns.map((column) => [column, figureKey("state", state, column)]))
      states.set(state, inState)
    }
    const base = !taxes.length ? "nontaxable" : exempt ? "exempt" : "taxable"
    book.add("sales", source, net)
    book.add(inState.sales, source, net)
    book.add(base, source, net)
    book.add(inState[base], source, net)
    for (const { name, jurisdiction, rate, amount } of taxes) {
      const id = `${jurisdiction}\n${name}\n${rate}`
      let found = rates.get(id)
      if (!found) {
        const key = figureKey("rate", jurisdiction, name, rate)
        rates.set(id, (found = { key, jurisdiction, name, rate }))
      }
      book.add(`${found.key}:${base}`, source, net)
      book.add(`${found.key}:tax`, source, amount)
      book.add(`tax:${jurisdiction}`, source, amount)
      book.add(inState.tax, source, amount)
      book.add("tax", source, amount)
    }
  }
  const columns = (key: (column: string) => string, of: (label: string) => string): TaxColumns => ({
    sales: book.sum(key("sales"), of("Sales"), currency),
    taxable: book.sum(key("taxable"), of("Taxable sales"), currency),
    exempt: book.sum(key("exempt"), of("Exempt sales"), currency),
    nontaxable: book.sum(key("nontaxable"), of("Sales not taxable"), currency),
    tax: book.sum(key("tax"), of("Sales tax"), currency),
  })
  const listed = [...rates.values()].sort(byRate(businessPack(db)))
  return {
    rates: listed.map(({ key, ...found }) => {
      const of = `${found.name} ${found.rate}%`
      return {
        ...found,
        taxable: book.sum(`${key}:taxable`, `Taxable sales: ${of}`, currency),
        exempt: book.sum(`${key}:exempt`, `Exempt sales: ${of}`, currency),
        tax: book.sum(`${key}:tax`, `Sales tax: ${of}`, currency),
      }
    }),
    jurisdictions: [...new Set(listed.map((found) => found.jurisdiction))].map((jurisdiction) => ({
      jurisdiction,
      tax: book.sum(`tax:${jurisdiction}`, `Sales tax: ${jurisdiction}`, currency),
    })),
    states: [...states.keys()]
      .sort((a, b) => Number(!a) - Number(!b) || a.localeCompare(b))
      .map((state) => {
        const name = state || "State not given"
        return {
          state,
          name,
          ...columns((column) => figureKey("state", state, column), (label) => `${label}: ${name}`),
        }
      }),
    total: columns((column) => column, (label) => label),
  }
}

export type YearReport = {
  year: number
  currency: string
  basis: Basis
  /** Schedule C line 1. */
  gross_receipts: Sum
  /** Line 2, as a positive amount. */
  returns: Sum
  /** Line 4. */
  cost_of_goods: Sum
  unknown_costs: number
  /** Expenses by Schedule C line, in the form's order; `line` null, last, for those without one. */
  lines: {
    line: string | null
    total: Sum
    categories: { category_id: string | null; name: string; total: Sum }[]
  }[]
  /** Added up beside line 9. */
  miles: Sum<string>
  contractors: {
    party_id: string
    name: string
    total: Sum
    /** By card or a payment app: reported by the processor. */
    card: Sum
    /** The rest, which is what the threshold is about. */
    other: Sum
    methods: { method: string; card: boolean; total: Sum }[]
    over: boolean
  }[]
  /** In the currency's smallest unit. */
  threshold: number
  /** The year is past the last one known, and the threshold is adjusted each year. */
  threshold_adjusted: boolean
}

const PROCESSED = /card|paypal|venmo|stripe|square|cash app/i

const lineOrder = (a: string | null, b: string | null) =>
  Number(a === null) - Number(b === null) ||
  (a ?? "").localeCompare(b ?? "", undefined, { numeric: true })

export function yearReport(db: Database, { year, basis }: Spec<"year">, book: Ledger): YearReport {
  const currency = businessCurrency(db)
  const period = { from: `${year}-01-01`, to: `${year}-12-31` }
  const sales = salesEntries(db, { ...period, currency, basis })
  for (const { source, credit, net } of sales.lines) {
    book.add(credit ? "returns" : "receipts", source, credit ? -net : net)
  }
  for (const { source, amount } of sales.unapplied) book.add("receipts", source, amount)
  let unknown = 0
  for (const cost of costEntries(db, currency, period)) {
    if (cost.unknown) unknown++
    book.add("cogs", cost.source, cost.amount)
  }

  const contractors = new Map(
    arrays<[string, string]>(db, "id, name", "parties WHERE is_contractor_1099 = 1")
  )
  const lines = new Map<string | null, Map<string | null, string>>()
  const paid = new Map<string, Set<string>>()
  for (const expense of expenseEntries(db, period)) {
    const { source, amount, category_id, category_name, supplier_id, method, miles } = expense
    if (miles) book.addQuantity("miles", source, miles)
    if (expense.currency !== currency) continue
    const line = expense.schedule_c_line?.trim() || null
    const categories = lines.get(line) ?? new Map<string | null, string>()
    lines.set(line, categories.set(category_id, category_name))
    book.add(figureKey("line", line ?? ""), source, amount)
    book.add(figureKey("category", category_id ?? "none"), source, amount)
    if (!supplier_id || !contractors.has(supplier_id)) continue
    paid.set(supplier_id, (paid.get(supplier_id) ?? new Set()).add(method))
    const contractor = (...parts: string[]) => figureKey("contractor", supplier_id, ...parts)
    book.add(contractor(), source, amount)
    book.add(contractor(PROCESSED.test(method) ? "card" : "other"), source, amount)
    book.add(contractor("method", method), source, amount)
  }

  const threshold = (year <= 2025 ? 600 : 2000) * 10 ** minorDigits(currency)
  return {
    year,
    currency,
    basis,
    gross_receipts: book.sum("receipts", "Gross receipts", currency),
    returns: book.sum("returns", "Returns and allowances", currency),
    cost_of_goods: book.sum("cogs", "Cost of goods sold", currency),
    unknown_costs: unknown,
    lines: [...lines.keys()].sort(lineOrder).map((line) => ({
      line,
      total: book.sum(figureKey("line", line ?? ""), line ? `Line ${line}` : "No Schedule C line", currency),
      categories: [...lines.get(line)!]
        .sort(([, a], [, b]) => a.localeCompare(b))
        .map(([category_id, name]) => ({
          category_id,
          name,
          total: book.sum(figureKey("category", category_id ?? "none"), name, currency),
        })),
    })),
    miles: book.quantity("miles", "Miles driven"),
    contractors: [...paid]
      .map(([party_id, methods]) => {
        const name = contractors.get(party_id)!
        const key = (...parts: string[]) => figureKey("contractor", party_id, ...parts)
        const other = book.sum(key("other"), `Paid to ${name}, not by card or app`, currency)
        return {
          party_id,
          name,
          total: book.sum(key(), `Paid to ${name}`, currency),
          card: book.sum(key("card"), `Paid to ${name} by card or app`, currency),
          other,
          methods: [...methods].sort().map((method) => ({
            method,
            card: PROCESSED.test(method),
            total: book.sum(key("method", method), `Paid to ${name}: ${method || "no method"}`, currency),
          })),
          over: other.amount >= threshold,
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name) || a.party_id.localeCompare(b.party_id)),
    threshold,
    threshold_adjusted: year > 2026,
  }
}
