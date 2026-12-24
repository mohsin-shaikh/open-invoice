import { Link } from "react-router"
import { clientSalesQuery, type ClientSales, type ClientSalesReport } from "../../db/repos/reports"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"
import { useRead } from "../read"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

function Cells({ row, who }: { row: ClientSales; who: string }) {
  return (
    <>
      <td className="nx-num">{row.documents}</td>
      <td className="nx-num">
        <Figure sum={row.sales} label={`Sales, ${who}`} />
      </td>
      <td className="nx-num">
        <Figure sum={row.credits} label={`Credits, ${who}`} empty={row.credits.amount === 0} />
      </td>
      <td className="nx-num">
        <Figure sum={row.net} label={`Net sales, ${who}`} />
      </td>
    </>
  )
}

function Clients({ report }: { report: ClientSalesReport }) {
  if (!report.clients.length) {
    return (
      <EmptyState
        title="No sales in this period"
        description="Invoices, sales receipts and credit notes dated in it show here."
      />
    )
  }
  return (
    <ReportTable label="Sales by client">
      <thead>
        <tr>
          <th scope="col">Client</th>
          {["Documents", "Sales", "Credits", "Net sales"].map((label) => (
            <th key={label} scope="col" className="nx-num">
              {label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {report.clients.map((client) => (
          <tr key={client.party_id ?? "none"}>
            <th scope="row">
              {client.party_id ? (
                <Link to={href(`clients/${client.party_id}`)}>{client.name}</Link>
              ) : (
                client.name
              )}
            </th>
            <Cells row={client} who={client.name} />
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr data-row="total">
          <th scope="row">Total</th>
          <Cells row={report.total} who="all clients" />
        </tr>
      </tfoot>
    </ReportTable>
  )
}

function csvRows(report: ClientSalesReport, currency: string) {
  const cells = (name: string, row: ClientSales) => [
    name,
    String(row.documents),
    ...[row.sales, row.credits, row.net].map((sum) => plainAmount("money", sum.amount, currency)),
    currency,
  ]
  return [
    ["Client", "Documents", "Sales", "Credits", "Net sales", "Currency"],
    ...report.clients.map((client) => cells(client.name, client)),
    cells("Total", report.total),
  ]
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(clientSalesQuery(specFor("clients", state)))
  return (
    <ReportFrame
      report="clients"
      state={state}
      csv={report ? () => csvRows(report, state.currency) : null}
    >
      {report && <Clients report={report} />}
    </ReportFrame>
  )
}

export function ClientSalesPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
