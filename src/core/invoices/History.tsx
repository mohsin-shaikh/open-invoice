import { formatMoney } from "@open-invoice/shared"
import { documentEventsQuery, type DocumentEvent } from "../../db/repos/documents"
import { useRead } from "../read"

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" })

// `id` is the document whose history this is: a credit note sees its own credit from the other end.
function words({ type, data }: DocumentEvent, id: string) {
  const sum =
    typeof data?.amount === "number" && data.currency
      ? formatMoney(data.amount, String(data.currency))
      : null
  const own = data?.credit_note_id === id
  const from = data?.credit_note_id ? "a credit note" : "a payment"
  if (type === "issued") return `Issued as ${data?.number}`
  if (type === "voided") return "Voided"
  if (type === "payment_recorded") return `Payment of ${sum} recorded`
  if (type === "payment_reversed") return `Payment of ${sum} reversed`
  if (type === "credit_applied") {
    return own ? `${sum} applied to invoices` : `${sum} applied from ${from}`
  }
  if (type === "credit_unapplied") {
    return own ? `${sum} taken back off invoices` : `${sum} from ${from} taken off`
  }
  if (type === "refund_recorded") return `Refund of ${sum} recorded`
  if (type === "refund_reversed") return `Refund of ${sum} reversed`
  // Only that it was opened is known, not that anything was sent.
  if (type === "reminder_opened") return `Reminder opened, with ${sum} owed`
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
              {words(event, id)}
              <div className="nx-muted">{when.format(new Date(event.created_at))}</div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
