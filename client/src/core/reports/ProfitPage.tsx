import { profitQuery, type ProfitReport, type Sum } from "../../db/repos/reports"
import { modulesQuery } from "../../db/repos/settings"
import { EmptyState } from "../EmptyState"
import { useRead } from "../read"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { Notes, ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

type Row = { label: string; sum?: Sum; kind?: "heading" | "subtotal" | "total" }

function rowsOf(report: ProfitReport): Row[] {
  const { cost_of_goods, expenses } = report
  return [
    { label: "Income", kind: "heading" },
    ...report.income.map(({ label, total }) => ({ label, sum: total })),
    { label: "Total income", sum: report.total_income, kind: "subtotal" },
    ...(cost_of_goods
      ? ([
          { label: "Cost of goods sold", sum: cost_of_goods },
          { label: "Gross profit", sum: report.gross_profit, kind: "subtotal" },
        ] as Row[])
      : []),
    { label: "Expenses", kind: "heading" },
    ...expenses.map(({ name, total }) => ({ label: name, sum: total })),
    { label: "Total expenses", sum: report.total_expenses, kind: "subtotal" },
    { label: "Profit", sum: report.profit, kind: "total" },
  ]
}

function Profit({ state, report }: { state: ReportState; report: ProfitReport }) {
  const modules = useRead(modulesQuery)
  const { cost_of_goods, unknown_costs: unknown } = report
  const own = state.currencies[0]
  const goods = Boolean(cost_of_goods && (cost_of_goods.amount !== 0 || unknown > 0))
  const empty =
    !goods && !report.expenses.length && report.income.every(({ total }) => total.amount === 0)
  return (
    <>
      {empty && (
        <EmptyState
          title="Nothing in this period"
          description="Sales and expenses dated in it show here."
        />
      )}
      <ReportTable label="Profit and loss">
        <thead>
          <tr>
            <th scope="col">Line</th>
            <th scope="col" className="nx-num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {rowsOf(report).map(({ label, sum, kind }, index) => (
            <tr key={sum?.figure ?? index} data-row={kind}>
              {sum ? (
                <>
                  <th scope="row">{label}</th>
                  <td className="nx-num">
                    <Figure sum={sum} label={label} />
                  </td>
                </>
              ) : (
                <th scope="colgroup" colSpan={2}>
                  {label}
                </th>
              )}
            </tr>
          ))}
        </tbody>
      </ReportTable>
      <Notes
        notes={[
          unknown > 0 &&
            (unknown === 1
              ? "1 sale or return has no known cost, so its cost counts as zero."
              : `${unknown} sales or returns have no known cost, so their cost counts as zero.`),
          goods &&
            "Stock you buy counts here when it's sold, so don't also record buying it as an expense.",
          Boolean(cost_of_goods && (goods || modules?.includes("stock"))) &&
            "Stock counts and adjustments aren't part of profit.",
          state.currencies.length > 1 &&
            (cost_of_goods
              ? `Costs of sales in other currencies are counted here, in ${own}.`
              : `Costs are kept in ${own}, so this ${state.currency} report has none.`),
        ]}
      />
    </>
  )
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(profitQuery(specFor("profit", state)))
  return (
    <ReportFrame
      report="profit"
      state={state}
      csv={
        report
          ? () => [
              ["Line", `Amount (${state.currency})`],
              ...rowsOf(report).map(({ label, sum }) => [
                label,
                sum ? plainAmount("money", sum.amount, state.currency) : "",
              ]),
            ]
          : null
      }
    >
      {report && <Profit state={state} report={report} />}
    </ReportFrame>
  )
}

export function ProfitPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
