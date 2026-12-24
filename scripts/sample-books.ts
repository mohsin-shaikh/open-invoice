// A sample books file for a frontend review. Run with `node scripts/sample-books.ts`.
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, resolve } from "node:path"
import { registerHooks } from "node:module"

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
const { transaction } = await import("../client/src/db/query.ts")
const billing = await import("../client/src/db/repos/billing.ts")
const documents = await import("../client/src/db/repos/documents.ts")
const expenses = await import("../client/src/db/repos/expenses.ts")
const { saveItem } = await import("../client/src/db/repos/items.ts")
const { saveParty } = await import("../client/src/db/repos/parties.ts")
const payments = await import("../client/src/db/repos/payments.ts")
const projects = await import("../client/src/db/repos/projects.ts")
const purchases = await import("../client/src/db/repos/purchases.ts")
const quotes = await import("../client/src/db/repos/quotes.ts")
const sales = await import("../client/src/db/repos/sales.ts")
const schedules = await import("../client/src/db/repos/schedules.ts")
const { seed, setModule, setSetting, updateOrganization } = await import("../client/src/db/repos/settings.ts")
const stock = await import("../client/src/db/repos/stock.ts")
const { saveTaxGroup, saveTaxRate } = await import("../client/src/db/repos/taxes.ts")
const timeRepo = await import("../client/src/db/repos/time.ts")
const { getHome } = await import("../client/src/db/repos/home.ts")
const reports = await import("../client/src/db/repos/reports.ts")

const TODAY = "2026-12-22"
const OUT = resolve("sample/books.db")

type CatalogItem = { id: string; name: string; unit: string | null; price: string }

const SQL = await initSqlJs()
const db = createDatabase(SQL)

const line = (item: CatalogItem, quantity: string, tax: string | null) => ({
  id: crypto.randomUUID(),
  item_id: item.id,
  name: item.name,
  quantity,
  unit_label: item.unit,
  unit_price: item.price,
  tax_group_id: tax,
})

function invoice(
  party_id: string,
  issue_date: string,
  due_date: string,
  lines: ReturnType<typeof line>[],
  extra: Partial<documents.DocumentDraft> = {},
) {
  const draft = {
    ...documents.newInvoice(db, { party_id, today: issue_date }),
    due_date,
    lines,
    ...extra,
  }
  const id = documents.saveDraft(db, draft)
  documents.issueDocument(db, id)
  return documents.getDocument(db, id)!
}

const built = transaction(db, () => {
  seed(db, { name: "Northline Studio", currency: "USD" })
  updateOrganization(db, {
    legal_name: "Northline Studio LLC",
    email: "hello@northline.test",
    phone: "512-555-0148",
    website: "https://northline.test",
    tax_id: "12-3456789",
    address_line1: "418 Congress Ave",
    address_line2: "Suite 200",
    city: "Austin",
    state: "TX",
    postal_code: "78701",
    country_code: "US",
  })
  for (const id of ["quotes", "recurring", "expenses", "time", "stock"] as const) setModule(db, id, true)
  setSetting(db, "notes", "Thank you for working with Northline Studio.")
  setSetting(db, "terms", "Payment is due within 30 days. Late balances may pause new work.")
  setSetting(db, "mileage_rate", "0.70")
  setSetting(db, "quote_notes", "This quote is good for 30 days.")

  const austin = saveTaxGroup(db, {
    name: "Austin",
    rate_ids: [
      saveTaxRate(db, { name: "Texas", rate: "6.25", jurisdiction: "state" }),
      saveTaxRate(db, { name: "Travis County", rate: "1", jurisdiction: "county" }),
      saveTaxRate(db, { name: "Austin", rate: "1", jurisdiction: "city" }),
    ],
  })
  const dallas = saveTaxGroup(db, {
    name: "Dallas",
    rate_ids: [saveTaxRate(db, { name: "Dallas", rate: "8.25", jurisdiction: "city" })],
  })

  const harbor = saveParty(db, {
    name: "Harbor & Pine",
    is_client: true,
    email: "accounts@harborpine.test",
    tax_id: "84-1029384",
    phone: "512-555-0190",
    default_tax_group_id: austin,
    contacts: [{ name: "Lena Ortiz", email: "lena@harborpine.test", role: "Owner", is_primary: true }],
    addresses: [
      { kind: "billing", line1: "90 Rainey St", city: "Austin", state: "TX", postal_code: "78701", country_code: "US" },
      { kind: "shipping", line1: "90 Rainey St", city: "Austin", state: "TX", postal_code: "78701", country_code: "US" },
    ],
  })
  const mesa = saveParty(db, {
    name: "Mesa Dental",
    is_client: true,
    email: "billing@mesadental.test",
    contacts: [{ name: "Priya Shah", is_primary: true }],
    addresses: [{ kind: "billing", line1: "12 Mesa Dr", city: "Austin", state: "TX", postal_code: "78704", country_code: "US" }],
    exemptions: [{ state: "TX", certificate_number: "TX-EX-4419", expires_on: "2027-06-30" }],
  })
  const brightline = saveParty(db, {
    name: "Brightline Media",
    is_client: true,
    email: "ap@brightline.test",
    default_tax_group_id: dallas,
    contacts: [{ name: "Chris Hale", role: "Producer", is_primary: true }],
    addresses: [
      { kind: "billing", line1: "500 Elm St", city: "Dallas", state: "TX", postal_code: "75201", country_code: "US" },
      { kind: "shipping", line1: "500 Elm St", city: "Dallas", state: "TX", postal_code: "75201", country_code: "US" },
    ],
  })
  const oak = saveParty(db, {
    name: "Oak Street Cafe",
    is_client: true,
    email: "oak@example.test",
    terms_days: 14,
    default_tax_group_id: austin,
    addresses: [{ kind: "billing", line1: "77 Oak St", city: "Austin", state: "TX", postal_code: "78702", country_code: "US" }],
  })
  const atelier = saveParty(db, {
    name: "Atelier Nord",
    is_client: true,
    email: "hello@ateliernord.test",
    currency: "EUR",
    addresses: [{ kind: "billing", line1: "18 Rue Oberkampf", city: "Paris", postal_code: "75011", country_code: "FR" }],
  })

  const printCo = saveParty(db, {
    name: "Lone Star Print Co",
    is_supplier: true,
    is_contractor_1099: true,
    email: "jobs@lonestarprint.test",
    tax_id: "74-5550123",
    addresses: [{ kind: "billing", line1: "200 Industrial Blvd", city: "Austin", state: "TX", postal_code: "78745", country_code: "US" }],
  })
  const metro = saveParty(db, {
    name: "Metro Office Supply",
    is_supplier: true,
    email: "orders@metrooffice.test",
    tax_id: "75-5550456",
    addresses: [{ kind: "billing", line1: "9 Warehouse Rd", city: "Austin", state: "TX", postal_code: "78744", country_code: "US" }],
  })
  const casey = saveParty(db, {
    name: "Casey Nguyen",
    is_supplier: true,
    is_contractor_1099: true,
    email: "casey@example.test",
  })

  const design: CatalogItem = {
    id: saveItem(db, {
      type: "service",
      name: "Brand design",
      unit_label: "hour",
      prices: [
        { currency: "USD", unit_price: "150" },
        { currency: "EUR", unit_price: "140" },
      ],
    }),
    name: "Brand design",
    unit: "hour",
    price: "150",
  }
  const maintain: CatalogItem = {
    id: saveItem(db, {
      type: "service",
      name: "Website maintenance",
      unit_label: "hour",
      prices: [{ currency: "USD", unit_price: "95" }],
    }),
    name: "Website maintenance",
    unit: "hour",
    price: "95",
  }
  const cards: CatalogItem = {
    id: saveItem(db, {
      type: "product",
      name: "Letterpress cards",
      sku: "CARD-100",
      barcode: "401000100001",
      unit_label: "pack",
      cost: "8.50",
      tracks_stock: true,
      reorder_level: "20",
      prices: [{ currency: "USD", unit_price: "24" }],
    }),
    name: "Letterpress cards",
    unit: "pack",
    price: "24",
  }
  const tote: CatalogItem = {
    id: saveItem(db, {
      type: "product",
      name: "Canvas tote",
      sku: "TOTE-01",
      barcode: "401000100002",
      cost: "6.00",
      tracks_stock: true,
      reorder_level: "8",
      prices: [{ currency: "USD", unit_price: "18" }],
    }),
    name: "Canvas tote",
    unit: null,
    price: "18",
  }
  const mug: CatalogItem = {
    id: saveItem(db, {
      type: "product",
      name: "Ceramic mug",
      sku: "MUG-01",
      barcode: "401000100003",
      cost: "4.25",
      tracks_stock: true,
      reorder_level: "12",
      prices: [{ currency: "USD", unit_price: "16" }],
    }),
    name: "Ceramic mug",
    unit: null,
    price: "16",
  }

  return { austin, dallas, harbor, mesa, brightline, oak, atelier, printCo, metro, casey, design, maintain, cards, tote, mug }
})

const { austin, dallas, harbor, mesa, brightline, oak, atelier, printCo, metro, casey, design, maintain, cards, tote, mug } =
  built

transaction(db, () => {
  const order = purchases.newPurchaseOrder(db, { party_id: metro, item_ids: [cards.id, tote.id, mug.id], today: "2026-01-08" })
  order.lines = [
    { ...order.lines[0], quantity: "80", unit_price: "8.50" },
    { ...order.lines[1], quantity: "40", unit_price: "6.00" },
    { ...order.lines[2], quantity: "30", unit_price: "4.25" },
  ]
  const orderId = documents.saveDraft(db, order)
  documents.issueDocument(db, orderId)
  const received = documents.getDocument(db, orderId)!
  purchases.receiveOrder(db, {
    order_id: orderId,
    lines: received.lines.map((entry) => ({
      line_id: entry.id,
      quantity: entry.quantity!,
      unit_cost: entry.unit_price,
    })),
    note: "January restock",
  })
  documents.closePurchaseOrder(db, orderId)

  const draftPo = purchases.newPurchaseOrder(db, { party_id: printCo, item_ids: [cards.id], today: TODAY })
  draftPo.lines = [{ ...draftPo.lines[0], quantity: "50", unit_price: "8.25" }]
  documents.saveDraft(db, draftPo)
})

const brand = transaction(db, () =>
  projects.saveProject(db, {
    party_id: harbor,
    name: "Harbor identity refresh",
    hourly_rate: "150",
    currency: "USD",
    notes: "Logo, type and a short brand guide.",
  }),
)
const site = transaction(db, () =>
  projects.saveProject(db, {
    party_id: brightline,
    name: "Brightline campaign site",
    hourly_rate: "150",
    currency: "USD",
    notes: null,
  }),
)

const billedHours = transaction(db, () => [
  timeRepo.saveTime(db, {
    project_id: brand,
    entry_date: "2026-02-02",
    minutes: 180,
    description: "Logo directions",
    hourly_rate: null,
    is_billable: true,
  }),
  timeRepo.saveTime(db, {
    project_id: brand,
    entry_date: "2026-02-03",
    minutes: 240,
    description: "Wordmark refinements",
    hourly_rate: null,
    is_billable: true,
  }),
])
transaction(db, () => {
  timeRepo.saveTime(db, {
    project_id: brand,
    entry_date: "2026-12-18",
    minutes: 90,
    description: "Print checks with the printer",
    hourly_rate: null,
    is_billable: true,
  })
  timeRepo.saveTime(db, {
    project_id: site,
    entry_date: "2026-12-19",
    minutes: 150,
    description: "Homepage layout",
    hourly_rate: null,
    is_billable: true,
  })
  timeRepo.saveTime(db, {
    project_id: site,
    entry_date: "2026-12-20",
    minutes: 45,
    description: "Internal critique",
    hourly_rate: null,
    is_billable: false,
  })
})

const categories = expenses.categoriesQuery().read(db)
const category = (name: string) => categories.find((entry) => entry.name === name)!.id

transaction(db, () => {
  expenses.saveExpense(db, {
    expense_date: "2026-02-04",
    amount: 18600,
    currency: "USD",
    miles: null,
    mileage_rate: null,
    category_id: category("Contract labor"),
    supplier_id: printCo,
    client_id: harbor,
    project_id: brand,
    description: "First press run of the identity cards",
    payment_method: "Check",
    receipt_path: null,
    is_billable: true,
  })
  expenses.saveExpense(db, {
    expense_date: "2026-03-12",
    amount: 240000,
    currency: "USD",
    miles: null,
    mileage_rate: null,
    category_id: category("Contract labor"),
    supplier_id: printCo,
    client_id: null,
    project_id: null,
    description: "Spring catalog printing",
    payment_method: "ACH",
    receipt_path: null,
    is_billable: false,
  })
  expenses.saveExpense(db, {
    expense_date: "2026-09-22",
    amount: 85000,
    currency: "USD",
    miles: null,
    mileage_rate: null,
    category_id: category("Contract labor"),
    supplier_id: casey,
    client_id: null,
    project_id: null,
    description: "Illustration for the fall lookbook",
    payment_method: "Card",
    receipt_path: null,
    is_billable: false,
  })
  expenses.saveExpense(db, {
    expense_date: "2026-11-09",
    amount: 0,
    currency: "USD",
    miles: "42",
    mileage_rate: "0.70",
    category_id: category("Car and truck"),
    supplier_id: null,
    client_id: harbor,
    project_id: brand,
    description: "Site visit and delivery",
    payment_method: null,
    receipt_path: null,
    is_billable: true,
  })
  expenses.saveExpense(db, {
    expense_date: "2026-12-03",
    amount: 6420,
    currency: "USD",
    miles: null,
    mileage_rate: null,
    category_id: category("Office expense"),
    supplier_id: metro,
    client_id: null,
    project_id: null,
    description: "Paper, ink and mailers",
    payment_method: "Card",
    receipt_path: null,
    is_billable: false,
  })
  expenses.saveExpense(db, {
    expense_date: "2026-12-11",
    amount: 4800,
    currency: "USD",
    miles: null,
    mileage_rate: null,
    category_id: category("Meals"),
    supplier_id: null,
    client_id: brightline,
    project_id: site,
    description: "Working lunch with the campaign team",
    payment_method: "Card",
    receipt_path: null,
    is_billable: true,
  })
})

const paid = transaction(db, () =>
  invoice(harbor, "2026-02-03", "2026-03-05", [line(design, "12", austin), line(cards, "10", austin)], {
    po_number: "HP-204",
  }),
)
transaction(db, () => {
  payments.recordPayment(db, {
    document_id: paid.id,
    amount: paid.total,
    paid_on: "2026-02-20",
    method: "ACH",
    reference: "ACH-2041",
  })
  const draftId = billing.billWork(
    db,
    { party_id: harbor, currency: "USD", work: { time: billedHours, expenses: [] }, time_lines: "entry" },
    "2026-02-03",
  )
  documents.issueDocument(db, draftId)
})

transaction(db, () => {
  const voided = invoice(oak, "2026-03-09", "2026-03-23", [line(maintain, "1", austin)])
  documents.voidDocument(db, voided.id)
})

const exempt = transaction(db, () =>
  invoice(mesa, "2026-04-15", "2026-05-15", [line(design, "6", austin)], { is_exempt: true }),
)
transaction(db, () => {
  payments.recordPayment(db, {
    document_id: exempt.id,
    amount: exempt.total,
    paid_on: "2026-05-02",
    method: "Check",
    reference: "8821",
  })
})

transaction(db, () => {
  const lost = quotes.newQuote(db, { party_id: oak, today: "2026-05-02" })
  lost.lines = [line(maintain, "10", austin)]
  const lostId = documents.saveDraft(db, lost)
  documents.issueDocument(db, lostId)
  documents.declineQuote(db, lostId)

  const extra = invoice(harbor, "2026-05-11", "2026-06-10", [line(maintain, "2", austin)])
  payments.recordPayment(db, {
    document_id: extra.id,
    amount: extra.total + 5000,
    paid_on: "2026-05-20",
    method: "ACH",
    keep_extra: true,
    notes: "Includes a $50 credit for next month",
  })
})

const partial = transaction(db, () =>
  invoice(brightline, "2026-06-12", "2026-07-12", [line(design, "8", dallas), line(maintain, "4", dallas)]),
)
transaction(db, () => {
  payments.recordPayment(db, {
    document_id: partial.id,
    amount: Math.round(partial.total / 2),
    paid_on: "2026-07-01",
    method: "Check",
    reference: "1044",
  })
})

transaction(db, () => {
  const won = quotes.newQuote(db, { party_id: brightline, today: "2026-07-08" })
  won.lines = [line(design, "16", dallas)]
  const wonId = documents.saveDraft(db, won)
  documents.issueDocument(db, wonId)
  const billed = quotes.invoiceQuote(db, wonId, { type: "all" }, "2026-07-15")
  documents.issueDocument(db, billed)
})

const credited = transaction(db, () => invoice(brightline, "2026-08-04", "2026-09-03", [line(tote, "10", dallas)]))
transaction(db, () => {
  payments.recordPayment(db, {
    document_id: credited.id,
    amount: credited.total,
    paid_on: "2026-08-18",
    method: "Card",
    reference: "ch_sample",
  })
  const note = documents.newCreditNote(db, { document_id: credited.id, today: "2026-08-21" })
  note.lines = [{ ...note.lines[0], quantity: "2" }]
  const noteId = documents.saveDraft(db, note)
  documents.issueDocument(db, noteId, "local", { restock: true })
  const issued = documents.getDocument(db, noteId)!
  const open = documents.getDocument(db, partial.id)!
  payments.applyCredit(db, { kind: "credit_note", id: noteId }, [
    { document_id: open.id, amount: Math.min(issued.total, open.balance) },
  ])
})

transaction(db, () => {
  invoice(oak, "2026-09-02", "2026-09-16", [line(maintain, "6", austin), line(tote, "4", austin)])
})

transaction(db, () => {
  const schedule = schedules.newSchedule(db, { party_id: harbor, today: "2026-10-01" })
  schedule.name = "Harbor monthly care"
  schedule.start_date = "2026-10-01"
  schedule.lines = [line(maintain, "4", austin)]
  schedules.saveSchedule(db, schedule, "2026-10-01")
  const october = schedules.createDueDrafts(db, "2026-10-01")
  if (october.failed.length) throw new Error(october.failed[0].message)
  documents.issueDocument(db, october.created[0].document_id)
})

const euro = transaction(db, () => {
  const draft = documents.newInvoice(db, { party_id: atelier, today: "2026-10-06" })
  draft.due_date = "2026-11-05"
  draft.lines = [line({ ...design, price: "140" }, "7", null)]
  const id = documents.saveDraft(db, draft)
  documents.issueDocument(db, id)
  return documents.getDocument(db, id)!
})
transaction(db, () => {
  payments.recordPayment(db, {
    document_id: euro.id,
    amount: euro.total,
    paid_on: "2026-10-28",
    method: "ACH",
  })
})

transaction(db, () => {
  const november = schedules.createDueDrafts(db, "2026-11-01")
  if (november.failed.length) throw new Error(november.failed[0].message)
  documents.issueDocument(db, november.created[0].document_id)
  invoice(oak, "2026-11-04", "2026-11-18", [line(cards, "6", austin)])

  const later = purchases.newPurchaseOrder(db, { party_id: metro, item_ids: [mug.id], today: "2026-11-18" })
  later.lines = [{ ...later.lines[0], quantity: "24", unit_price: "4.50" }]
  const laterId = documents.saveDraft(db, later)
  documents.issueDocument(db, laterId)
  const laterDoc = documents.getDocument(db, laterId)!
  purchases.receiveOrder(db, {
    order_id: laterId,
    lines: [{ line_id: laterDoc.lines[0].id, quantity: "10", unit_cost: "4.50" }],
    note: "Partial delivery",
  })
})

transaction(db, () => {
  const open = quotes.newQuote(db, { party_id: harbor, today: "2026-12-01" })
  open.lines = [line(design, "20", austin)]
  const openId = documents.saveDraft(db, open)
  documents.issueDocument(db, openId)

  const december = schedules.createDueDrafts(db, "2026-12-01")
  if (december.failed.length) throw new Error(december.failed[0].message)

  const receipt = sales.newReceipt(db, { party_id: harbor, today: "2026-12-06" })
  receipt.lines = [line(mug, "2", austin), line(tote, "1", austin)]
  const receiptId = documents.saveDraft(db, receipt)
  sales.issueReceipt(db, receiptId, { method: "Card", reference: "POS-118" })

  invoice(harbor, "2026-12-10", "2027-01-09", [line(design, "5", austin), line(maintain, "3", austin)])

  const walkIn = sales.newReceipt(db, { today: "2026-12-14" })
  walkIn.lines = [line(cards, "1", austin)]
  const walkInId = documents.saveDraft(db, walkIn)
  sales.issueReceipt(db, walkInId, { method: "Card" })

  const returned = documents.newCreditNote(db, { document_id: receiptId, today: "2026-12-16" })
  returned.lines = [{ ...returned.lines[0], quantity: "1" }]
  const returnId = documents.saveDraft(db, returned)
  sales.issueReturn(db, returnId, { restock: true, refund: { method: "Card", paid_on: "2026-12-16" } })

  const draft = documents.newInvoice(db, { party_id: harbor, today: TODAY })
  draft.lines = [line(design, "3", austin)]
  documents.saveDraft(db, draft)

  const quote = quotes.newQuote(db, { party_id: mesa, today: TODAY })
  quote.lines = [line(design, "4", austin)]
  quote.is_exempt = true
  documents.saveDraft(db, quote)
})

transaction(db, () => {
  stock.adjustStock(db, { item_id: tote.id, quantity: "-3", note: "Damaged in the stockroom", unit_cost: null })
  const mugs = stock.stockQuery().read(db).find((item) => item.id === mug.id)!
  stock.adjustStock(db, {
    item_id: mug.id,
    quantity: String(8 - Number(mugs.on_hand)),
    note: "Counted after the holiday rush",
    unit_cost: null,
  })
})

const bytes = exportDatabase(db)
mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, bytes)

const opened = openDatabase(SQL, bytes)
const home = getHome(opened, TODAY)
const usd = home.find((entry) => entry.currency === "USD")
const profit = reports.profitQuery({
  report: "profit",
  basis: "invoiced",
  currency: "USD",
  from: "2026-01-01",
  to: "2026-12-31",
}).read(opened)
const stockRows = stock.stockQuery().read(opened)
console.log(`wrote ${OUT} (${bytes.length} bytes)`)
console.log(
  JSON.stringify(
    {
      usd_owed: usd?.owed,
      usd_overdue: usd?.overdue,
      usd_drafts: usd?.drafts,
      invoices: documents.listDocuments(opened, { type: "invoice" }).map((row) => ({
        number: row.number,
        client: row.party_name,
        state: row.state,
        total: row.total,
        balance: row.balance,
      })),
      quotes: documents.listDocuments(opened, { type: "quote" }).map((row) => ({
        number: row.number,
        client: row.party_name,
        state: row.state,
      })),
      stock: stockRows.map((row) => ({ name: row.name, on_hand: row.on_hand, reorder: row.reorder_level })),
      profit: profit.profit,
    },
    null,
    2,
  ),
)
opened.close()
db.close()
