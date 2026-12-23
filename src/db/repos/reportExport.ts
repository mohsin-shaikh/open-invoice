// Everything for an accountant, as tables of text: a header, then a row each. Escaping is the
// screen's, as is the ZIP.
import { minorToDecimal } from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { rows } from "../query.ts"
import { localDay } from "./common.ts"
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
import { ledger, type Period, type Sum } from "./reportEntries.ts"
import { businessPack, getOrganization, getSetting, type Basis } from "./settings.ts"

export type ExportTable = { name: string; rows: string[][] }

type Found = Record<string, string | number | null>

/** A column's header and what goes in it. */
type Column = [header: string, cell: (found: Found) => SqlValue | undefined]

const table = (name: string, columns: Column[], found: Found[]): ExportTable => ({
  name,
  rows: [
    columns.map(([header]) => header),
    ...found.map((each) => columns.map(([, cell]) => String(cell(each) ?? ""))),
  ],
})

const plain = (header: string, key: string): Column => [header, (found) => found[key]]
const yes = (header: string, key: string): Column => [header, (found) => (found[key] ? "yes" : "no")]
const money = (header: string, key: string): Column => [
  header,
  (found) => found[key] === null ? "" : minorToDecimal(Number(found[key]), String(found.currency)),
]
const words = (header: string, key: string): Column => [
  header,
  (found) => String(found[key] ?? "").replaceAll("_", " "),
]

function records(db: Database, { from, to }: Period): ExportTable[] {
  const all = (sql: string, params: SqlValue[] = []) => rows<Found>(db, sql, params)
  const dated = [from, to]
  // Drafts have no number and count nowhere. Void ones are kept, and say so.
  const DOCUMENTS = "d.status <> 'draft' AND d.issue_date BETWEEN ? AND ?"
  const ORDER = "d.issue_date, d.type, d.number"

  const documents = all(
    `SELECT d.*, p.name AS party_name FROM documents d LEFT JOIN parties p ON p.id = d.party_id
     WHERE ${DOCUMENTS} ORDER BY ${ORDER}`,
    dated
  )
  const lines = all(
    `SELECT l.*, d.type, d.number, d.currency, i.name AS item_name,
       row_number() OVER (PARTITION BY d.id ORDER BY l.sort_order, l.id) AS line
     FROM documents d JOIN document_lines l ON l.document_id = d.id
     LEFT JOIN items i ON i.id = l.item_id
     WHERE ${DOCUMENTS} ORDER BY ${ORDER}, line`,
    dated
  )
  const levels = businessPack(db).tax_levels.map((level) => level.value)
  const taxes = all(
    `WITH numbered AS (
       SELECT l.id, d.type, d.number, d.currency, d.issue_date,
         row_number() OVER (PARTITION BY d.id ORDER BY l.sort_order, l.id) AS line
       FROM documents d JOIN document_lines l ON l.document_id = d.id WHERE ${DOCUMENTS}
     )
     SELECT t.*, n.type, n.number, n.currency, n.line FROM numbered n
     JOIN line_taxes t ON t.document_line_id = n.id
     ORDER BY n.issue_date, n.type, n.number, n.line,
       coalesce((SELECT key FROM json_each(?) WHERE value = t.jurisdiction), ?), t.jurisdiction, t.name`,
    [...dated, JSON.stringify(levels), levels.length]
  )
  const payments = all(
    `SELECT p.*, c.name AS party_name,
       EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id) AS reversed
     FROM payments p LEFT JOIN parties c ON c.id = p.party_id
     WHERE p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on, p.created_at, p.id`,
    dated
  )
  const allocations = all(
    `SELECT a.payment_id, a.amount, d.type, d.number, d.currency, p.paid_on
     FROM payment_allocations a JOIN payments p ON p.id = a.payment_id
     JOIN documents d ON d.id = a.document_id
     WHERE p.paid_on BETWEEN ? AND ? ORDER BY p.paid_on, p.created_at, p.id, d.number, a.created_at`,
    dated
  )
  // Applying a credit note moves no money, so it's dated by when it was applied.
  const credits = all(
    `SELECT a.amount, a.created_at, n.number AS note, d.number, d.currency
     FROM payment_allocations a JOIN documents n ON n.id = a.credit_note_id
     JOIN documents d ON d.id = a.document_id
     WHERE n.status = 'issued' AND date(a.created_at, 'localtime') BETWEEN ? AND ?
     ORDER BY a.created_at, a.id`,
    dated
  ).map((credit) => ({ ...credit, date: localDay(new Date(String(credit.created_at))) }))
  const expenses = all(
    `SELECT e.*, s.name AS supplier_name, cat.name AS category_name, cat.schedule_c_line,
       c.name AS client_name, pr.name AS project_name
     FROM expenses e
     LEFT JOIN parties s ON s.id = e.supplier_id
     LEFT JOIN expense_categories cat ON cat.id = e.category_id
     LEFT JOIN parties c ON c.id = e.client_id
     LEFT JOIN projects pr ON pr.id = e.project_id
     WHERE e.expense_date BETWEEN ? AND ? ORDER BY e.expense_date, e.created_at, e.id`,
    dated
  )
  const movements = all(
    `SELECT m.*, i.name AS item_name, i.sku, d.number AS document_number
     FROM stock_movements m JOIN items i ON i.id = m.item_id
     LEFT JOIN document_lines l ON l.id = m.document_line_id
     LEFT JOIN documents d ON d.id = l.document_id
     ORDER BY i.name, m.item_id, m.sort_order, m.created_at, m.id`
  )
    .map((movement) => ({ ...movement, date: localDay(new Date(String(movement.created_at))) }))
    .filter((movement) => movement.date >= from && movement.date <= to)
  const parties = all(
    `SELECT p.*, b.line1, b.line2, b.city, b.state, b.postal_code, b.country_code
     FROM parties p LEFT JOIN addresses b ON b.id =
       (SELECT id FROM addresses a WHERE a.party_id = p.id AND a.kind = 'billing' ORDER BY id LIMIT 1)
     ORDER BY p.name, p.id`
  )
  const items = all(
    `SELECT i.*, (SELECT group_concat(currency || ' ' || unit_price, '; ' ORDER BY currency)
        FROM item_prices ip WHERE ip.item_id = i.id) AS prices
     FROM items i ORDER BY i.name, i.id`
  )

  return [
    table("documents", [
      words("Type", "type"), plain("Number", "number"), plain("Status", "status"),
      plain("Issue date", "issue_date"), plain("Due date", "due_date"),
      plain("Client or supplier", "party_name"), plain("Currency", "currency"),
      money("Subtotal", "subtotal"), money("Discount", "discount_total"),
      money("Shipping", "shipping_total"), money("Taxable", "taxable_total"),
      money("Exempt", "exempt_total"), money("Not taxable", "nontaxable_total"),
      money("Tax", "tax_total"), money("Total", "total"),
    ], documents),
    table("document-lines", [
      words("Document type", "type"), plain("Document number", "number"), plain("Line", "line"),
      plain("Kind", "kind"), plain("Item", "item_name"), plain("Name", "name"),
      plain("Description", "description"), plain("Quantity", "quantity"), plain("Unit", "unit_label"),
      plain("Unit price", "unit_price"), plain("Currency", "currency"), money("Amount", "amount"),
      money("Line discount", "discount_amount"), money("Document discount", "document_discount_amount"),
      money("Net", "net_amount"), money("Tax", "tax_amount"),
    ], lines),
    table("line-taxes", [
      words("Document type", "type"), plain("Document number", "number"), plain("Line", "line"),
      plain("Tax name", "name"), plain("Jurisdiction", "jurisdiction"), plain("Rate", "rate"),
      plain("Currency", "currency"), money("Taxable", "taxable_amount"),
      money("Exempt", "exempt_amount"), money("Tax", "amount"),
    ], taxes),
    table("payments", [
      plain("Date", "paid_on"), plain("Kind", "kind"), plain("Client", "party_name"),
      plain("Currency", "currency"), money("Amount", "amount"), plain("Method", "method"),
      plain("Reference", "reference"), plain("Notes", "notes"), yes("Reversed", "reversed"),
      plain("Payment ID", "id"), plain("Reverses payment ID", "reverses_payment_id"),
      plain("Refunds payment ID", "refunds_payment_id"),
    ], payments),
    table("payment-allocations", [
      plain("Date", "paid_on"), plain("Payment ID", "payment_id"), words("Document type", "type"),
      plain("Document number", "number"), plain("Currency", "currency"), money("Amount", "amount"),
    ], allocations),
    table("credit-applications", [
      plain("Date", "date"), plain("Credit note number", "note"), plain("Invoice number", "number"),
      plain("Currency", "currency"), money("Amount", "amount"),
    ], credits),
    table("expenses", [
      plain("Date", "expense_date"), plain("Supplier", "supplier_name"),
      plain("Category", "category_name"), plain("Schedule C line", "schedule_c_line"),
      plain("Description", "description"), plain("Payment method", "payment_method"),
      plain("Miles", "miles"), plain("Mileage rate", "mileage_rate"), plain("Client", "client_name"),
      plain("Project", "project_name"), plain("Currency", "currency"), money("Amount", "amount"),
      plain("Receipt file", "receipt_path"),
    ], expenses),
    table("stock-movements", [
      plain("Date", "date"), plain("Item", "item_name"), plain("SKU", "sku"), plain("Reason", "reason"),
      plain("Quantity", "quantity"), plain("Unit cost", "unit_cost"),
      plain("Document number", "document_number"), plain("Note", "note"),
    ], movements),
    table("clients-and-suppliers", [
      plain("Name", "name"), yes("Client", "is_client"), yes("Supplier", "is_supplier"),
      yes("1099 contractor", "is_contractor_1099"), plain("Tax ID", "tax_id"), plain("Email", "email"),
      plain("Phone", "phone"),
      plain("Currency", "currency"), plain("Address", "line1"), plain("Address line 2", "line2"),
      plain("City", "city"), plain("State", "state"), plain("Postal code", "postal_code"),
      plain("Country", "country_code"), plain("Archived on", "archived_at"),
    ], parties),
    table("items", [
      plain("Type", "type"), plain("Name", "name"), plain("SKU", "sku"), plain("Barcode", "barcode"),
      plain("Unit", "unit_label"), plain("Cost", "cost"), plain("Prices", "prices"),
      yes("Taxable", "is_taxable"), yes("Keeps stock", "tracks_stock"),
      plain("Reorder level", "reorder_level"), plain("Archived on", "archived_at"),
    ], items),
  ]
}

/** A report's table: its context in the first columns, then the rows. */
function sheet(name: string, context: [string, string][], header: string[], body: string[][]): ExportTable {
  const values = context.map(([, value]) => value)
  return {
    name,
    rows: [
      [...context.map(([title]) => title), ...header],
      ...body.map((row) => [...values, ...row]),
    ],
  }
}

function reports(db: Database, period: Period, basis: Basis, today: string, currencies: string[]) {
  const modules = getSetting(db, "modules")
  const business = getOrganization(db).default_currency
  const tables: ExportTable[] = []
  // A period with no start is asked for from year 1, which isn't a date to show.
  const from = period.from === "0001-01-01" ? "Start" : period.from
  const dates: [string, string][] = [["From", from], ["To", period.to]]

  for (const currency of currencies) {
    const amount = ({ amount }: Sum) => minorToDecimal(amount, currency)
    const optional = (sum: Sum | null) => (sum ? amount(sum) : "")
    const suffix = currency.toLowerCase()
    const context: [string, string][] = [...dates, ["Currency", currency]]
    const withBasis: [string, string][] = [...context, ["Basis", basis]]
    const spec = { ...period, currency }

    const profit = profitReport(db, { report: "profit", basis, ...spec }, ledger())
    tables.push(
      sheet(`profit-and-loss-${suffix}`, withBasis, ["Section", "Line", "Amount"], [
        ...profit.income.map((row) => ["Income", row.label, amount(row.total)]),
        ["Income", "Total income", amount(profit.total_income)],
        ...(profit.cost_of_goods
          ? [["Cost of goods sold", "Cost of goods sold", amount(profit.cost_of_goods)]]
          : []),
        ["Gross profit", "Gross profit", amount(profit.gross_profit)],
        ...profit.expenses.map((row) => ["Expenses", row.name, amount(row.total)]),
        ["Expenses", "Total expenses", amount(profit.total_expenses)],
        ["Profit", "Profit", amount(profit.profit)],
      ])
    )

    const tax = taxReport(db, { report: "tax", basis, ...spec }, ledger())
    tables.push(
      sheet(
        `sales-tax-by-rate-${suffix}`,
        withBasis,
        ["Jurisdiction", "Name", "Rate", "Taxable sales", "Exempt sales", "Tax"],
        tax.rates.map((row) => [
          row.jurisdiction, row.name, row.rate, amount(row.taxable), amount(row.exempt), amount(row.tax),
        ])
      ),
      sheet(
        `sales-tax-by-state-${suffix}`,
        withBasis,
        ["State", "Sales", "Taxable", "Exempt", "Not taxable", "Tax"],
        tax.states.map((row) => [
          row.name, amount(row.sales), amount(row.taxable), amount(row.exempt),
          amount(row.nontaxable), amount(row.tax),
        ])
      )
    )

    const clients = clientSalesReport(db, { report: "clients", ...spec }, ledger())
    tables.push(
      sheet(
        `sales-by-client-${suffix}`,
        context,
        ["Client", "Documents", "Sales", "Credits", "Net"],
        clients.clients.map((row) => [
          row.name, String(row.documents), amount(row.sales), amount(row.credits), amount(row.net),
        ])
      )
    )

    const items = itemSalesReport(db, { report: "items", ...spec }, ledger())
    tables.push(
      sheet(
        `sales-by-item-${suffix}`,
        context,
        ["Item", "Quantity", "Net sales", "Cost", "Gross profit"],
        items.items.map((row) => [
          row.name, row.quantity.amount, amount(row.sales), optional(row.cost), optional(row.gross),
        ])
      )
    )

    const aging = agingReport(db, { report: "aging", currency, today }, ledger())
    tables.push(
      sheet(
        `who-owes-what-${suffix}`,
        [["As of", today], ["Currency", currency]],
        ["Client", "Not due yet", "1-30 days", "31-60 days", "61-90 days", "Over 90 days", "No due date", "Total"],
        aging.clients.map((row) => [
          row.name, ...Object.values(row.buckets).map(amount), amount(row.total),
        ])
      )
    )
  }

  if (modules.includes("time")) {
    const time = timeReport(db, { report: "time", ...period }, ledger())
    tables.push(
      sheet(
        "time-by-project",
        dates,
        ["Client", "Project", "Minutes", "Billable minutes", "Billed minutes", "Unbilled minutes", "Currency", "Unbilled worth"],
        time.projects.map((row) => [
          row.party_name, row.name, ...[row.minutes, row.billable, row.billed, row.unbilled].map((sum) => String(sum.amount)),
          row.currency, minorToDecimal(row.worth.amount, row.currency),
        ])
      )
    )
  }

  if (modules.includes("stock")) {
    // A period that runs on past today is valued as things stand.
    const on = period.to < today ? period.to : today
    const stock = stockValueReport(db, { report: "stock", on }, ledger())
    tables.push(
      sheet(
        "stock-value",
        [["On", on], ["Currency", stock.currency]],
        ["Item", "SKU", "On hand", "Average cost", "Value"],
        stock.items.map((row) => [
          row.name, row.sku ?? "", row.on_hand.amount, row.average_cost ?? "",
          row.value ? minorToDecimal(row.value.amount, stock.currency) : "",
        ])
      )
    )
  }

  const year = Number(period.to.slice(0, 4))
  const found = yearReport(db, { report: "year", year, basis }, ledger())
  const amount = ({ amount }: Sum) => minorToDecimal(amount, business)
  const context: [string, string][] = [["Year", String(year)], ["Currency", business], ["Basis", basis]]
  tables.push(
    sheet(`year-end-schedule-c`, context, ["Line", "Category", "Amount"], [
      ["1", "Gross receipts", amount(found.gross_receipts)],
      ["2", "Returns and allowances", amount(found.returns)],
      ["4", "Cost of goods sold", amount(found.cost_of_goods)],
      ...found.lines.flatMap(({ line, categories }) =>
        categories.map((category) => [line ?? "", category.name, amount(category.total)])
      ),
      ["9", "Miles driven (miles, not money)", found.miles.amount],
    ]),
    sheet(
      "year-end-contractors",
      context,
      ["Contractor", "Total paid", "By card or app", "Other", "Threshold", "At or over threshold"],
      found.contractors.map((row) => [
        row.name, amount(row.total), amount(row.card), amount(row.other), minorToDecimal(found.threshold, business),
        row.over ? "yes" : "no",
      ])
    )
  )
  return tables
}

export const exportTables = (
  db: Database,
  period: Period,
  basis: Basis,
  today: string,
  currencies: string[]
): ExportTable[] => [...records(db, period), ...reports(db, period, basis, today, currencies)]
