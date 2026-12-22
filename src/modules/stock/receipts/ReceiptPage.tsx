import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import {
  documentQuery,
  documentsQuery,
  type DocumentDetails,
} from "../../../db/repos/documents"
import { documentPaymentsQuery } from "../../../db/repos/payments"
import { documentState, returnState } from "../../../core/documentStates"
import { useInvoiceActions } from "../../../core/invoices/actions"
import { History } from "../../../core/invoices/History"
import { usePaper } from "../../../core/invoices/paperHooks"
import { StockMoved } from "../../../core/invoices/StockMoved"
import { Money } from "../../../core/Money"
import { href } from "../../../core/modules"
import { PaperSheet } from "../../../core/paper"
import { formatDate, useRead } from "../../../core/read"
import { RecordNotFound } from "../../../core/RecordNotFound"
import { RecordPage } from "../../../core/RecordPage"
import { StatusBadge } from "../../../core/StatusBadge"
import { VoidReceiptDialog } from "./VoidReceiptDialog"

function PaidWith({ id }: { id: string }) {
  const payments = useRead(documentPaymentsQuery(id))
  const paid = payments?.filter((payment) => payment.kind === "payment")
  if (!paid?.length) return null
  return (
    <section aria-labelledby="nx-paid-title">
      <h2 id="nx-paid-title">Payment</h2>
      <ul className="nx-money-list">
        {paid.map((payment) => (
          <li key={payment.id}>
            <span>
              <Link to={href(`payments/${payment.id}`)}>{formatDate(payment.paid_on)}</Link>{" "}
              <span className="nx-muted">
                {[payment.method, payment.reference].filter(Boolean).join(" · ")}
              </span>{" "}
              {payment.reversed && <StatusBadge label="Reversed" />}
            </span>
            <Money amount={payment.amount} currency={payment.currency} />
          </li>
        ))}
      </ul>
    </section>
  )
}

function Receipt({ document }: { document: DocumentDetails }) {
  const navigate = useNavigate()
  const locked = Boolean(useLocation().state?.locked)
  const actions = useInvoiceActions()
  const { ready: _, ...paper } = usePaper(document)
  const notes = useRead(documentsQuery({ type: "credit_note", sourceId: document.id }))
  const [voiding, setVoiding] = useState(false)
  const { id, status, number, state, total, currency, party_id, party_name } = document
  const draft = status === "draft"
  const returnable = status === "issued" && state !== "refunded" && total > 0

  const remove = async () => {
    if (await actions.remove(id)) void navigate(href("sales-receipts"))
  }

  return (
    <RecordPage
      title={number ? `Sales receipt ${number}` : "Draft sales receipt"}
      status={<StatusBadge {...documentState(state)} />}
      actions={
        <>
          {draft && (
            <>
              <Button
                data-variant="solid"
                render={<Link to={href(`sales-receipts/${id}/edit?issue`)} />}
              >
                Take payment…
              </Button>
              <Button render={<Link to={href(`sales-receipts/${id}/edit`)} />}>Edit</Button>
            </>
          )}
          <Button render={<Link to={href(`sales-receipts/${id}/print`)} />}>Print / Save PDF</Button>
          {returnable && (
            <Button render={<Link to={href(`credit-notes/new?receipt=${id}`)} />}>Return…</Button>
          )}
          <Button onClick={() => void actions.copy(id, "sales_receipt")}>Copy</Button>
          {draft && (
            <Button data-agent-confirm="Deletes this draft" onClick={() => void remove()}>
              Delete
            </Button>
          )}
          {status === "issued" && <Button onClick={() => setVoiding(true)}>Void…</Button>}
        </>
      }
      asideLabel="Total, payment, returns and history"
      aside={
        <>
          <section className="nx-balance" aria-label="Total">
            <h2>Total</h2>
            <p>
              <Money amount={total} currency={currency} />
            </p>
            <div className="nx-muted">
              {party_id ? <Link to={href(`clients/${party_id}`)}>{party_name}</Link> : "No customer"}
            </div>
          </section>
          {!draft && <PaidWith id={id} />}
          {Boolean(notes?.length) && (
            <section className="nx-credit-notes" aria-labelledby="nx-returns-title">
              <h2 id="nx-returns-title">Returns</h2>
              <ul>
                {notes!.map((note) => (
                  <li key={note.id}>
                    <Link to={href(`credit-notes/${note.id}`)}>
                      {note.number ?? "Draft credit note"}
                    </Link>
                    <StatusBadge {...returnState(note.state)} />
                    <Money amount={note.total} currency={note.currency} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <StockMoved documentId={id} />
          <History id={id} />
        </>
      }
    >
      {locked && !draft && (
        <p className="nx-notice" role="status">
          Only drafts can be edited. Copy this receipt to make changes.
        </p>
      )}
      <PaperSheet {...paper} />
      <VoidReceiptDialog id={voiding ? id : null} onClose={() => setVoiding(false)} />
    </RecordPage>
  )
}

export function ReceiptPage() {
  const { id = "" } = useParams()
  const document = useRead(documentQuery(id))
  if (document === undefined) return null
  if (document?.type !== "sales_receipt") {
    return (
      <RecordNotFound title="Sales receipt not found" list="Sales receipts" path="sales-receipts" />
    )
  }
  return <Receipt key={id} document={document} />
}
