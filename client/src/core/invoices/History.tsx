import { formatDateTime, formatMoney } from "@open-invoice/shared"
import type { ReactNode } from "react"
import { Link } from "react-router"
import {
  documentEventsQuery,
  documentsQuery,
  type DocumentEvent,
  type DocumentListItem,
} from "../../db/repos/documents"
import { modulesQuery, type ModuleId } from "../../db/repos/settings"
import { href } from "../modules"
import { formatDate, useRead } from "../read"

type Context = {
  modules: readonly ModuleId[]
  /** The invoices made from this document. */
  made: readonly DocumentListItem[]
}

/** A record of a module's, linked only while that module is on. */
function named(context: Context, module: ModuleId, path: string, name: string) {
  return context.modules.includes(module) ? <Link to={href(path)}>{name}</Link> : name
}

// Events that tie this document to another.
function links({ type, data }: DocumentEvent, context: Context): ReactNode {
  if (type === "invoiced") {
    const invoice = context.made.find((made) => made.id === data?.invoice_id)
    if (!invoice) return "An invoice was drafted, then deleted"
    return (
      <>
        Invoice made:{" "}
        <Link to={href(`invoices/${invoice.id}`)}>{invoice.number ?? "draft"}</Link>
      </>
    )
  }
  if (type === "created_from_quote") {
    const quote = String(data?.number)
    return <>Made from {named(context, "quotes", `quotes/${data?.quote_id}`, quote)}</>
  }
  if (type === "created_by_schedule") {
    const name = String(data?.name ?? "")
    return (
      <>
        Made from {name && "recurring invoice "}
        {named(context, "recurring", `recurring/${data?.schedule_id}`, name || "a recurring invoice")} for{" "}
        {formatDate(String(data?.date))}
      </>
    )
  }
}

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
  // Only that it has a link: an email is its own line.
  if (type === "sent") return `Put online for ${data?.email}`
  if (type === "emailed") return `Emailed to ${data?.email}${data?.pdf ? "" : ", without a PDF"}`
  if (type === "bounced") {
    if (data?.bounce === "hard") return "Email bounced: the address can't get it"
    return "Email bounced: it couldn't be delivered"
  }
  if (type === "complained") return "Email marked as spam"
  if (type === "viewed") return "Viewed online"
  if (type === "link_replaced") return "New link made"
  if (type === "link_closed") return "Link closed"
  return type.replaceAll("_", " ").replace(/^./, (letter) => letter.toUpperCase())
}

export function History({ id }: { id: string }) {
  const events = useRead(documentEventsQuery(id))
  const made = useRead(documentsQuery({ type: "invoice", sourceId: id }))
  const modules = useRead(modulesQuery)
  if (!made || !modules) return null
  return (
    <section aria-labelledby="nx-history-title">
      <h2 id="nx-history-title">History</h2>
      {!events?.length ? (
        <p className="nx-muted">Nothing yet. A draft's changes aren't listed.</p>
      ) : (
        <ol className="nx-history">
          {events.map((event) => (
            <li key={event.id}>
              {links(event, { modules, made }) ?? words(event, id)}
              <div className="nx-muted">{formatDateTime(new Date(event.created_at))}</div>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}
