import { Toggle } from "@ui-sdk/react/toggle"
import { useState } from "react"
import { formatCompactMoney, formatMoney } from "../invoices/invoice"
import { niceMax, type Month } from "./stats"

type Props = { months: Month[]; currency: string }

function MonthlyChart({ months, currency }: Props) {
  const [asTable, setAsTable] = useState(false)
  const [active, setActive] = useState<number | null>(null)
  const max = niceMax(Math.max(...months.map((month) => month.total)))
  const ticks = [max, max / 2, 0]
  const peak = months.reduce(
    (best, month, index) => (month.total > months[best].total ? index : best),
    0,
  )
  const shown = active === null ? null : months[active]

  return (
    <figure className="section chart-card viz">
      <div className="chart-head">
        <figcaption>
          <h3 className="section-title">Invoiced per month</h3>
          <p className="muted">Last 12 months by issue date, in {currency}</p>
        </figcaption>
        <Toggle pressed={asTable} onPressedChange={setAsTable}>
          Show table
        </Toggle>
      </div>
      {asTable ? (
        <table className="data-table">
          <caption className="sr-only">Invoiced per month in {currency}</caption>
          <thead>
            <tr>
              <th scope="col">Month</th>
              <th scope="col" className="num">
                Invoices
              </th>
              <th scope="col" className="num">
                Invoiced
              </th>
            </tr>
          </thead>
          <tbody>
            {months.map((month) => (
              <tr key={month.key}>
                <td>{month.label}</td>
                <td className="num">{month.count}</td>
                <td className="num">{formatMoney(month.total, currency)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div className="column-chart" onPointerLeave={() => setActive(null)}>
          <div className="y-axis" aria-hidden="true">
            {ticks.map((tick) => (
              <span key={tick}>{formatCompactMoney(tick, currency)}</span>
            ))}
          </div>
          <div className="plot">
            {ticks.map((tick) => (
              <span
                key={tick}
                className={tick === 0 ? "baseline" : "gridline"}
                style={{ bottom: `${(tick / max) * 100}%` }}
                aria-hidden="true"
              />
            ))}
            {months.map((month, index) => {
              const value = formatMoney(month.total, currency)
              const height = (month.total / max) * 100
              return (
                <div
                  key={month.key}
                  className="column"
                  role="img"
                  tabIndex={0}
                  aria-label={`${month.label}: ${value}, ${month.count} ${month.count === 1 ? "invoice" : "invoices"}`}
                  data-active={active === index ? "" : undefined}
                  onPointerEnter={() => setActive(index)}
                  onFocus={() => setActive(index)}
                  onBlur={() => setActive(null)}
                >
                  {month.total > 0 && (
                    <span className="bar" style={{ height: `${height}%` }}>
                      {index === peak && (
                        <span className="bar-label" aria-hidden="true">
                          {formatCompactMoney(month.total, currency)}
                        </span>
                      )}
                    </span>
                  )}
                </div>
              )
            })}
            {shown && (
              <div
                className="tooltip"
                aria-hidden="true"
                style={{ left: `${((active! + 0.5) / months.length) * 100}%` }}
              >
                <strong>{formatMoney(shown.total, currency)}</strong>
                <span>
                  {shown.label} · {shown.count} {shown.count === 1 ? "invoice" : "invoices"}
                </span>
              </div>
            )}
          </div>
          <div className="x-axis" aria-hidden="true">
            {months.map((month) => (
              <span key={month.key}>{month.label.split(" ")[0]}</span>
            ))}
          </div>
        </div>
      )}
    </figure>
  )
}

export { MonthlyChart }
