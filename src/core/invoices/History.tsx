import { formatMoney } from "@open-invoice/shared"
import { documentEventsQuery, type DocumentEvent } from "../../db/repos/documents"
import { useRead } from "../read"

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" })

function words({ type, data }: DocumentEvent) {
  const amount = (key: string, currency: string) =>
    typeof data?.[key] === "number" ? formatMoney(data[key], currency) : null
  const paid = data?.currency ? amount("amount", String(data.currency)) : null
  if (type === "issued") return `Issued as ${data?.number}`
  if (type === "voided") return "Voided"
  if (type === "payment_recorded") return `Payment of ${paid} recorded`
  if (type === "payment_reversed") return `Payment of ${paid} reversed`
  return type.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())
}

export function History({ id }: { id: string }) {
  const events = useRead(documentEventsQuery(id))
  return (
    <section aria-labelledby="nx-history-title">
      <h2 id="nx-history-title">History</h2>
      {!events?.length ? (
        <p className="nx-muted">Nothing yet. A draft's changes aren't listed.</p>
      ) : (
        <ol className="nx-history">
          {events.map((event) => (
            <li key={event.id}>
              {words(event)}
              <div className="nx-muted">{when.format(new Date(event.created_at))}</div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
