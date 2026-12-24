import { findCountryPack, taxLevelLabel, type CountryPack } from "@open-invoice/shared"
import { taxQuery, type TaxReport } from "../../db/repos/reports"
import { organizationQuery } from "../../db/repos/settings"
import { EmptyState } from "../EmptyState"
import { useRead } from "../read"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { Notes, ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

const RATE_COLUMNS = [
  ["taxable", "Taxable sales"],
  ["exempt", "Exempt sales"],
  ["tax", "Tax"],
] as const

const STATE_COLUMNS = [
  ["sales", "Sales"],
  ["taxable", "Taxable"],
  ["exempt", "Exempt"],
  ["nontaxable", "Not taxable"],
  ["tax", "Tax"],
] as const

function Head({ first, columns }: { first: string[]; columns: readonly (readonly string[])[] }) {
  return (
    <thead>
      <tr>
        {first.map((label, index) => (
          <th key={label} scope="col" className={index ? "nx-num" : undefined}>
            {label}
          </th>
        ))}
        {columns.map(([key, label]) => (
          <th key={key} scope="col" className="nx-num">
            {label}
          </th>
        ))}
      </tr>
    </thead>
  )
}

function StateCells({ row, who }: { row: TaxReport["total"]; who: string }) {
  return STATE_COLUMNS.map(([key, label]) => (
    <td key={key} className="nx-num">
      <Figure sum={row[key]} label={`${who}: ${label}`} />
    </td>
  ))
}

type TaxProps = { state: ReportState; report: TaxReport; pack: CountryPack }

function Tax({ state, report, pack }: TaxProps) {
  const cash = state.basis === "cash"
  return (
    <>
      {!report.states.length && (
        <EmptyState title="Nothing in this period" description="Sales dated in it show here." />
      )}
      {report.rates.length > 0 && (
        <section className="nx-section" aria-labelledby="tax-by-rate">
          <h2 id="tax-by-rate">By rate</h2>
          <ReportTable label="Sales tax by rate">
            <Head first={["Name", "Rate"]} columns={RATE_COLUMNS} />
            {report.jurisdictions.map(({ jurisdiction, tax }) => {
              const title = taxLevelLabel(pack, jurisdiction)
              return (
                <tbody key={jurisdiction}>
                  <tr data-row="heading">
                    <th scope="colgroup" colSpan={5}>
                      {title}
                    </th>
                  </tr>
                  {report.rates
                    .filter((rate) => rate.jurisdiction === jurisdiction)
                    .map((rate) => (
                      <tr key={rate.tax.figure}>
                        <th scope="row">{rate.name}</th>
                        <td className="nx-num">{rate.rate}%</td>
                        {RATE_COLUMNS.map(([key, label]) => (
                          <td key={key} className="nx-num">
                            <Figure sum={rate[key]} label={`${rate.name} ${rate.rate}%: ${label}`} />
                          </td>
                        ))}
                      </tr>
                    ))}
                  <tr data-row="subtotal">
                    <th scope="row" colSpan={4}>
                      {title} tax
                    </th>
                    <td className="nx-num">
                      <Figure sum={tax} label={`${title} tax`} />
                    </td>
                  </tr>
                </tbody>
              )
            })}
            <tfoot>
              <tr data-row="total">
                <th scope="row" colSpan={4}>
                  Total tax
                </th>
                <td className="nx-num">
                  <Figure sum={report.total.tax} label="Total tax" />
                </td>
              </tr>
            </tfoot>
          </ReportTable>
        </section>
      )}
      {report.states.length > 0 && (
        <section className="nx-section" aria-labelledby="tax-by-state">
          <h2 id="tax-by-state">By state</h2>
          <ReportTable label="Sales tax by state">
            <Head first={["State"]} columns={STATE_COLUMNS} />
            <tbody>
              {report.states.map((row) => (
                <tr key={row.state}>
                  <th scope="row">{row.name}</th>
                  <StateCells row={row} who={row.name} />
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr data-row="total">
                <th scope="row">Total</th>
                <StateCells row={report.total} who="All states" />
              </tr>
            </tfoot>
          </ReportTable>
        </section>
      )}
      <Notes
        notes={[
          report.rates.length > 0 &&
            "One sale can be taxed at several rates, so sales by rate aren't added up.",
          cash && "Money not yet applied to an invoice has no tax known.",
        ]}
      />
    </>
  )
}

function csvRows(report: TaxReport, currency: string, pack: CountryPack) {
  const money = (sum: { amount: number }) => plainAmount("money", sum.amount, currency)
  const rates = report.jurisdictions.flatMap(({ jurisdiction, tax }) => [
    ...report.rates
      .filter((rate) => rate.jurisdiction === jurisdiction)
      .map((rate) => [
        "By rate", taxLevelLabel(pack, jurisdiction), rate.name, rate.rate,
        "", money(rate.taxable), money(rate.exempt), "", money(rate.tax), currency,
      ]),
    ["By rate", taxLevelLabel(pack, jurisdiction), "Subtotal", "", "", "", "", "", money(tax), currency],
  ])
  const states = (name: string, row: TaxReport["total"]) => [
    "By state", "", name, "", ...STATE_COLUMNS.map(([key]) => money(row[key])), currency,
  ]
  return [
    ["Table", "Jurisdiction", "Name", "Rate", "Sales", "Taxable", "Exempt", "Not taxable", "Tax", "Currency"],
    ...rates,
    ["By rate", "", "Total", "", "", "", "", "", money(report.total.tax), currency],
    ...report.states.map((row) => states(row.name, row)),
    states("Total", report.total),
  ]
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(taxQuery(specFor("tax", state)))
  const organization = useRead(organizationQuery)
  const pack = organization && findCountryPack(organization.tax_country)
  return (
    <ReportFrame
      report="tax"
      state={state}
      csv={report && pack ? () => csvRows(report, state.currency, pack) : null}
    >
      {report && pack && <Tax state={state} report={report} pack={pack} />}
    </ReportFrame>
  )
}

export function TaxPage() {
  const state = useReportState()
  return state && <Page state={state} />
}
