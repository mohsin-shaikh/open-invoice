import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { insert, row } from "../query.ts"
import { ValidationError } from "./common.ts"
import {
  issueDocument,
  newCreditNote,
  saveDraft,
  voidDocument,
  type DocumentDraft,
  type DraftLine,
} from "./documents.ts"
import { saveExpense, type ExpenseInput } from "./expenses.ts"
import { getHome } from "./home.ts"
import { saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { applyCredit, receivePayment, recordPayment, recordRefund, reversePayment } from "./payments.ts"
import { saveProject } from "./projects.ts"
import {
  agingQuery,
  clientSalesQuery,
  exportQuery,
  itemSalesQuery,
  profitQuery,
  recordsQuery,
  reportCurrenciesQuery,
  stockValueQuery,
  taxQuery,
  timeQuery,
  yearQuery,
  type Basis,
  type ReportSpec,
} from "./reports.ts"
import { issueReceipt, issueReturn, newReceipt } from "./sales.ts"
import { setModule, setSetting } from "./settings.ts"
import { adjustStock, stockQuery } from "./stock.ts"
import { books } from "./testing.ts"
import { saveTime } from "./time.ts"

const year = { from: "2026-01-01", to: "2026-12-31" }
const month = (number: string) => ({ from: `2026-${number}-01`, to: `2026-${number}-31` })

const line = (values: Partial<DraftLine>): DraftLine => ({
  id: crypto.randomUUID(),
  name: "Work",
  quantity: "1",
  ...values,
})

async function setup() {
  const made = await books()
  const { db, client, tax, item } = made
  const draft = (lines: Partial<DraftLine>[], values: Partial<DocumentDraft> = {}) =>
    saveDraft(db, {
      type: "invoice",
      party_id: client,
      issue_date: "2026-03-10",
      due_date: "2026-04-10",
      lines: lines.map(line),
      ...values,
    })
  const invoice = (...args: Parameters<typeof draft>) => {
    const id = draft(...args)
    issueDocument(db, id)
    return id
  }
  // A taxed service, a sale without an item or tax, taxed shipping and 10% off: 153.88 in all.
  const mixed = (values: Partial<DocumentDraft> = {}) =>
    invoice(
      [
        { item_id: item, unit_price: "100", tax_group_id: tax },
        { unit_price: "50" },
        { kind: "shipping", unit_price: "10", tax_group_id: tax },
      ],
      { discount: { type: "percent", value: "10" }, ...values }
    )
  const pay = (document_id: string, amount: number, paid_on: string) =>
    recordPayment(db, { document_id, amount, paid_on, method: "Check" })
  const receive = (amount: number, paid_on: string) =>
    receivePayment(db, { party_id: client, currency: "USD", amount, paid_on, method: "ACH", allocations: [] })
  return { ...made, draft, invoice, mixed, pay, receive }
}

const profit = (db: Database, basis: Basis, period = year, currency = "USD") =>
  profitQuery({ report: "profit", currency, basis, ...period }).read(db)

const tax = (db: Database, basis: Basis, period = year) =>
  taxQuery({ report: "tax", currency: "USD", basis, ...period }).read(db)

/** The income lines by key, leaving out those that are nothing. */
const income = (db: Database, basis: Basis, period = year) =>
  Object.fromEntries(
    profit(db, basis, period)
      .income.filter((found) => found.total.amount)
      .map((found) => [found.key, found.total.amount])
  )

const records = (db: Database, spec: ReportSpec, figure: string) => {
  const found = recordsQuery(spec, figure).read(db)!
  const sum = found.records.reduce((total, record) => total + Number(record.amount), 0)
  expect(sum).toBeCloseTo(Number(found.total), 6)
  return found
}

test("invoiced: net of discounts, by kind of line, with shipping and without tax", async () => {
  const { db, mixed } = await setup()
  const id = mixed()
  expect(income(db, "invoiced")).toEqual({ services: 9000, other: 4500, shipping: 1000 })
  expect(profit(db, "invoiced").profit.amount).toBe(14500)
  expect(income(db, "invoiced", month("04"))).toEqual({})
  expect(income(db, "cash")).toEqual({})

  const found = tax(db, "invoiced")
  expect(found.total).toMatchObject({
    sales: { amount: 14500 },
    taxable: { amount: 10000 },
    exempt: { amount: 0 },
    nontaxable: { amount: 4500 },
    tax: { amount: 888 },
  })
  expect(found.rates.map((rate) => [rate.jurisdiction, rate.name, rate.rate, rate.taxable.amount, rate.tax.amount])).toEqual([
    ["state", "State", "6.25", 10000, 625],
    ["county", "County", "1.5", 10000, 150],
    ["city", "City", "1.125", 10000, 113],
  ])
  expect(found.states).toMatchObject([{ state: "TX", sales: { amount: 14500 }, tax: { amount: 888 } }])

  const spec: ReportSpec = { report: "profit", currency: "USD", basis: "invoiced", ...year }
  const all = records(db, spec, "income")
  // Three lines, one record.
  expect(all).toMatchObject({ label: "Income", unit: "money", currency: "USD", total: 14500 })
  expect(all.records).toMatchObject([
    { key: `invoice:${id}`, type: "invoice", id, number: "INV-0001", party_name: "Globex", amount: 14500 },
  ])
  expect(records(db, spec, "income:returns").records).toEqual([])
  expect(recordsQuery(spec, "income:unapplied").read(db)).toBeNull()
  expect(recordsQuery(spec, "nonsense").read(db)).toBeNull()
})

test("cash: a part payment is split over lines and tax parts to the cent, and the rest follows", async () => {
  const { db, mixed, pay } = await setup()
  const id = mixed()
  pay(id, 5000, "2026-03-20")
  // Weights 90.00, 5.63 1.35 1.02, 45.00, 10.00, 0.62 0.15 0.11 of 153.88.
  expect(income(db, "cash", month("03"))).toEqual({ services: 2924, other: 1462, shipping: 325 })
  expect(tax(db, "cash", month("03")).rates.map((rate) => rate.tax.amount)).toEqual([203, 49, 37])
  expect(2924 + 1462 + 325 + 203 + 49 + 37).toBe(5000)

  pay(id, 10388, "2026-04-02")
  expect(income(db, "cash", month("04"))).toEqual({ services: 6076, other: 3038, shipping: 675 })
  // Paid in full, exactly the invoice's own amounts.
  expect(income(db, "cash")).toEqual({ services: 9000, other: 4500, shipping: 1000 })
  expect(tax(db, "cash").rates.map((rate) => rate.tax.amount)).toEqual([625, 150, 113])
  const spec: ReportSpec = { report: "profit", currency: "USD", basis: "cash", ...year }
  expect(records(db, spec, "income").records).toMatchObject([
    { type: "payment", amount: 4711, detail: "INV-0001", date: "2026-03-20" },
    { type: "payment", amount: 9789, detail: "INV-0001", date: "2026-04-02" },
  ])
})

test("cash: money before its invoice is not yet applied, then moves to it on the same date", async () => {
  const { db, mixed, receive } = await setup()
  const payment = receive(20000, "2026-02-01")
  expect(income(db, "cash", month("02"))).toEqual({ unapplied: 20000 })
  const id = mixed()
  applyCredit(db, { kind: "payment", id: payment }, [{ document_id: id, amount: 15388 }])
  expect(income(db, "cash", month("02"))).toEqual({
    services: 9000,
    other: 4500,
    shipping: 1000,
    unapplied: 4612,
  })
  expect(income(db, "cash", month("03"))).toEqual({})

  // Refunding what's left takes it away on the refund's date.
  recordRefund(db, { source: { kind: "payment", id: payment }, amount: 2000, paid_on: "2026-05-01", method: "ACH" })
  expect(income(db, "cash", month("05"))).toEqual({ unapplied: -2000 })
  expect(profit(db, "cash").total_income.amount + tax(db, "cash").total.tax.amount).toBe(18000)
})

test("cash: a reversed payment and its reversal count nowhere, and void waits for it", async () => {
  const { db, mixed, pay } = await setup()
  const id = mixed()
  const payment = pay(id, 15388, "2026-03-20")
  expect(() => voidDocument(db, id)).toThrow(ValidationError)
  reversePayment(db, payment)
  expect(income(db, "cash")).toEqual({})
  expect(income(db, "invoiced")).toMatchObject({ services: 9000 })
  voidDocument(db, id)
  expect(income(db, "invoiced")).toEqual({})
  expect(tax(db, "invoiced").total.sales.amount).toBe(0)
})

test("credit notes: returns when invoiced; on cash only a refund counts, never applying one", async () => {
  const { db, mixed, pay } = await setup()
  const first = mixed()
  pay(first, 15388, "2026-03-20")
  const second = mixed({ issue_date: "2026-04-01" })
  const note = saveDraft(db, newCreditNote(db, { document_id: first, today: "2026-04-05" }))
  issueDocument(db, note)
  expect(income(db, "invoiced", month("04"))).toEqual({
    services: 9000,
    other: 4500,
    shipping: 1000,
    returns: -14500,
  })

  applyCredit(db, { kind: "credit_note", id: note }, [{ document_id: second, amount: 5388 }])
  expect(income(db, "cash", month("04"))).toEqual({})
  recordRefund(db, { source: { kind: "credit_note", id: note }, amount: 10000, paid_on: "2026-04-07", method: "ACH" })
  const found = profit(db, "cash", month("04"))
  const taxes = tax(db, "cash", month("04")).total.tax.amount
  expect(found.income.find((each) => each.key === "returns")!.label).toBe("Refunds of credit notes")
  expect(found.total_income.amount + taxes).toBe(-10000)
  expect(taxes).toBe(-577)
})

test("exempt and state: ship-to, else billing; a receipt the business's; a note its source's", async () => {
  const { db, invoice, tax: group, rates } = await setup()
  db.run("UPDATE organizations SET state = ' wa ', revision = revision + 1")
  const shipped = saveParty(db, {
    name: "Initech",
    is_client: true,
    addresses: [
      { kind: "billing", state: "TX" },
      { kind: "shipping", state: "or " },
    ],
  })
  const nowhere = saveParty(db, { name: "Umbrella", is_client: true })
  const exempt = invoice([{ unit_price: "100", tax_group_id: group }, { unit_price: "7" }], { is_exempt: true })
  invoice([{ unit_price: "10" }], { party_id: shipped })
  invoice([{ unit_price: "20" }], { party_id: nowhere })
  const receipt = saveDraft(db, {
    ...newReceipt(db, { party_id: shipped, today: "2026-03-11" }),
    lines: [line({ unit_price: "30", tax_group_id: group })],
  })
  issueReceipt(db, receipt, { method: "Cash" })
  const note = saveDraft(db, newCreditNote(db, { document_id: receipt, today: "2026-03-12" }))
  issueReturn(db, note, { restock: false, refund: { method: "Cash", paid_on: "2026-03-12" } })
  const back = saveDraft(db, newCreditNote(db, { document_id: exempt, today: "2026-03-13" }))
  // The client has moved since: the note is taxed where the invoice was.
  db.run("UPDATE addresses SET state = 'NY', revision = revision + 1")
  issueDocument(db, back)

  const found = tax(db, "invoiced")
  expect(found.states.map((state) => [state.name, state.sales.amount, state.exempt.amount, state.nontaxable.amount, state.tax.amount])).toEqual([
    ["OR", 1000, 0, 1000, 0],
    ["TX", 0, 0, 0, 0],
    ["WA", 0, 0, 0, 0],
    ["State not given", 2000, 0, 2000, 0],
  ])
  expect(found.rates).toHaveLength(rates.length)
  const march = tax(db, "invoiced", { from: "2026-03-10", to: "2026-03-10" })
  expect(march.states.find((state) => state.state === "TX")).toMatchObject({
    sales: { amount: 10700 },
    exempt: { amount: 10000 },
    taxable: { amount: 0 },
    nontaxable: { amount: 700 },
  })
  expect(march.rates[0]).toMatchObject({ taxable: { amount: 0 }, exempt: { amount: 10000 }, tax: { amount: 0 } })
  expect(records(db, { report: "tax", currency: "USD", basis: "invoiced", ...year }, march.states[0].sales.figure).records).toHaveLength(1)
})

test("a changed rate is its own row", async () => {
  const { db, invoice, tax: group, rates } = await setup()
  invoice([{ unit_price: "100", tax_group_id: group }])
  db.run("UPDATE tax_rates SET rate = '7', revision = revision + 1 WHERE id = ?", [rates[0]])
  invoice([{ unit_price: "100", tax_group_id: group }])
  const found = tax(db, "invoiced")
  expect(found.rates.map((rate) => [rate.name, rate.rate, rate.tax.amount])).toEqual([
    ["State", "6.25", 625],
    ["State", "7", 700],
    ["County", "1.5", 300],
    ["City", "1.125", 226],
  ])
  expect(found.jurisdictions[0]).toMatchObject({ jurisdiction: "state", tax: { amount: 1325 } })
})

test("a zero-decimal and a second currency stay apart", async () => {
  const { db, invoice, pay, tax: group, client } = await setup()
  const yen = invoice([{ unit_price: "1000", tax_group_id: group }], { currency: "JPY" })
  invoice([{ unit_price: "8" }], { currency: "EUR" })
  invoice([{ unit_price: "5" }])
  expect(reportCurrenciesQuery.read(db)).toEqual(["USD", "EUR", "JPY"])
  expect(profit(db, "invoiced", year, "JPY")).toMatchObject({ total_income: { amount: 1000 }, cost_of_goods: null })
  expect(profit(db, "invoiced", year, "EUR").total_income.amount).toBe(800)
  expect(profit(db, "invoiced").total_income.amount).toBe(500)

  recordPayment(db, { document_id: yen, amount: 545, paid_on: "2026-03-20", method: null })
  const half = profit(db, "cash", year, "JPY").total_income.amount
  const taxed = taxQuery({ report: "tax", currency: "JPY", basis: "cash", ...year }).read(db)
  expect([half, taxed.total.tax.amount]).toEqual([500, 45])
  pay(yen, 544, "2026-03-21")
  expect(profit(db, "cash", year, "JPY").total_income.amount).toBe(1000)
  expect(clientSalesQuery({ report: "clients", currency: "JPY", ...year }).read(db).clients).toMatchObject([
    { party_id: client, documents: 1, net: { amount: 1000 } },
  ])
})

test("receipts, returns and the cost of goods, by item and by client", async () => {
  const { db, invoice, item: service } = await setup()
  const mug = saveItem(db, { type: "product", name: "Mug", unit_label: "each", tracks_stock: true, cost: "4" })
  const unknown = saveItem(db, { type: "product", name: "Cap", tracks_stock: true })
  const receipt = saveDraft(db, {
    ...newReceipt(db, { today: "2026-03-10" }),
    lines: [
      line({ item_id: mug, quantity: "3", unit_price: "10" }),
      line({ item_id: unknown, quantity: "1.5", unit_price: "2" }),
    ],
  })
  issueReceipt(db, receipt, { method: "Cash" })
  const giveBack = (day: string, restock: boolean) => {
    const draft = newCreditNote(db, { document_id: receipt, today: day })
    const note = saveDraft(db, { ...draft, lines: [{ ...draft.lines[0], quantity: "1" }] })
    issueReturn(db, note, { restock, refund: { method: "Cash", paid_on: day } })
  }
  giveBack("2026-04-01", true)
  giveBack("2026-05-01", false)
  invoice([{ item_id: service, quantity: "2", unit_price: "100" }])

  expect(profit(db, "invoiced", month("03"))).toMatchObject({
    cost_of_goods: { amount: 1200 },
    unknown_costs: 1,
    gross_profit: { amount: 22100 },
  })
  expect(profit(db, "invoiced", month("04")).cost_of_goods!.amount).toBe(-400)
  expect(profit(db, "invoiced", month("05")).cost_of_goods!.amount).toBe(0)
  expect(profit(db, "cash", month("04"))).toMatchObject({
    total_income: { amount: -1000 },
    cost_of_goods: { amount: -400 },
  })

  const spec = { report: "items", currency: "USD", ...year } as const
  const items = itemSalesQuery(spec).read(db)
  expect(
    items.items.map((each) => [each.name, each.quantity.amount, each.sales.amount, each.cost?.amount, each.gross?.amount])
  ).toEqual([
    ["Consulting", "2", 20000, undefined, undefined],
    ["Mug", "1", 1000, 800, 200],
    ["Cap", "1.5", 300, 0, 300],
  ])
  expect(items.total).toMatchObject({ sales: { amount: 21300 }, cost: { amount: 800 }, gross: { amount: 500 } })
  const quantity = recordsQuery(spec, items.items[1].quantity.figure).read(db)!
  expect(quantity).toMatchObject({ unit: "quantity", total: "1" })
  expect(quantity.records.map((record) => record.amount)).toEqual(["3", "-1", "-1"])
  expect(records(db, spec, items.items[1].gross!.figure).records).toHaveLength(3)

  const clients = clientSalesQuery({ report: "clients", currency: "USD", ...year }).read(db)
  expect(
    clients.clients.map((each) => [each.name, each.documents, each.sales.amount, each.credits.amount, each.net.amount])
  ).toEqual([
    ["Globex", 1, 20000, 0, 20000],
    ["No customer", 3, 3300, -2000, 1300],
  ])
  expect(clients.total.net.amount).toBe(items.total.sales.amount)
  const home = getHome(db, "2026-05-15")[0]
  expect(home.months.slice(-3).map(({ count, total }) => [count, total])).toEqual([
    [2, 23300],
    [0, -1000],
    [0, -1000],
  ])
  expect(home.top_clients).toMatchObject([{ name: "Globex", count: 1, total: 20000 }])
})

const expense = (db: Database, values: Partial<ExpenseInput>) =>
  saveExpense(db, {
    expense_date: "2026-03-01",
    amount: 100,
    currency: "USD",
    miles: null,
    mileage_rate: null,
    category_id: "",
    supplier_id: null,
    client_id: null,
    project_id: null,
    description: null,
    payment_method: null,
    receipt_path: null,
    is_billable: false,
    ...values,
  })

const category = (db: Database, name: string) =>
  String(row(db, "SELECT id FROM expense_categories WHERE name = ?", [name])!.id)

test("expenses count on their date on both bases, and year-end sets them out", async () => {
  const { db, invoice } = await setup()
  invoice([{ unit_price: "5000" }])
  const contractor = saveParty(db, { name: "Pat", is_supplier: true, is_contractor_1099: true })
  const labor = category(db, "Contract labor")
  expense(db, { category_id: labor, supplier_id: contractor, amount: 200000, payment_method: "Check" })
  expense(db, { category_id: labor, supplier_id: contractor, amount: 5000, payment_method: "Credit card" })
  expense(db, { category_id: category(db, "Car and truck"), miles: "12.5", mileage_rate: "0.7" })
  expense(db, { category_id: category(db, "Advertising"), amount: 300 })
  insert(db, "expense_categories", {
    id: "misc",
    organization_id: String(row(db, "SELECT id FROM organizations")!.id),
    name: "Misc",
  })
  expense(db, { category_id: "misc", amount: 1 })
  expense(db, { category_id: labor, amount: 999, currency: "EUR" })

  for (const basis of ["invoiced", "cash"] as const) {
    expect(profit(db, basis).total_expenses.amount).toBe(206176)
  }
  const spec: ReportSpec = { report: "year", year: 2026, basis: "invoiced" }
  const found = yearQuery(spec).read(db)
  expect(found).toMatchObject({
    gross_receipts: { amount: 500000 },
    returns: { amount: 0 },
    cost_of_goods: { amount: 0 },
    miles: { amount: "12.5" },
    threshold: 200000,
    threshold_adjusted: false,
  })
  expect(found.lines.map((each) => [each.line, each.total.amount])).toEqual([
    ["8", 300],
    ["9", 875],
    ["11", 205000],
    [null, 1],
  ])
  expect(found.contractors).toMatchObject([
    { name: "Pat", total: { amount: 205000 }, card: { amount: 5000 }, other: { amount: 200000 }, over: true },
  ])
  expect(records(db, spec, found.contractors[0].methods[0].total.figure).total).toBe(200000)
  expect(records(db, spec, "miles").total).toBe("12.5")
  expect(yearQuery({ report: "year", year: 2025, basis: "cash" }).read(db).threshold).toBe(60000)
  expect(yearQuery({ report: "year", year: 2027, basis: "cash" }).read(db)).toMatchObject({
    threshold: 200000,
    threshold_adjusted: true,
  })
})

test("who owes what, by client and how late", async () => {
  const { db, mixed, pay, client } = await setup()
  const id = mixed()
  pay(id, 388, "2026-03-20")
  mixed({ issue_date: "2026-05-01", due_date: "2026-06-30" })
  const spec: ReportSpec = { report: "aging", currency: "USD", today: "2026-05-15" }
  const found = agingQuery(spec).read(db)
  expect(found.totals).toMatchObject({ total: { amount: 30388 }, count: 2 })
  expect(found.clients[0].buckets.days_31_60.amount).toBe(15000)
  expect(found.clients[0].buckets.current.amount).toBe(15388)
  const home = getHome(db, "2026-05-15")[0]
  for (const { key, total } of home.aging) expect(found.totals.buckets[key].amount).toBe(total)
  expect(records(db, spec, `client:${client}`).records).toHaveLength(2)
})

test("time by project: minutes, and unbilled work worth what billing would make it", async () => {
  const { db, client } = await setup()
  setModule(db, "time", true)
  const project = saveProject(db, {
    party_id: client,
    name: "Site",
    hourly_rate: "100",
    currency: "USD",
    notes: null,
  })
  for (const [minutes, is_billable] of [[20, true], [20, true], [20, true], [30, false]] as const) {
    saveTime(db, { project_id: project, entry_date: "2026-03-01", minutes, description: null, hourly_rate: null, is_billable })
  }
  const spec: ReportSpec = { report: "time", ...year }
  const found = timeQuery(spec).read(db)
  // An hour in one line, not three lines of 0.33.
  expect(found.total).toMatchObject({
    minutes: { amount: 90 },
    billable: { amount: 60 },
    billed: { amount: 0 },
    unbilled: { amount: 60 },
    worth: [{ currency: "USD", amount: 10000 }],
  })
  // Records of one day are in ID order, so the odd cents can be in any of them.
  const worth = records(db, spec, found.projects[0].worth.figure).records.map((each) => each.amount)
  expect(worth.sort()).toEqual([3300, 3300, 3400])
})

test("stock value on a date, from the movements recorded by the end of it", async () => {
  const { db } = await setup()
  const mug = saveItem(db, { type: "product", name: "Mug", tracks_stock: true })
  const organization_id = String(row(db, "SELECT id FROM organizations")!.id)
  const add = (quantity: string, unit_cost: string, sort_order: number, at: Date) =>
    insert(db, "stock_movements", {
      organization_id,
      item_id: mug,
      quantity,
      reason: "adjustment",
      note: "count",
      unit_cost,
      sort_order,
      created_at: at.toISOString(),
    })
  // Local times either side of a midnight.
  add("3", "1.111111", 0, new Date(2025, 11, 31, 23, 59))
  add("2", "2", 1, new Date(2026, 0, 1, 0, 1))
  const on = (day: string) => stockValueQuery({ report: "stock", on: day }).read(db)
  expect(on("2025-12-30").items).toMatchObject([{ on_hand: { amount: "0" }, value: { amount: 0 } }])
  expect(on("2025-12-31").items).toMatchObject([{ on_hand: { amount: "3" }, value: { amount: 333 } }])
  adjustStock(db, { item_id: mug, quantity: "-1", note: "Broke" })
  const now = on("2999-12-31")
  expect(now.total.amount).toBe(stockQuery().read(db)[0].value)
  expect(now.items[0].average_cost).toBe(stockQuery().read(db)[0].average_cost)
  const spec: ReportSpec = { report: "stock", on: "2999-12-31" }
  expect(records(db, spec, "value").records.map((each) => each.detail)).toEqual([
    "Mug: Adjustment",
    "Mug: Adjustment",
    "Mug: Adjustment",
  ])
  expect(records(db, spec, now.items[0].on_hand.figure).total).toBe("4")
})

test("the accountant's tables: a header, then plain text", async () => {
  const { db, mixed, pay } = await setup()
  setModule(db, "stock", true)
  pay(mixed(), 5000, "2026-03-20")
  const tables = exportQuery(year, "cash", "2026-12-22").read(db)
  const named = new Map(tables.map((each) => [each.name, each.rows]))
  expect([...named.keys()]).toEqual([
    "documents",
    "document-lines",
    "line-taxes",
    "payments",
    "payment-allocations",
    "credit-applications",
    "expenses",
    "stock-movements",
    "clients-and-suppliers",
    "items",
    "profit-and-loss-usd",
    "sales-tax-by-rate-usd",
    "sales-tax-by-state-usd",
    "sales-by-client-usd",
    "sales-by-item-usd",
    "who-owes-what-usd",
    "stock-value",
    "year-end-schedule-c",
    "year-end-contractors",
  ])
  for (const { rows } of tables) {
    for (const each of rows) expect(each).toHaveLength(rows[0].length)
  }
  expect(named.get("documents")![1]).toContain("153.88")
  expect(named.get("line-taxes")).toHaveLength(7)
  expect(named.get("payment-allocations")![1]).toContain("50.00")
  expect(named.get("sales-tax-by-rate-usd")![1]).toEqual([
    "2026-01-01", "2026-12-31", "USD", "cash", "state", "State", "6.25", "32.49", "0.00", "2.03",
  ])
})

test("the basis setting starts as invoiced and takes only the two", async () => {
  const { db } = await setup()
  expect(() => setSetting(db, "report_basis", "accrual" as Basis)).toThrow(ValidationError)
  setSetting(db, "report_basis", "cash")
})
