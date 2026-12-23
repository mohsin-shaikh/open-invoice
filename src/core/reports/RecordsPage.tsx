import { useEffect, useState } from "react"
import { flushSync } from "react-dom"
import { Link, useSearchParams } from "react-router"
import { recordsQuery, type FigureRecords, type ReportRecord } from "../../db/repos/reports"
import { modulesQuery, type ModuleId } from "../../db/repos/settings"
import { EmptyState } from "../EmptyState"
import { kindOf } from "../invoices/kinds"
import { href } from "../modules"
import { Pager } from "../Pager"
import { formatDate, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { ModuleOffPage } from "../screens/pages"
import { ReportFrame } from "./ReportFrame"
import { ReportTable } from "./ReportTable"
import { badAddress, REPORTS, specFor, useReportState, type ReportState } from "./state"
import { formatAmount, plainAmount } from "./values"
import { formatCount } from "@open-invoice/shared"

const PAGE = 50

const typeName = (type: ReportRecord["type"]) => {
  if (type === "payment") return "Payment"
  if (type === "refund") return "Refund"
  if (type === "expense") return "Expense"
  if (type === "movement") return "Stock change"
  if (type === "time") return "Time"
  return kindOf(type).name
}

/** The page a record is on, or null while the module with that page is off. */
function recordPath(record: ReportRecord, modules: readonly ModuleId[]) {
  const { type, id, parent_id } = record
  const when = (module: ModuleId, path: string) => (modules.includes(module) ? path : null)
  if (type === "payment" || type === "refund") return `payments/${id}`
  if (type === "expense") return when("expenses", `expenses/${id}`)
  if (type === "movement") return when("stock", `stock/${parent_id}`)
  if (type === "time") return when("time", `time/projects/${parent_id}`)
  const path = `${kindOf(type).path}/${id}`
  if (type === "quote") return when("quotes", path)
  if (type === "sales_receipt" || type === "purchase_order") return when("stock", path)
  return path
}

/** Every row while printing, however the print was started. */
function usePrinting() {
  const [printing, setPrinting] = useState(false)
  useEffect(() => {
    // The browser takes the page as soon as the event returns.
    const before = () => flushSync(() => setPrinting(true))
    const after = () => setPrinting(false)
    window.addEventListener("beforeprint", before)
    window.addEventListener("afterprint", after)
    return () => {
      window.removeEventListener("beforeprint", before)
      window.removeEventListener("afterprint", after)
    }
  }, [])
  return printing
}

function Records({ found, currency }: { found: FigureRecords; currency: string }) {
  const modules = useRead(modulesQuery)
  const printing = usePrinting()
  const [page, setPage] = useState(1)
  const { records, unit, label } = found
  const current = Math.min(page, Math.max(1, Math.ceil(records.length / PAGE)))
  if (!modules) return null
  const shown = printing ? records : records.slice((current - 1) * PAGE, current * PAGE)
  const amount = (value: number | string) => formatAmount(unit, value, currency)

  return (
    <>
      {records.length === 0 && (
        <EmptyState title="No records" description="Nothing adds to this figure." />
      )}
      <ReportTable label={`Records: ${label}`} pinned>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Type</th>
            <th scope="col">Number</th>
            <th scope="col">Client or supplier</th>
            <th scope="col">Detail</th>
            <th scope="col" className="nx-num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {shown.map((record) => {
            const path = recordPath(record, modules)
            const type = typeName(record.type)
            return (
              <tr key={record.key}>
                <td className="nx-nowrap">{formatDate(record.date)}</td>
                <td>
                  {path ? (
                    <Link
                      to={href(path)}
                      aria-label={`${type} ${record.number ?? formatDate(record.date)}`}
                    >
                      {type}
                    </Link>
                  ) : (
                    type
                  )}
                </td>
                <td className="nx-nowrap">{record.number ?? "–"}</td>
                <td>{record.party_name ?? "–"}</td>
                <td className="nx-detail">{record.detail ?? "–"}</td>
                <td className="nx-num">{amount(record.amount)}</td>
              </tr>
            )
          })}
        </tbody>
        <tfoot>
          <tr data-row="total">
            <th scope="row" colSpan={5}>
              {records.length === 1 ? "Total of 1 record" : `Total of ${formatCount(records.length)} records`}
            </th>
            <td className="nx-num">{amount(found.total)}</td>
          </tr>
        </tfoot>
      </ReportTable>
      <Pager
        label="Records pages"
        total={records.length}
        pageSize={PAGE}
        page={current}
        onPageChange={setPage}
      />
    </>
  )
}

function csvRows({ records, unit, total }: FigureRecords, currency: string) {
  const heading = { money: `Amount (${currency})`, minutes: "Minutes", quantity: "Quantity" }[unit]
  return [
    ["Date", "Type", "Number", "Client or supplier", "Detail", heading],
    ...records.map((record) => [
      record.date,
      typeName(record.type),
      record.number ?? "",
      record.party_name ?? "",
      record.detail ?? "",
      plainAmount(unit, record.amount, currency),
    ]),
    ["", "", "", "", "Total", plainAmount(unit, total, currency)],
  ]
}

const notFound = <RecordNotFound title="Figure not found" list="Reports" path="reports" />

type ReportName = Exclude<keyof typeof REPORTS, "export">

function Loaded({ report, state }: { report: ReportName; state: ReportState }) {
  const [params] = useSearchParams()
  const figure = params.get("figure") ?? ""
  const found = useRead(recordsQuery(specFor(report, state), figure))
  if (found === undefined) return null
  if (!found) return notFound
  const currency = found.currency ?? state.currencies[0]
  return (
    <ReportFrame
      report={report}
      state={state}
      title={found.label}
      controls={false}
      back={{ to: href(REPORTS[report].path) + state.search, label: `Back to ${REPORTS[report].title}` }}
      csv={() => csvRows(found, currency)}
    >
      <Records key={figure} found={found} currency={currency} />
    </ReportFrame>
  )
}

export function RecordsPage() {
  const [params] = useSearchParams()
  const state = useReportState()
  const modules = useRead(modulesQuery)
  if (!state || !modules) return null
  const wanted = params.get("report") ?? ""
  const known = wanted !== "export" && Object.hasOwn(REPORTS, wanted)
  if (!known || badAddress(params, state)) return notFound
  const report = wanted as ReportName
  if (report === "time" && !modules.includes("time")) return <ModuleOffPage name="Time" />
  if (report === "stock" && !modules.includes("stock")) return <ModuleOffPage name="Stock" />
  return <Loaded report={report} state={state} />
}
