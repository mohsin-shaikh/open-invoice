import { minorDigits } from "@open-invoice/shared"
import { Toggle } from "@ui-sdk/react/toggle"
import { useState } from "react"
import type { HomeCurrency } from "../../db/repos/home"
import { Money } from "../Money"
import { compactMoney, monthName, niceMax } from "./scale"

type MonthlyChartProps = { months: HomeCurrency["months"]; currency: string }

export function MonthlyChart({ months, currency }: MonthlyChartProps) {
  const [asTable, setAsTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(
    Math.max(...months.map((month) => month.total)),
    10 ** minorDigits(currency),
  )
  const shown = active === null ? null : months[active]
  const count = (n: number) => `${n} ${n === 1 ? "invoice" : "invoices"}`

  return (
    <section className="nx-section" aria-label="Invoiced by month">
      <div className="nx-head">
        <h2>Invoiced by month</h2>
        <Toggle pressed={asTable} onPressedChange={setAsTable}>
          Show table
        </Toggle>
      </div>
      <p className="nx-muted">The last 12 months, by issue date.</p>
      {asTable ? (
        <table className="nx-mini">
          <caption className="nx-sr">Invoiced by month in {currency}</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="nx-num">
                Invoices
              </th>
              <th scope="col" className="nx-num">
                Invoiced
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((month) => (
              <tr key={month.month}>
                <th scope="row">{monthName(month.month, "long")}</th>
                <td className="nx-num">{month.count}</td>
                <td className="nx-num">
                  <Money amount={month.total} currency={currency} />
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
            {months.map((month, index) => (
              <li key={month.month}>
                <span
                  className="nx-column"
                  role="img"
                  tabIndex={0}
                  aria-label={`${monthName(month.month, "long")}: ${compactMoney(month.total, currency, false)}, ${count(month.count)}`}
                  onPointerEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive(null)}
                >
                  <span style={{ height: `${(month.total / max) * 100}%` }} />
                </span>
                <span className="nx-month" aria-hidden="true">
                  {monthName(month.month, "short")}
                </span>
              </li>
            ))}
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
