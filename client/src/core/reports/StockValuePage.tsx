import { Link, useSearchParams } from "react-router"
import { stockValueQuery, type StockValueReport } from "../../db/repos/reports"
import { modulesQuery } from "../../db/repos/settings"
import { EmptyState } from "../EmptyState"
import { DateField } from "../fields"
import { formatCost } from "../items/stockFormat"
import { href } from "../modules"
import { useRead } from "../read"
import { ModuleOffPage } from "../screens/pages"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { Notes, ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

function Stock({ report }: { report: StockValueReport }) {
  const { currency, items } = report
  if (!items.length) {
    return (
      <EmptyState
        title="No stock to value"
        description="Products that keep stock show here."
      />
    )
  }
  return (
    <>
      <ReportTable label="Stock value by item">
        <thead>
          <tr>
            <th scope="col">Item</th>
            {["On hand", "Average cost", "Value"].map((label) => (
              <th key={label} scope="col" className="nx-num">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.item_id}>
              <th scope="row">
                <Link to={href(`stock/${item.item_id}`)}>{item.name}</Link>
                {(item.sku || item.archived_at) && (
                  <span className="nx-sub nx-muted">
                    {[item.sku, item.archived_at && "Archived"].filter(Boolean).join(" · ")}
                  </span>
                )}
              </th>
              <td className="nx-num">
                <Figure sum={item.on_hand} label={`On hand, ${item.name}`} unit="quantity" />
                {item.unit_label && <span className="nx-muted"> {item.unit_label}</span>}
              </td>
              <td className="nx-num">
                {item.average_cost === null ? "Unknown" : formatCost(item.average_cost, currency)}
              </td>
              <td className="nx-num">
                {item.value ? (
                  <Figure sum={item.value} label={`Value, ${item.name}`} currency={currency} />
                ) : (
                  "Unknown"
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr data-row="total">
            <th scope="row">Total value</th>
            <td />
            <td />
            <td className="nx-num">
              <Figure sum={report.total} label="Total value" currency={currency} />
            </td>
          </tr>
        </tfoot>
      </ReportTable>
      <Notes
        notes={[
          items.some((item) => !item.value) &&
            "Items with an unknown value aren't in the total.",
        ]}
      />
    </>
  )
}

function csvRows({ currency, items, total }: StockValueReport) {
  return [
    ["Item", "SKU", "On hand", "Unit", "Average cost", "Value", "Currency"],
    ...items.map((item) => [
      item.name,
      item.sku ?? "",
      item.on_hand.amount,
      item.unit_label ?? "",
      item.average_cost ?? "Unknown",
      item.value ? plainAmount("money", item.value.amount, currency) : "Unknown",
      currency,
    ]),
    ["Total", "", "", "", "", plainAmount("money", total.amount, currency), currency],
  ]
}

function Page({ state }: { state: ReportState }) {
  const [params] = useSearchParams()
  const report = useRead(stockValueQuery(specFor("stock", state)))
  const future = state.on > state.today
  return (
    <ReportFrame
      report="stock"
      state={state}
      blocked={future}
      csv={report ? () => csvRows(report) : null}
      tools={
        <DateField
          label="Date"
          // An emptied field stays empty while the next date is typed, and counts as today.
          value={params.get("on") ?? state.today}
          error={future ? "Choose today or an earlier date." : undefined}
          onValueChange={(value) => state.set({ on: value })}
        />
      }
    >
      {report && <Stock report={report} />}
    </ReportFrame>
  )
}

export function StockValuePage() {
  const modules = useRead(modulesQuery)
  const state = useReportState()
  if (!modules) return null
  if (!modules.includes("stock")) return <ModuleOffPage name="Stock" />
  return state && <Page state={state} />
}
