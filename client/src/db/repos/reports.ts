// Reports: a pure reader. Figures and their records come from reportBuild.ts.
import type { Database } from "sql.js"
import { rows } from "../query.ts"
import type { Area, Query } from "../store.ts"
import {
  agingReport,
  clientSalesReport,
  itemSalesReport,
  profitReport,
  stockValueReport,
  taxReport,
  timeReport,
  yearReport,
  type AgingReport,
  type ClientSalesReport,
  type ItemSalesReport,
  type ProfitReport,
  type ReportSpec,
  type Spec,
  type StockValueReport,
  type TaxReport,
  type TimeReport,
  type YearReport,
} from "./reportBuild.ts"
import { ledger, type FigureRecords, type Ledger, type Period } from "./reportEntries.ts"
import { exportTables, type ExportTable } from "./reportExport.ts"
import { getOrganization, type Basis } from "./settings.ts"

export type * from "./reportBuild.ts"
export type { FigureRecords, Period, ReportRecord, Sum, Unit } from "./reportEntries.ts"
export type { Basis, ExportTable }

type Reports = {
  profit: ProfitReport
  aging: AgingReport
  clients: ClientSalesReport
  items: ItemSalesReport
  time: TimeReport
  stock: StockValueReport
  tax: TaxReport
  year: YearReport
}

type Builder<R extends keyof Reports> = (db: Database, spec: Spec<R>, book: Ledger) => Reports[R]

/** Each report and everything it reads, the names in its records included. */
const REPORTS: { [R in keyof Reports]: [Builder<R>, Area[]] } = {
  profit: [profitReport, ["settings", "documents", "payments", "parties", "items", "stock", "expenses"]],
  aging: [agingReport, ["documents", "payments", "parties"]],
  clients: [clientSalesReport, ["documents", "parties"]],
  items: [itemSalesReport, ["settings", "documents", "parties", "items", "stock"]],
  time: [timeReport, ["settings", "documents", "parties", "work"]],
  stock: [stockValueReport, ["settings", "documents", "parties", "items", "stock"]],
  tax: [taxReport, ["documents", "payments", "parties"]],
  year: [yearReport, ["settings", "documents", "payments", "parties", "items", "stock", "expenses"]],
}

function reportQuery<R extends keyof Reports>(spec: Spec<R>): Query<Reports[R]> {
  const [build, areas] = REPORTS[spec.report as R]
  return {
    key: `report:${JSON.stringify(spec)}`,
    areas,
    read: (db) => build(db, spec, ledger()),
  }
}

export const profitQuery = (spec: Spec<"profit">) => reportQuery<"profit">(spec)
export const agingQuery = (spec: Spec<"aging">) => reportQuery<"aging">(spec)
export const clientSalesQuery = (spec: Spec<"clients">) => reportQuery<"clients">(spec)
export const itemSalesQuery = (spec: Spec<"items">) => reportQuery<"items">(spec)
export const timeQuery = (spec: Spec<"time">) => reportQuery<"time">(spec)
export const stockValueQuery = (spec: Spec<"stock">) => reportQuery<"stock">(spec)
export const taxQuery = (spec: Spec<"tax">) => reportQuery<"tax">(spec)
export const yearQuery = (spec: Spec<"year">) => reportQuery<"year">(spec)

/** What a figure of a report adds up. Null if the report has no such figure. */
export const recordsQuery = (spec: ReportSpec, figure: string): Query<FigureRecords | null> => ({
  key: `reportRecords:${JSON.stringify([spec, figure])}`,
  areas: REPORTS[spec.report][1],
  read: (db) => {
    const book = ledger(figure)
    ;(REPORTS[spec.report][0] as (db: Database, spec: ReportSpec, book: Ledger) => unknown)(db, spec, book)
    return book.answer(figure)
  },
})

/** The currencies reports can be in: the business's, then any other in use. */
export function reportCurrencies(db: Database) {
  const own = getOrganization(db).default_currency
  const used = rows<{ currency: string }>(
    db,
    `SELECT currency FROM documents
     WHERE type IN ('invoice', 'sales_receipt', 'credit_note') AND status = 'issued'
     UNION SELECT currency FROM payments p WHERE kind <> 'reversal'
       AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses_payment_id = p.id)
     UNION SELECT currency FROM expenses
     ORDER BY currency`
  )
  return [own, ...used.map(({ currency }) => currency).filter((currency) => currency !== own)]
}

export const reportCurrenciesQuery: Query<string[]> = {
  key: "reportCurrencies",
  areas: ["settings", "documents", "payments", "expenses"],
  read: reportCurrencies,
}

export const exportQuery = (period: Period, basis: Basis, today: string): Query<ExportTable[]> => ({
  key: `reportExport:${JSON.stringify([period.from, period.to, basis, today])}`,
  areas: ["settings", "documents", "payments", "parties", "items", "stock", "expenses", "work"],
  read: (db) => exportTables(db, period, basis, today, reportCurrencies(db)),
})
