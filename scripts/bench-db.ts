// How the database behaves at 5,000 documents. Run with `node scripts/bench-db.ts`.
import { registerHooks } from "node:module"

// The shared package imports without extensions, which Node doesn't resolve by itself.
registerHooks({
  resolve(specifier, context, next) {
    try {
      return next(specifier, context)
    } catch (error) {
      if (!specifier.startsWith(".")) throw error
      return next(`${specifier}.ts`, context)
    }
  },
})

const { default: initSqlJs } = await import("sql.js")
const { createDatabase, exportDatabase, openDatabase } = await import("../client/src/db/open.ts")
const { insert, row, rows, transaction } = await import("../client/src/db/query.ts")
const billing = await import("../client/src/db/repos/billing.ts")
const documents = await import("../client/src/db/repos/documents.ts")
const expenses = await import("../client/src/db/repos/expenses.ts")
const { findByCode, saveItem } = await import("../client/src/db/repos/items.ts")
const projects = await import("../client/src/db/repos/projects.ts")
const { getHome } = await import("../client/src/db/repos/home.ts")
const { saveParty } = await import("../client/src/db/repos/parties.ts")
const payments = await import("../client/src/db/repos/payments.ts")
const quotes = await import("../client/src/db/repos/quotes.ts")
const reports = await import("../client/src/db/repos/reports.ts")
const schedules = await import("../client/src/db/repos/schedules.ts")
const { getStatement } = await import("../client/src/db/repos/statements.ts")
const { seed, setModule } = await import("../client/src/db/repos/settings.ts")
const stock = await import("../client/src/db/repos/stock.ts")
const { saveTaxGroup, saveTaxRate } = await import("../client/src/db/repos/taxes.ts")
const timeRepo = await import("../client/src/db/repos/time.ts")

const ISSUED = 5000
const DRAFTS = 200
const AUTOSAVES = 20

const SQL = await initSqlJs()
const started = performance.now()

function time<T>(label: string, run: () => T, times = 1) {
  const from = performance.now()
  let result!: T
  for (let i = 0; i < times; i++) result = run()
  const each = (performance.now() - from) / times
  console.log(`${label.padEnd(24)}${each.toFixed(1).padStart(9)} ms`)
  return result
}

const db = createDatabase(SQL)
const { clients, items, tax } = transaction(db, () => {
  seed(db, { name: "Acme" })
  const rates = [
    saveTaxRate(db, { name: "State", rate: "6.25", jurisdiction: "state" }),
    saveTaxRate(db, { name: "County", rate: "1.5", jurisdiction: "county" }),
    saveTaxRate(db, { name: "City", rate: "1.125", jurisdiction: "city" }),
  ]
  return {
    tax: saveTaxGroup(db, { name: "Austin", rate_ids: rates }),
    clients: Array.from({ length: 300 }, (_, i) =>
      saveParty(db, {
        name: `Client ${i}`,
        is_client: true,
        email: `ap${i}@example.test`,
        addresses: [{ kind: "billing", line1: `${i} Main St`, city: "Austin", state: "TX" }],
      })
    ),
    items: Array.from({ length: 200 }, (_, i) =>
      saveItem(db, {
        type: "service",
        name: `Item ${i}`,
        prices: [{ currency: "USD", unit_price: `${i + 1}.50` }],
      })
    ),
  }
})

let made = 0
function newDraft() {
  const n = made++
  const day = String((n % 28) + 1).padStart(2, "0")
  return {
    id: crypto.randomUUID(),
    type: "invoice" as const,
    party_id: clients[n % clients.length],
    issue_date: `2026-${String((n % 12) + 1).padStart(2, "0")}-${day}`,
    due_date: "2026-12-31",
    notes: "Thank you for your business.",
    // 1 to 7 lines, 4 on average.
    lines: Array.from({ length: (n % 7) + 1 }, (_, i) => ({
      id: crypto.randomUUID(),
      item_id: items[(n + i) % items.length],
      name: `Item ${(n + i) % items.length}`,
      quantity: String(i + 1),
      unit_price: "19.99",
      tax_group_id: tax,
    })),
  }
}

const mb = (size: number) => `${(size / 1024 / 1024).toFixed(1)} MB`
const count = (table: string) => Number(row(db, `SELECT count(*) AS n FROM ${table}`)!.n)

function measure() {
  const bytes = exportDatabase(db)
  // sql.js has no dbstat table, so the history's share is what the file loses without it.
  const without = openDatabase(SQL, bytes)
  without.exec("DROP TABLE changes; VACUUM")
  const changes = bytes.length - without.export().length
  without.close()
  console.log(
    `${count("documents")} documents, ${count("document_lines")} lines, ${count("changes")} changes`
  )
  const share = Math.round((changes / bytes.length) * 100)
  console.log(`file ${mb(bytes.length)}, of which changes ${mb(changes)} (${share}%)`)
  return bytes
}

// The usual sizes and then the stress test, each with drafts for 4% as many documents.
const drafts: ReturnType<typeof newDraft>[] = []
let issued = 0
let bytes!: Uint8Array
for (const size of [500, 1000, 5000]) {
  // Committed in batches, as separate writes would be, without one enormous transaction.
  while (issued < size) {
    transaction(db, () => {
      for (let i = 0; i < 500; i++, issued++) {
        const draft = newDraft()
        documents.saveDraft(db, draft)
        documents.issueDocument(db, draft.id)
      }
    })
  }
  transaction(db, () => {
    while (drafts.length < (size * DRAFTS) / ISSUED) {
      const draft = newDraft()
      drafts.push(draft)
      for (let save = 1; save <= AUTOSAVES; save++) {
        draft.lines[0].quantity = String(save)
        documents.saveDraft(db, draft)
      }
    }
  })
  bytes = measure()
  time("export", () => exportDatabase(db), 5)
  console.log()
}
console.log(`built in ${((performance.now() - started) / 1000).toFixed(1)} s\n`)

// The size of a row's values, without SQLite's own overhead or its index entries.
const rowBytes = rows<{ name: string }>(db, "SELECT name FROM pragma_table_info('changes')")
  .map(({ name }) => `coalesce(length(CAST(${name} AS BLOB)), 0)`)
  .join(" + ")
console.log(
  `${"table".padEnd(20)}${"operation".padEnd(11)}${"changes".padStart(8)}${"data B".padStart(8)}${"row B".padStart(8)}`
)
for (const r of rows(
  db,
  `SELECT table_name, operation, count(*) AS n,
     avg(coalesce(length(CAST(data AS BLOB)), 0)) AS data, avg(${rowBytes}) AS whole
   FROM changes GROUP BY table_name, operation ORDER BY sum(${rowBytes}) DESC`
)) {
  console.log(
    String(r.table_name).padEnd(20) +
      String(r.operation).padEnd(11) +
      String(r.n).padStart(8) +
      Number(r.data).toFixed(0).padStart(8) +
      Number(r.whole).toFixed(0).padStart(8)
  )
}
console.log()

time("open", () => openDatabase(SQL, bytes).close(), 5)
time("list documents", () => documents.listDocuments(db))
const draft = drafts[0]
let quantity = AUTOSAVES
time(
  "save one draft",
  () => {
    draft.lines[0].quantity = String(++quantity)
    documents.saveDraft(db, draft)
  },
  20
)
let next = 0
time("issue one", () => documents.issueDocument(db, drafts[next++].id), 20)
// Most invoices paid and some in part, as a real year would be, so home has balances to add up.
const sent = documents.listDocuments(db, { status: "issued" })
transaction(db, () => {
  sent.forEach(({ id, total }, i) => {
    if (i % 3 === 0) return
    const amount = i % 3 === 1 ? total : Math.ceil(total / 2)
    payments.recordPayment(db, { document_id: id, amount, paid_on: "2026-12-01", method: "Check" })
  })
})
const today = "2026-12-22"
time("home", () => getHome(db, today), 5)
time("list payments", () => payments.listPayments(db), 5)
const [party_id] = clients
time("open invoices", () => payments.listOpenInvoices(db, party_id), 5)
time("client credit", () => payments.listClientCredit(db, party_id), 5)
const period = { party_id, currency: "USD", from: null, to: today, today }
time("statement", () => getStatement(db, period), 5)

// A quote invoiced in ten parts, read back among everything above.
const quote = quotes.newQuote(db, { party_id, today })
quote.lines = drafts[0].lines.map((line) => ({ ...line, id: crypto.randomUUID() }))
const quote_id = documents.saveDraft(db, quote)
documents.issueDocument(db, quote_id)
for (let i = 0; i < 10; i++) {
  quotes.invoiceQuote(db, quote_id, { type: "percent", value: "10" }, today)
}
time("quote progress", () => quotes.getQuoteProgress(db, quote_id), 5)

setModule(db, "recurring", true)
transaction(db, () => {
  for (let i = 0; i < 300; i++) {
    const input = schedules.newSchedule(db, { party_id: clients[i], today })
    input.lines = drafts[i % drafts.length].lines.map((line) => ({ ...line, id: crypto.randomUUID() }))
    schedules.saveSchedule(db, input, today)
  }
})
time("schedules list", () => schedules.listSchedules(db), 5)
time("has due", () => schedules.hasDue(db, today), 20)
const due = time("create 300 due drafts", () => schedules.createDueDrafts(db, today))
if (due.created.length !== 300 || due.failed.length) throw new Error("expected 300 drafts")
time("has due, none", () => schedules.hasDue(db, today), 20)
time("schedules list, after", () => schedules.listSchedules(db), 5)

// Time and expenses over 100 projects, half of it already on invoices, and one client with plenty left.
setModule(db, "time", true)
setModule(db, "expenses", true)
const category = expenses.categoriesQuery().read(db)[0].id
const worked = transaction(db, () =>
  Array.from({ length: 100 }, (_, i) =>
    projects.saveProject(db, {
      party_id: clients[i],
      name: `Project ${i}`,
      hourly_rate: "120",
      currency: "USD",
      notes: null,
    })
  )
)
const work = { time: [] as string[][], expenses: [] as string[][] }
for (let i = 0; i < 100; i++) {
  work.time.push([])
  work.expenses.push([])
}
const dayOf = (n: number) =>
  `2026-${String((n % 12) + 1).padStart(2, "0")}-${String((n % 28) + 1).padStart(2, "0")}`
transaction(db, () => {
  // Client 0 has 400 entries of its own, to bill 200 of.
  for (let i = 0; i < 5000; i++) {
    const n = i < 400 ? 0 : 1 + (i % 99)
    work.time[n].push(
      timeRepo.saveTime(db, {
        project_id: worked[n],
        entry_date: dayOf(i),
        minutes: 15 + (i % 200),
        description: `Task ${i}`,
        hourly_rate: null,
        is_billable: true,
      })
    )
  }
  for (let i = 0; i < 2000; i++) {
    const n = i % 100
    work.expenses[n].push(
      expenses.saveExpense(db, {
        expense_date: dayOf(i),
        amount: 100 + i,
        currency: "USD",
        miles: null,
        mileage_rate: null,
        category_id: category,
        supplier_id: null,
        client_id: null,
        project_id: worked[n],
        description: `Expense ${i}`,
        payment_method: null,
        receipt_path: null,
        is_billable: true,
      })
    )
  }
  for (let n = 50; n < 100; n++) {
    const chosen = { time: work.time[n], expenses: work.expenses[n] }
    billing.billWork(db, { party_id: clients[n], currency: "USD", work: chosen, time_lines: "entry" }, today)
  }
})
time("time list", () => timeRepo.timeQuery().read(db), 5)
time("time list, a week", () => timeRepo.timeQuery({ from: "2026-03-01", to: "2026-03-07" }).read(db), 5)
time("running timer", () => timeRepo.runningTimerQuery.read(db), 20)
time("projects", () => projects.projectsQuery().read(db), 5)
time("expenses list", () => expenses.expensesQuery().read(db), 5)
time("unbilled, one client", () => billing.unbilledQuery({ party_id: clients[0] }).read(db), 5)
time("unbilled totals", () => billing.unbilledTotalsQuery.read(db), 5)
const chosen = { time: work.time[0].slice(0, 200), expenses: [] }
const input = { party_id: clients[0], currency: "USD", work: chosen, time_lines: "entry" as const }
time("bill lines, 200", () => billing.billLines(db, input), 5)
const billedDraft = time("bill work, 200", () => billing.billWork(db, input, today))
time("read that draft", () => documents.getDocument(db, billedDraft), 5)
const again = documents.draftOf(documents.getDocument(db, billedDraft)!)
time("save it, one change", () => {
  again.notes = `${++quantity}`
  documents.saveDraft(db, again)
}, 5)
time("start timer", () => timeRepo.startTimer(db, { project_id: worked[0] }, new Date()), 20)

// 2,000 tracked products with 50,000 movements between them.
setModule(db, "stock", true)
const products = transaction(db, () =>
  Array.from({ length: 2000 }, (_, i) =>
    saveItem(db, {
      type: "product",
      name: `Product ${i}`,
      sku: `SKU-${i}`,
      barcode: `${400000 + i}`,
      tracks_stock: true,
      reorder_level: "5",
      cost: "3.5",
    })
  )
)
const organization_id = String(row(db, "SELECT id FROM organizations")!.id)
transaction(db, () => {
  for (let i = 0; i < 50_000; i++) {
    insert(db, "stock_movements", {
      organization_id,
      item_id: products[i % products.length],
      quantity: i % 3 === 0 ? "-1.5" : "4",
      reason: "adjustment",
      note: "bench",
      unit_cost: `${3 + (i % 7)}.25`,
      sort_order: Math.floor(i / products.length),
    })
  }
})
time("stock list, 2000", () => stock.stockQuery().read(db), 5)
time("stock item", () => stock.stockItemQuery(products[0]).read(db), 20)
time("item movements", () => stock.movementsQuery({ item_id: products[0] }).read(db), 20)
time("find by barcode", () => findByCode(db, "401999"), 20)
const selling = newDraft()
selling.lines = Array.from({ length: 20 }, (_, i) => ({
  id: crypto.randomUUID(),
  item_id: products[i],
  name: `Product ${i}`,
  quantity: "1",
  unit_price: "9",
  tax_group_id: tax,
}))
documents.saveDraft(db, selling)
time("check issue, 20 tracked", () => documents.checkIssue(db, selling.id), 5)
time("issue it", () => documents.issueDocument(db, selling.id))
time("its movements", () => stock.movementsQuery({ document_id: selling.id }).read(db), 5)
time("void it", () => documents.voidDocument(db, selling.id))
const counts = stock.stockQuery().read(db).map(({ id, on_hand }) => ({ item_id: id, counted: "10", expected: on_hand }))
time("count all 2000", () => stock.countStock(db, counts))

// One year's reports over all of the above.
const year = { from: "2026-01-01", to: "2026-12-31", currency: "USD" }
for (const basis of ["invoiced", "cash"] as const) {
  const profit = { report: "profit" as const, basis, ...year }
  const taxed = { report: "tax" as const, basis, ...year }
  time(`profit, ${basis}`, () => reports.profitQuery(profit).read(db), 5)
  time(`tax, ${basis}`, () => reports.taxQuery(taxed).read(db), 5)
  time(`records, ${basis}`, () => reports.recordsQuery(profit, "income").read(db), 5)
  time(`tax records, ${basis}`, () => reports.recordsQuery(taxed, "tax").read(db), 5)
  time(`year end, ${basis}`, () => reports.yearQuery({ report: "year", year: 2026, basis }).read(db), 5)
}
time("sales by client", () => reports.clientSalesQuery({ report: "clients", ...year }).read(db), 5)
time("sales by item", () => reports.itemSalesQuery({ report: "items", ...year }).read(db), 5)
time("who owes what", () => reports.agingQuery({ report: "aging", currency: "USD", today }).read(db), 5)
time("time by project", () => reports.timeQuery({ report: "time", ...year }).read(db), 5)
time("stock value, 2000", () => reports.stockValueQuery({ report: "stock", on: today }).read(db), 5)
time("export everything", () => reports.exportQuery(year, "cash", today).read(db))

console.log(`\ntotal ${((performance.now() - started) / 1000).toFixed(1)} s`)
