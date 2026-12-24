import { formatMoney, minorDigits } from "@open-invoice/shared"
import { Toggle } from "@ui-sdk/react/toggle"
import { useState } from "react"
import { Link } from "react-router"
import type { HomeCurrency } from "../../db/repos/home"
import { href } from "../modules"
import { Money } from "../Money"
import { compactMoney, monthName, niceMax } from "./scale"

/** Sales by client for one month, whose net is the month's figure. */
function monthReport(month: string, currency: string) {
  const [year, number] = month.split("-").map(Number)
  const to = new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10)
  return href(`reports/clients?period=custom&from=${month}-01&to=${to}&currency=${currency}`)
}

const sold = (month: HomeCurrency["months"][number]) => month.count > 0 || month.total !== 0

type MonthlyChartProps = { months: HomeCurrency["months"]; currency: string }

export function MonthlyChart({ months, currency }: MonthlyChartProps) {
  const [asTable, setAsTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(
    Math.max(...months.map((month) => month.total)),
    10 ** minorDigits(currency),
  )
  const shown = active === null ? null : months[active]
  const count = (n: number) => `${n} ${n === 1 ? "sale" : "sales"}`

  return (
    <section className="nx-section" aria-label="Sales by month">
      <div className="nx-head">
        <h2>Sales by month</h2>
        <Toggle pressed={asTable} onPressedChange={setAsTable}>
          Show table
        </Toggle>
      </div>
      <p className="nx-muted">Net sales less credits over the last 12 months, by issue date.</p>
      {asTable ? (
        <table className="nx-mini">
          <caption className="nx-sr">Sales by month in {currency}</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="nx-num">
                Sales
              </th>
              <th scope="col" className="nx-num">
                Total
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((month) => (
              <tr key={month.month}>
                <th scope="row">{monthName(month.month, "long")}</th>
                <td className="nx-num">{month.count}</td>
                <td className="nx-num">
                  {sold(month) ? (
                    <Link
                      to={monthReport(month.month, currency)}
                      aria-label={`${monthName(month.month, "long")}, ${formatMoney(month.total, currency)}`}
                    >
                      <Money amount={month.total} currency={currency} />
                    </Link>
                  ) : (
                    <Money amount={month.total} currency={currency} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="nx-chart" onPointerLeave={() => setActive(null)}>
          <div className="nx-chart-scale" aria-hidden="true">
            <span>{compactMoney(max, currency)}</span>
            <span>{compactMoney(max / 2, currency)}</span>
            <span>{compactMoney(0, currency)}</span>
          </div>
          <ul className="nx-columns-plot">
            {months.map((month, index) => {
              const props = {
                className: "nx-column",
                "aria-label": `${monthName(month.month, "long")}: ${compactMoney(month.total, currency, false)}, ${count(month.count)}`,
                onPointerEnter: () => setActive(index),
                onFocus: () => setActive(index),
                onBlur: () => setActive(null),
              }
              const bar = (
                <span style={{ height: `${(Math.max(month.total, 0) / max) * 100}%` }} />
              )
              return (
                <li key={month.month}>
                  {sold(month) ? (
                    <Link {...props} to={monthReport(month.month, currency)}>
                      {bar}
                    </Link>
                  ) : (
                    <span {...props} role="img" tabIndex={0}>
                      {bar}
                    </span>
                  )}
                  <span className="nx-month" aria-hidden="true">
                    {monthName(month.month, "short")}
                  </span>
                </li>
              )
            })}
          </ul>
          {shown && (
            <p
              className="nx-tip"
              aria-hidden="true"
              data-end={active! > 5 ? "" : undefined}
              style={
                active! > 5
                  ? { insetInlineEnd: `${((11 - active!) / 12) * 80}%` }
                  : { insetInlineStart: `calc(4rem + ${(active! / 12) * 80}%)` }
              }
            >
              <strong>
                <Money amount={shown.total} currency={currency} />
              </strong>{" "}
              {monthName(shown.month, "long")} · {count(shown.count)}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
