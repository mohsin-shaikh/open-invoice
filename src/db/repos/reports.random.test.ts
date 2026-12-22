import type { Database } from "sql.js"
import { afterEach, expect, test, vi } from "vitest"
import { row, rows, transaction } from "../query.ts"
import { billWork } from "./billing.ts"
import { addDays, ValidationError } from "./common.ts"
import {
  issueDocument,
  newCreditNote,
  saveDraft,
  StatusError,
  voidDocument,
  type DraftLine,
} from "./documents.ts"
import { categoriesQuery, saveExpense } from "./expenses.ts"
import { getHome } from "./home.ts"
import { saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import {
  applyCredit,
  CREDIT_SOURCES,
  receivePayment,
  recordPayment,
  recordRefund,
  reversePayment,
  unapplyCredit,
  type CreditSource,
} from "./payments.ts"
import { saveProject } from "./projects.ts"
import {
  agingReport,
  clientSalesReport,
  itemSalesReport,
  profitReport,
  stockValueReport,
  taxReport,
  timeReport,
  yearReport,
} from "./reportBuild.ts"
import { ledger, salesEntries, type Ledger } from "./reportEntries.ts"
import { issueReceipt, issueReturn, newReceipt, voidReceipt } from "./sales.ts"
import { setModule } from "./settings.ts"
import { adjustStock, stockQuery } from "./stock.ts"
import { saveTaxGroup, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"
import { saveTime } from "./time.ts"

const today = "2026-12-22"
const forever = { from: "2000-01-01", to: "2999-12-31" }

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

afterEach(() => vi.restoreAllMocks())

/** Every figure in a report, by its key. */
function figures(value: unknown, found = new Map<string, number>()) {
  if (!value || typeof value !== "object") return found
  const { figure, amount } = value as { figure?: string; amount?: number | string }
  if (figure !== undefined) found.set(figure, Number(amount))
  for (const inner of Object.values(value)) figures(inner, found)
  return found
}

/** Runs a report, holds every figure of it to the sum of its records, and gives the figures. */
function checked<T>(run: (book: Ledger) => T) {
  const book = ledger(true)
  const report = run(book)
  const all = figures(report)
  for (const [figure, amount] of all) {
    const { records, total } = book.answer(figure)!
    const sum = records.reduce((sum, record) => sum + Number(record.amount), 0)
    // Quantities have decimals, and are summed exactly by the ledger.
    expect([figure, Number(total), Math.round(sum * 1e6) / 1e6]).toEqual([figure, amount, amount])
  }
  return { report, all }
}

const sum = (db: Database, sql: string, params: string[]) => Number(row(db, sql, params)!.n ?? 0)

test.each([1, 2, 3])("reports agree with each other and with the books (seed %i)", { timeout: 60_000 }, async (seed) => {
  // Rows come back in ID order, so random IDs would make each run of a seed different.
  let made = 0
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`
  )
  const next = random(seed)
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(values: T[]) => {
    if (!values.length) throw new Error("nothing to act on")
    return values[int(values.length)]
  }
  const { db, client, tax, item: service } = await books()
  for (const module of ["stock", "time", "expenses"] as const) setModule(db, module, true)
  const other = saveParty(db, {
    name: "Initech",
    is_client: true,
    addresses: [{ kind: "shipping", state: "or" }],
  })
  const contractor = saveParty(db, { name: "Pat", is_supplier: true, is_contractor_1099: true })
  const rate = saveTaxRate(db, { name: "Flat", rate: "8.25" })
  const flat = saveTaxGroup(db, { name: "Flat", rate_ids: [rate] })
  const products = [
    saveItem(db, { type: "product", name: "Mug", tracks_stock: true, cost: "1.25" }),
    saveItem(db, { type: "product", name: "Pen", tracks_stock: true }),
    saveItem(db, { type: "product", name: "Box" }),
  ]
  const project = saveProject(db, {
    party_id: client,
    name: "Site",
    hourly_rate: "97",
    currency: "USD",
    notes: null,
  })

  const date = () => addDays("2026-01-01", int(20) * 9)
  const currency = () => pick(["USD", "USD", "JPY"])
  const lines = (of: string): DraftLine[] =>
    Array.from({ length: 1 + int(4) }, () => {
      const kind = pick(["item", "item", "item", "shipping"] as const)
      return {
        id: crypto.randomUUID(),
        kind,
        item_id: kind === "item" ? pick([null, service, ...products]) : null,
        name: "Thing",
        quantity: pick(["1", "2", "3", "0.5", "1.333"]),
        unit_price: of === "JPY" ? pick(["1", "137", "999"]) : pick(["0.01", "3.33", "19.99", "100"]),
        tax_group_id: pick([null, tax, tax, flat]),
        discount: pick([
          null,
          null,
          { type: "percent" as const, value: "33" },
          { type: "fixed" as const, value: "1" },
        ]),
      }
    })
  const header = () => ({
    discount: pick([null, null, { type: "percent" as const, value: "7.5" }, { type: "fixed" as const, value: "2" }]),
    is_exempt: next() < 0.15,
  })

  const openInvoices = () =>
    rows<{ id: string; party_id: string; currency: string; balance: number }>(
      db,
      `SELECT d.id, d.party_id, d.currency, b.balance FROM documents d
       JOIN document_balances b ON b.document_id = d.id
       WHERE d.type = 'invoice' AND d.status = 'issued' AND b.balance > 0 ORDER BY d.id`
    )
  const issued = (types: string) =>
    rows<{ id: string; type: string }>(
      db,
      `SELECT id, type FROM documents WHERE status = 'issued' AND type IN (${types}) ORDER BY id`
    )
  const sources = () =>
    rows<CreditSource & { party_id: string; currency: string; remaining: number }>(
      db,
      `SELECT * FROM (${CREDIT_SOURCES}) ORDER BY id`
    )
  const part = (amount: number) => (next() < 0.4 ? amount : 1 + int(amount))

  const operations: Record<string, () => void> = {
    invoice: () => {
      const of = currency()
      const id = saveDraft(db, {
        type: "invoice",
        party_id: pick([client, other]),
        currency: of,
        issue_date: date(),
        due_date: pick([null, date()]),
        lines: lines(of),
        ...header(),
      })
      issueDocument(db, id)
    },
    receipt: () => {
      const of = currency()
      const party_id = pick([null, client])
      const draft = newReceipt(db, { party_id, today: date() })
      const extra = header()
      const id = saveDraft(db, {
        ...draft,
        currency: of,
        lines: lines(of),
        ...extra,
        is_exempt: extra.is_exempt && party_id !== null,
      })
      issueReceipt(db, id, { method: "Cash" })
    },
    credit: () => {
      const source = pick(issued("'invoice', 'sales_receipt'"))
      const draft = newCreditNote(db, { document_id: source.id, today: date() })
      const id = saveDraft(db, {
        ...draft,
        lines: draft.lines.filter((_, i) => i === 0 || next() < 0.5),
      })
      if (source.type === "invoice") issueDocument(db, id, "local", { restock: next() < 0.6 })
      else issueReturn(db, id, { restock: next() < 0.6, refund: { method: "Cash", paid_on: date() } })
    },
    pay: () => {
      const invoice = pick(openInvoices())
      const extra = next() < 0.2 ? int(500) + 1 : 0
      recordPayment(db, {
        document_id: invoice.id,
        amount: extra ? invoice.balance + extra : part(invoice.balance),
        paid_on: date(),
        method: "Check",
        keep_extra: extra > 0,
      })
    },
    receive: () => {
      const invoice = pick(openInvoices())
      const amount = 1 + int(20_000)
      const allocated = next() < 0.5 ? Math.min(amount, part(invoice.balance)) : 0
      receivePayment(db, {
        party_id: invoice.party_id,
        currency: invoice.currency,
        amount,
        paid_on: date(),
        method: "ACH",
        allocations: allocated ? [{ document_id: invoice.id, amount: allocated }] : [],
      })
    },
    apply: () => {
      const [source, invoice] = pick(
        sources().flatMap((source) =>
          openInvoices()
            .filter((invoice) => invoice.party_id === source.party_id && invoice.currency === source.currency)
            .map((invoice) => [source, invoice] as const)
        )
      )
      const amount = part(Math.min(source.remaining, invoice.balance))
      applyCredit(db, { kind: source.kind, id: source.id }, [{ document_id: invoice.id, amount }])
    },
    unapply: () => {
      const applied = pick(
        rows<{ payment_id: string | null; credit_note_id: string | null; document_id: string }>(
          db,
          `SELECT a.payment_id, a.credit_note_id, a.document_id FROM payment_allocations a
           JOIN documents d ON d.id = a.document_id AND d.type = 'invoice'
           GROUP BY a.payment_id, a.credit_note_id, a.document_id HAVING sum(a.amount) > 0
           ORDER BY a.document_id, a.payment_id, a.credit_note_id`
        )
      )
      const source: CreditSource = applied.payment_id
        ? { kind: "payment", id: applied.payment_id }
        : { kind: "credit_note", id: applied.credit_note_id! }
      unapplyCredit(db, source, applied.document_id)
    },
    refund: () => {
      const source = pick(sources())
      recordRefund(db, {
        source: { kind: source.kind, id: source.id },
        amount: part(source.remaining),
        paid_on: date(),
        method: "ACH",
      })
    },
    reverse: () => {
      const payment = pick(rows<{ id: string }>(db, "SELECT id FROM payments WHERE kind <> 'reversal' ORDER BY id"))
      reversePayment(db, payment.id)
    },
    void: () => {
      const document = pick(issued("'invoice', 'sales_receipt', 'credit_note'"))
      if (document.type === "sales_receipt") voidReceipt(db, document.id)
      else voidDocument(db, document.id)
    },
    expense: () => {
      saveExpense(db, {
        expense_date: date(),
        amount: 1 + int(90_000),
        currency: currency(),
        miles: null,
        mileage_rate: null,
        category_id: pick(categoriesQuery().read(db).slice(0, 4)).id,
        supplier_id: pick([null, contractor]),
        client_id: null,
        project_id: null,
        description: null,
        payment_method: pick([null, "Check", "Card", "PayPal"]),
        receipt_path: null,
        is_billable: false,
      })
    },
    adjust: () => {
      adjustStock(db, {
        item_id: pick(products.slice(0, 2)),
        quantity: pick(["-2", "5", "12.5"]),
        unit_cost: pick([null, "0.333333", "2"]),
        note: "Found",
      })
    },
    time: () => {
      saveTime(db, {
        project_id: project,
        entry_date: date(),
        minutes: 1 + int(200),
        description: null,
        hourly_rate: pick([null, null, "33.33"]),
        is_billable: next() < 0.8,
      })
    },
    bill: () => {
      const entry = pick(
        rows<{ id: string }>(
          db,
          "SELECT id FROM time_entries WHERE is_billable = 1 AND document_line_id IS NULL ORDER BY id"
        )
      )
      const work = { time: [entry.id], expenses: [] }
      const id = billWork(db, { party_id: client, currency: "USD", work, time_lines: "entry" }, date())
      issueDocument(db, id)
    },
  }

  // Money in less money back, by the day it was paid.
  const moneyIn = (of: string, from: string, to: string) =>
    sum(
      db,
      `SELECT sum(CASE kind WHEN 'payment' THEN amount ELSE -amount END) AS n FROM payments p
       WHERE kind <> 'reversal' AND currency = ? AND paid_on BETWEEN ? AND ?
         AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id)`,
      [of, from, to]
    )
  const onDocuments = (column: string, of: string, from: string, to: string) =>
    sum(
      db,
      `SELECT sum(CASE type WHEN 'credit_note' THEN -${column} ELSE ${column} END) AS n FROM documents
       WHERE type IN ('invoice', 'sales_receipt', 'credit_note') AND status = 'issued'
         AND currency = ? AND issue_date BETWEEN ? AND ?`,
      [of, from, to]
    )

  /** The reports of a period in one currency, each held to its records and to the books. */
  function period(of: string, from: string, to: string) {
    const spec = { currency: of, from, to }
    const all: [string, Map<string, number>][] = []
    const of_ = <T>(name: string, run: (book: Ledger) => T) => {
      const found = checked(run)
      all.push([name, found.all])
      return found.report
    }
    const clients = of_("clients", (book) => clientSalesReport(db, { report: "clients", ...spec }, book))
    const items = of_("items", (book) => itemSalesReport(db, { report: "items", ...spec }, book))
    for (const basis of ["invoiced", "cash"] as const) {
      const profit = of_(`profit ${basis}`, (book) => profitReport(db, { report: "profit", basis, ...spec }, book))
      const taxes = of_(`tax ${basis}`, (book) => taxReport(db, { report: "tax", basis, ...spec }, book))
      const income = profit.total_income.amount
      expect(income + taxes.total.tax.amount).toBe(
        basis === "cash" ? moneyIn(of, from, to) : onDocuments("total", of, from, to)
      )
      const added = (values: { amount: number }[]) => values.reduce((total, { amount }) => total + amount, 0)
      expect(added(taxes.rates.map((each) => each.tax))).toBe(taxes.total.tax.amount)
      expect(added(taxes.states.map((each) => each.sales))).toBe(taxes.total.sales.amount)
      const { taxable, exempt, nontaxable, sales } = taxes.total
      expect(added([taxable, exempt, nontaxable])).toBe(sales.amount)
      if (basis === "cash") continue
      expect(taxes.total.tax.amount).toBe(onDocuments("tax_total", of, from, to))
      expect(taxes.total.exempt.amount).toBe(onDocuments("exempt_total", of, from, to))
      expect(taxes.total.taxable.amount).toBe(onDocuments("taxable_total", of, from, to))
      expect([sales.amount, clients.total.net.amount, items.total.sales.amount]).toEqual([income, income, income])
    }
    const time = of_("time", (book) => timeReport(db, { report: "time", from, to }, book))
    // What's worth something is rounded per project and rate, so doesn't add up across periods.
    for (const [name, found] of all) {
      if (name === "time") for (const key of found.keys()) if (key.includes("worth")) found.delete(key)
    }
    expect(time.total.billable.amount).toBe(time.total.billed.amount + time.total.unbilled.amount)
    return all
  }

  function check() {
    const of = currency()
    const [from, middle, to] = [date(), date(), date()].sort()
    const whole = period(of, from, to)
    if (middle < to) {
      const first = new Map(period(of, from, middle))
      const second = new Map(period(of, addDays(middle, 1), to))
      for (const [name, found] of whole) {
        const keys = new Set([...found.keys(), ...first.get(name)!.keys(), ...second.get(name)!.keys()])
        for (const key of keys) {
          const parts = (first.get(name)!.get(key) ?? 0) + (second.get(name)!.get(key) ?? 0)
          expect([name, key, Math.round(parts * 1e6) / 1e6]).toEqual([name, key, found.get(key) ?? 0])
        }
      }
    }

    // A document paid in full gives exactly its own amounts, and any other exactly what was paid.
    const cash = salesEntries(db, { currency: of, basis: "cash", ...forever }).lines
    const given = new Map<string, { net: number; tax: number }>()
    for (const line of cash) {
      const found = given.get(line.source.detail!) ?? { net: 0, tax: 0 }
      found.net += line.net
      found.tax += line.taxes.reduce((total, { amount }) => total + amount, 0)
      given.set(line.source.detail!, found)
    }
    for (const full of rows<{ number: string; type: string; total: number; tax_total: number }>(
      db,
      `SELECT d.number, d.type, d.total, d.tax_total FROM documents d JOIN document_balances b ON b.document_id = d.id
       WHERE d.status = 'issued' AND d.currency = ? AND d.total > 0 AND b.paid = d.total`,
      [of]
    )) {
      const sign = full.type === "credit_note" ? -1 : 1
      expect(given.get(full.number)).toEqual({
        net: sign * (full.total - full.tax_total) || 0,
        tax: sign * full.tax_total || 0,
      })
    }

    const aging = checked((book) => agingReport(db, { report: "aging", currency: of, today }, book)).report
    const home = getHome(db, today).find((found) => found.currency === of)
    for (const { key, total } of home?.aging ?? []) expect(aging.totals.buckets[key].amount).toBe(total)
    expect(aging.totals.total.amount).toBe(home?.owed.total ?? 0)
    const month = home?.months.at(-1 - int(12))
    if (month) {
      const spec = { currency: of, from: `${month.month}-01`, to: `${month.month}-31` }
      const sold = clientSalesReport(db, { report: "clients", ...spec }, ledger())
      expect(month.total).toBe(sold.total.net.amount)
    }
    const everyone = clientSalesReport(db, { report: "clients", currency: of, ...forever }, ledger()).clients
    for (const { party_id, total } of home?.top_clients ?? []) {
      expect(everyone.find((found) => found.party_id === party_id)!.net.amount).toBe(total)
    }

    const stock = checked((book) => stockValueReport(db, { report: "stock", on: "2999-12-31" }, book)).report
    const listed = stockQuery().read(db)
    expect(stock.total.amount).toBe(listed.reduce((total, item) => total + (item.value ?? 0), 0))
    for (const found of stock.items) {
      const item = listed.find((each) => each.id === found.item_id)!
      expect([found.on_hand.amount, found.average_cost, found.value?.amount ?? null]).toEqual([
        item.on_hand,
        item.average_cost,
        item.value,
      ])
    }

    const basis = pick(["invoiced", "cash"] as const)
    const year = checked((book) => yearReport(db, { report: "year", year: 2026, basis }, book)).report
    const spec = { currency: "USD", basis, from: "2026-01-01", to: "2026-12-31" }
    const profit = profitReport(db, { report: "profit", ...spec }, ledger())
    expect(year.gross_receipts.amount - year.returns.amount).toBe(profit.total_income.amount)
    expect(year.cost_of_goods.amount).toBe(profit.cost_of_goods!.amount)
    expect(year.lines.reduce((total, line) => total + line.total.amount, 0)).toBe(profit.total_expenses.amount)
  }

  const done = new Set<string>()
  const names = Object.keys(operations)
  // Sales and payments come up more, so there's something to act on.
  const weighted = [...names, "invoice", "invoice", "pay", "pay", "receipt", "apply", "credit"]
  for (let i = 0; i < 130; i++) {
    const name = pick(weighted)
    try {
      transaction(db, operations[name])
      done.add(name)
    } catch (error) {
      const expected =
        error instanceof StatusError ||
        error instanceof ValidationError ||
        /nothing to act on/.test(String(error))
      if (!expected) throw error
    }
    check()
  }
  expect([...done].sort()).toEqual([...names].sort())
})
