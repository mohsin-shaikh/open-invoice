import { Link } from "react-router"
import type { AgingKey } from "../../db/repos/home"
import { agingQuery, type AgingReport, type AgingRow } from "../../db/repos/reports"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"
import { useRead } from "../read"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

const BUCKETS: [AgingKey, string][] = [
  ["current", "Not due yet"],
  ["days_1_30", "1–30 days late"],
  ["days_31_60", "31–60 days late"],
  ["days_61_90", "61–90 days late"],
  ["over_90", "Over 90 days late"],
  ["undated", "No due date"],
]

const shownBuckets = ({ totals }: AgingReport) =>
  BUCKETS.filter(([key]) => key !== "undated" || totals.buckets.undated.amount !== 0)

function Cells({ row, who, buckets }: { row: AgingRow; who: string; buckets: typeof BUCKETS }) {
  return (
    <>
      {buckets.map(([key, label]) => (
        <td key={key} className="nx-num">
          <Figure
            sum={row.buckets[key]}
            label={`${who}: ${label}`}
            empty={row.buckets[key].amount === 0}
          />
        </td>
      ))}
      <td className="nx-num">
        <Figure sum={row.total} label={`${who}: Total`} empty={row.total.amount === 0} />
      </td>
    </>
  )
}

function Aging({ report }: { report: AgingReport }) {
  const buckets = shownBuckets(report)
  if (!report.clients.length) {
    return <EmptyState title="Nothing is owed" description="Unpaid invoices show here." />
  }
  return (
    <ReportTable label="Owed by client">
      <thead>
        <tr>
          <th scope="col">Client</th>
          {buckets.map(([key, label]) => (
            <th key={key} scope="col" className="nx-num">
              {label}
            </th>
          ))}
          <th scope="col" className="nx-num">
            Total
          </th>
        </tr>
      </thead>
      <tbody>
        {report.clients.map((client) => (
          <tr key={client.party_id}>
            <th scope="row">
              <Link to={href(`clients/${client.party_id}`)}>{client.name}</Link>
            </th>
            <Cells row={client} who={client.name} buckets={buckets} />
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr data-row="total">
          <th scope="row">Total</th>
          <Cells row={report.totals} who="All clients" buckets={buckets} />
        </tr>
      </tfoot>
    </ReportTable>
  )
}

function csvRows(report: AgingReport, currency: string) {
  const buckets = shownBuckets(report)
  const cells = (name: string, row: AgingRow) => [
    name,
    ...buckets.map(([key]) => plainAmount("money", row.buckets[key].amount, currency)),
    plainAmount("money", row.total.amount, currency),
    currency,
  ]
  return [
    ["Client", ...buckets.map(([, label]) => label), "Total", "Currency"],
    ...report.clients.map((client) => cells(client.name, client)),
    cells("Total", report.totals),
  ]
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(agingQuery(specFor("aging", state)))
  return (
    <ReportFrame
      report="aging"
      state={state}
      csv={report ? () => csvRows(report, state.currency) : null}
    >
      {report && <Aging report={report} />}
    </ReportFrame>
  )
}

export function AgingPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
