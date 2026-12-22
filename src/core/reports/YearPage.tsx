import { formatMoney } from "@open-invoice/shared"
import type { ReactNode } from "react"
import { Link } from "react-router"
import { yearQuery, type Sum, type YearReport } from "../../db/repos/reports"
import { formatQuantity } from "../items/stockFormat"
import { href } from "../modules"
import { useRead } from "../read"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { Notes, ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

type Row = {
  /** Schedule C's number, on the rows that are one of its lines. */
  line: string
  label: string
  sum?: Sum
  kind?: "heading" | "subtotal" | "category"
}

function scheduleRows(report: YearReport): Row[] {
  const rows: Row[] = [
    { line: "1", label: "Gross receipts", sum: report.gross_receipts },
    { line: "2", label: "Returns and allowances", sum: report.returns },
    { line: "4", label: "Cost of goods sold", sum: report.cost_of_goods },
    { line: "", label: "Expenses", kind: "heading" },
  ]
  type Group = Omit<YearReport["lines"][number], "total"> & { total?: Sum }
  const groups: Group[] = [...report.lines]
  // Miles sit beside line 9, whether or not anything was spent on it.
  if (report.miles.amount !== "0" && !groups.some(({ line }) => line === "9")) {
    const after = groups.findIndex(({ line }) => line === null || Number.parseInt(line) > 9)
    groups.splice(after < 0 ? groups.length : after, 0, { line: "9", categories: [] })
  }
  for (const { line, total, categories } of groups) {
    rows.push({
      line: line ?? "",
      label: line ? `Expenses on line ${line}` : "No Schedule C line",
      sum: total,
      kind: "subtotal",
    })
    rows.push(
      ...categories.map(({ name, total }): Row => ({ line: "", label: name, sum: total, kind: "category" })),
    )
  }
  return rows
}

function Schedule({ report }: { report: YearReport }) {
  const { currency, miles } = report
  return (
    <ReportTable label="Schedule C">
      <thead>
        <tr>
          <th scope="col">Line</th>
          <th scope="col">What</th>
          <th scope="col" className="nx-num">
            Amount
          </th>
        </tr>
      </thead>
      <tbody>
        {scheduleRows(report).map(({ line, label, sum, kind }, index) =>
          kind === "heading" ? (
            <tr key={label} data-row={kind}>
              <th scope="colgroup" colSpan={3}>
                {label}
              </th>
            </tr>
          ) : (
            <tr key={sum?.figure ?? index} data-row={kind}>
              <td>{line}</td>
              <th scope="row">
                {label}
                {line === "9" && miles.amount !== "0" && (
                  <span className="nx-sub">
                    Miles driven: <Figure sum={miles} label="Miles driven" unit="quantity" />
                  </span>
                )}
              </th>
              <td className="nx-num">
                {sum && <Figure sum={sum} label={label} currency={currency} />}
              </td>
            </tr>
          ),
        )}
      </tbody>
    </ReportTable>
  )
}

const thresholdText = ({ threshold, currency }: YearReport) =>
  formatMoney(threshold, currency).replace(/\.0+$/, "")

const methodName = (method: string) => method || "No method"

function Contractors({ report }: { report: YearReport }) {
  const { currency, contractors } = report
  if (!contractors.length) {
    return (
      <p>
        No contractor was paid in {report.year}. To list one here, edit the supplier, mark them as a
        1099 contractor, and record what you pay them as expenses.
      </p>
    )
  }
  const amount = (sum: Sum, label: string): ReactNode => (
    <td className="nx-num">
      <Figure sum={sum} label={label} currency={currency} />
    </td>
  )
  return (
    <ReportTable label="Contractors">
      <thead>
        <tr>
          <th scope="col">Contractor</th>
          {["Total paid", "By card or app", "Other"].map((label) => (
            <th key={label} scope="col" className="nx-num">
              {label}
            </th>
          ))}
          <th scope="col">By method</th>
        </tr>
      </thead>
      <tbody>
        {contractors.map((row) => (
          <tr key={row.party_id}>
            <th scope="row">
              <Link to={href(`suppliers/${row.party_id}`)}>{row.name}</Link>
              {row.over && <strong className="nx-sub">At or over {thresholdText(report)}</strong>}
            </th>
            {amount(row.total, `${row.name}: Total paid`)}
            {amount(row.card, `${row.name}: By card or app`)}
            {amount(row.other, `${row.name}: Other`)}
            <td className="nx-detail">
              {row.methods.map(({ method, total }) => (
                <span key={total.figure} className="nx-sub">
                  {methodName(method)}:{" "}
                  <Figure
                    sum={total}
                    label={`${row.name}: ${methodName(method)}`}
                    currency={currency}
                  />
                </span>
              ))}
            </td>
          </tr>
        ))}
      </tbody>
    </ReportTable>
  )
}

function Year({ report }: { report: YearReport }) {
  const { unknown_costs: unknown } = report
  const threshold = thresholdText(report)
  return (
    <>
      <section className="nx-section" aria-labelledby="schedule-c">
        <h2 id="schedule-c">Schedule C</h2>
        <Schedule report={report} />
      </section>
      <section className="nx-section" aria-labelledby="contractors">
        <h2 id="contractors">Contractors</h2>
        <p className="nx-muted">
          Threshold for {report.year}: {threshold} paid other than by card or payment app.
        </p>
        <Contractors report={report} />
      </section>
      <Notes
        notes={[
          "These are figures for an accountant, not a filing.",
          "Expenses are shown in full. Ask your accountant how much of meals and other expenses you can deduct.",
          "Payments by card or payment app are reported by the processor.",
          "Get a W-9 from each contractor. This app keeps no tax IDs.",
          report.threshold_adjusted &&
            `The threshold is adjusted each year. ${threshold} is the last one known.`,
          unknown > 0 &&
            (unknown === 1
              ? "1 sale or return has no known cost, so its cost counts as zero."
              : `${unknown} sales or returns have no known cost, so their cost counts as zero.`),
        ]}
      />
    </>
  )
}

function csvRows(report: YearReport) {
  const { currency, miles } = report
  const money = (sum: Sum) => plainAmount("money", sum.amount, currency)
  return [
    [
      "Table", "Line", "Name", "Amount", "By card or app", "Other", "By method",
      "At or over threshold", "Miles", "Currency",
    ],
    ...scheduleRows(report)
      .filter((row) => row.kind !== "heading")
      .map(({ line, label, sum }) => [
        "Schedule C", line, label, sum ? money(sum) : "", "", "", "", "",
        line === "9" && miles.amount !== "0" ? formatQuantity(miles.amount) : "", currency,
      ]),
    ...report.contractors.map((row) => [
      "Contractors", "", row.name, money(row.total), money(row.card), money(row.other),
      row.methods.map(({ method, total }) => `${methodName(method)} ${money(total)}`).join("; "),
      row.over ? `At or over ${thresholdText(report)}` : "No", "", currency,
    ]),
  ]
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(yearQuery(specFor("year", state)))
  return (
    <ReportFrame report="year" state={state} csv={report ? () => csvRows(report) : null}>
      {report && <Year report={report} />}
    </ReportFrame>
  )
}

export function YearPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
