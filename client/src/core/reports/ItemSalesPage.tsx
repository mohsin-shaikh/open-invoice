import { itemSalesQuery, type ItemSales, type ItemSalesReport } from "../../db/repos/reports"
import { EmptyState } from "../EmptyState"
import { useRead } from "../read"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { Notes, ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

/** Shipping and lines without an item often have no quantity to speak of. */
const counted = (row: ItemSales) => row.kind === "item" || row.quantity.amount !== "0"

const costed = (report: ItemSalesReport) => report.items.some((row) => row.cost)

const unknownNote = (count: number) =>
  `${count} ${count === 1 ? "sale or return has" : "sales or returns have"} no known cost`

function Items({ state, report }: { state: ReportState; report: ItemSalesReport }) {
  const costs = costed(report)
  const { total } = report
  const own = state.currencies[0]
  const unknown = report.items.reduce((sum, row) => sum + row.unknown_costs, 0)
  if (!report.items.length) {
    return (
      <EmptyState
        title="No sales in this period"
        description="What's on invoices, sales receipts and credit notes dated in it shows here."
      />
    )
  }
  return (
    <>
      <ReportTable label="Sales by item">
        <thead>
          <tr>
            <th scope="col">Item</th>
            {["Quantity", "Net sales", ...(costs ? ["Cost", "Gross profit"] : [])].map((label) => (
              <th key={label} scope="col" className="nx-num">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {report.items.map((row) => (
            <tr key={row.item_id ?? row.kind}>
              <th scope="row">
                {row.name}
                {row.unknown_costs > 0 && (
                  <span className="nx-sub nx-muted">{unknownNote(row.unknown_costs)}</span>
                )}
              </th>
              <td className="nx-num">
                {counted(row) ? (
                  <>
                    <Figure sum={row.quantity} label={`Quantity, ${row.name}`} unit="quantity" />
                    {row.unit_label && <span className="nx-muted"> {row.unit_label}</span>}
                  </>
                ) : (
                  "–"
                )}
              </td>
              <td className="nx-num">
                <Figure sum={row.sales} label={`Net sales, ${row.name}`} />
              </td>
              {costs && (
                <>
                  <td className="nx-num">
                    {row.cost ? <Figure sum={row.cost} label={`Cost, ${row.name}`} /> : "–"}
                  </td>
                  <td className="nx-num">
                    {row.gross ? <Figure sum={row.gross} label={`Gross profit, ${row.name}`} /> : "–"}
                  </td>
                </>
              )}
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr data-row="total">
            <th scope="row">Total</th>
            <td />
            <td className="nx-num">
              <Figure sum={total.sales} label="Net sales, all items" />
            </td>
            {costs && (
              <>
                <td className="nx-num">
                  <Figure sum={total.cost!} label="Cost, all items" />
                </td>
                <td className="nx-num">
                  <Figure sum={total.gross!} label="Gross profit, all items" />
                </td>
              </>
            )}
          </tr>
        </tfoot>
      </ReportTable>
      <Notes
        notes={[
          costs && "Cost and gross profit are only for items with a cost, in the total too.",
          unknown > 0 && `${unknownNote(unknown)}, and ${unknown === 1 ? "counts" : "count"} as nothing.`,
          state.currencies.length > 1 &&
            state.currency !== own &&
            `Costs are kept in ${own}, so this ${state.currency} report has none.`,
        ]}
      />
    </>
  )
}

function csvRows(report: ItemSalesReport, currency: string) {
  const money = (sum: { amount: number } | null) =>
    sum ? plainAmount("money", sum.amount, currency) : ""
  const costs = costed(report)
  const cost = (row: { cost: ItemSales["cost"]; gross: ItemSales["gross"] }) =>
    costs ? [money(row.cost), money(row.gross)] : []
  return [
    ["Item", "Quantity", "Unit", "Net sales", ...(costs ? ["Cost", "Gross profit"] : []), "Currency"],
    ...report.items.map((row) => [
      row.name,
      counted(row) ? row.quantity.amount : "",
      row.unit_label ?? "",
      money(row.sales),
      ...cost(row),
      currency,
    ]),
    ["Total", "", "", money(report.total.sales), ...cost(report.total), currency],
  ]
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(itemSalesQuery(specFor("items", state)))
  return (
    <ReportFrame
      report="items"
      state={state}
      csv={report ? () => csvRows(report, state.currency) : null}
    >
      {report && <Items state={state} report={report} />}
    </ReportFrame>
  )
}

export function ItemSalesPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
