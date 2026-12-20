import { formatMoney } from "../invoices/invoice"
import type { aging } from "./stats"

type Props = { buckets: ReturnType<typeof aging>; currency: string }

function AgingReport({ buckets, currency }: Props) {
  const outstandingTotal = buckets.reduce((sum, bucket) => sum + bucket.total, 0)
  const max = Math.max(...buckets.map((bucket) => bucket.total), 1)
  return (
    <section className="section chart-card viz aging-card" aria-label="Aging report">
      <div>
        <h3 className="section-title">Aging report</h3>
        <p className="muted">
          Outstanding {formatMoney(outstandingTotal, currency)}, by days past due
        </p>
      </div>
      {outstandingTotal === 0 ? (
        <p className="muted">Nothing outstanding. Every invoice is settled.</p>
      ) : (
        <ol className="ranked aging">
          {buckets.map((bucket) => (
            <li key={bucket.key} data-bucket={bucket.key}>
              <span className="ranked-name">
                {bucket.label}
                {bucket.count > 0 && (
                  <span className="muted"> · {bucket.count === 1 ? "1 invoice" : `${bucket.count} invoices`}</span>
                )}
              </span>
              <span className="ranked-value">
                {bucket.total > 0 ? formatMoney(bucket.total, currency) : "—"}
              </span>
              <span className="ranked-track" aria-hidden="true">
                <span className="ranked-bar" style={{ width: `${(bucket.total / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export { AgingReport }