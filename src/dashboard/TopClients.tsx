import { formatMoney } from "../invoices/invoice"
import type { topClients } from "./stats"

type Props = { clients: ReturnType<typeof topClients>; currency: string }

function TopClients({ clients, currency }: Props) {
  const max = Math.max(...clients.map((client) => client.total), 1)
  return (
    <section className="section chart-card viz">
      <div>
        <h3 className="section-title">Top clients</h3>
        <p className="muted">All time, in {currency}</p>
      </div>
      {clients.length === 0 ? (
        <p className="muted">No invoices with a client yet.</p>
      ) : (
        <ol className="ranked">
          {clients.map((client) => (
            <li key={client.name}>
              <span className="ranked-name">{client.name}</span>
              <span className="ranked-value">{formatMoney(client.total, currency)}</span>
              <span className="ranked-track" aria-hidden="true">
                <span className="ranked-bar" style={{ width: `${(client.total / max) * 100}%` }} />
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

export { TopClients }
