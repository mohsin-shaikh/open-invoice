import { Button } from "@ui-sdk/react/button"
import { useEffect, useState } from "react"
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router"
import {
  documentQuery,
  documentsQuery,
  type DocumentDetails,
} from "../../db/repos/documents"
import { documentCreditsQuery } from "../../db/repos/payments"
import { modulesQuery } from "../../db/repos/settings"
import { documentState } from "../documentStates"
import { Money } from "../Money"
import { href } from "../modules"
import { PaperSheet } from "../paper"
import { useRead } from "../read"
import { ReminderDialog } from "../reminders"
import { cloudDocumentQuery, cloudSettingQuery } from "../../db/repos/cloud"
import { RecordNotFound } from "../RecordNotFound"
import { RecordPage } from "../RecordPage"
import { StatusBadge } from "../StatusBadge"
import { markPaidConfirm, useInvoiceActions } from "./actions"
import { BilledWork } from "./billed"
import { CloudLink } from "./CloudLink"
import { SendDialog } from "./SendDialog"
import { History } from "./History"
import { findField } from "./findField"
import { Origin } from "./Origin"
import { usePaper } from "./paperHooks"
import { AMOUNT_ID, Payments } from "./Payments"
import { StockMoved } from "./StockMoved"
import { VoidDialog } from "./VoidDialog"

function Invoice({ document }: { document: DocumentDetails }) {
  const navigate = useNavigate()
  const locked = Boolean(useLocation().state?.locked)
  const [params, setParams] = useSearchParams()
  const actions = useInvoiceActions()
  const { ready, ...paper } = usePaper(document)
  const [voiding, setVoiding] = useState(false)
  const [reminding, setReminding] = useState(false)
  const notes = useRead(documentsQuery({ type: "credit_note", sourceId: document.id }))
  const credits = useRead(documentCreditsQuery(document.id))
  const modules = useRead(modulesQuery)
  const cloud = useRead(cloudSettingQuery)
  const sent = useRead(cloudDocumentQuery(document.id))
  const { id, status, number, state, balance, total, currency } = document
  const draft = status === "draft"
  const owed = status === "issued" && balance > 0
  const credited = (notes ?? [])
    .filter((note) => note.status === "issued")
    .reduce((sum, note) => sum + note.total, 0)
  const creditable = status === "issued" && notes && total > credited
  // Those applied here are already listed with the payments.
  const elsewhere = (notes ?? []).filter(
    (note) => !credits?.some((credit) => credit.document_id === note.id),
  )

  // Sent here to record a payment.
  const pay = params.has("pay")
  useEffect(() => {
    if (!pay || !ready) return
    findField(AMOUNT_ID)?.focus()
    setParams({}, { replace: true })
  }, [pay, ready, setParams])

  const remove = async () => {
    if (await actions.remove(id)) void navigate(href("invoices"))
  }

  return (
    <RecordPage
      title={number ? `Invoice ${number}` : "Draft invoice"}
      status={<StatusBadge {...documentState(state)} />}
      actions={
        <>
          {draft && (
            <>
              <Button data-variant="solid" render={<Link to={href(`invoices/${id}/edit?issue`)} />}>
                Issue…
              </Button>
              <Button render={<Link to={href(`invoices/${id}/edit`)} />}>Edit</Button>
            </>
          )}
          {owed && (
            <>
              <Button data-variant="solid" onClick={() => findField(AMOUNT_ID)?.focus()}>
                Record payment
              </Button>
              <Button
                data-agent-confirm={markPaidConfirm(number!, balance, currency)}
                onClick={() => void actions.markPaid(id)}
              >
                Mark paid
              </Button>
              <Button onClick={() => setReminding(true)}>Remind…</Button>
            </>
          )}
          {creditable && (
            <Button render={<Link to={href(`credit-notes/new?invoice=${id}`)} />}>
              Credit note
            </Button>
          )}
          {status === "issued" && currency === "USD" && cloud?.business_id && <SendDialog document={document} />}
          <Button render={<Link to={href(`invoices/${id}/print`)} />}>Print / Save PDF</Button>
          <Button onClick={() => void actions.copy(id)}>Copy</Button>
          {status !== "void" && modules?.includes("recurring") && (
            <Button render={<Link to={href(`recurring/new?invoice=${id}`)} />}>
              Make recurring
            </Button>
          )}
          {draft && (
            <Button data-agent-confirm="Deletes this draft" onClick={() => void remove()}>
              Delete
            </Button>
          )}
          {status === "issued" && <Button onClick={() => setVoiding(true)}>Void…</Button>}
        </>
      }
      asideLabel="Balance, payments and history"
      aside={
        <>
          <section className="nx-balance" aria-label="Balance">
            <h2>{draft ? "Total" : "Balance due"}</h2>
            <p>
              <Money
                amount={draft ? total : status === "void" ? 0 : balance}
                currency={currency}
              />
            </p>
            <Origin document={document} />
          </section>
          {sent && <CloudLink document={document} sent={sent} />}
          {!draft && <Payments document={document} />}
          {elsewhere.length > 0 && (
            <section className="nx-credit-notes" aria-label="Credit notes">
              <h2>Credit notes</h2>
              <ul>
                {elsewhere.map((note) => (
                  <li key={note.id}>
                    <Link to={href(`credit-notes/${note.id}`)}>
                      {note.number ?? "Draft credit note"}
                    </Link>
                    <StatusBadge {...documentState(note.state)} />
                    <Money amount={note.total} currency={note.currency} />
                  </li>
                ))}
              </ul>
            </section>
          )}
          <BilledWork document={document} />
          <StockMoved documentId={id} />
          <History id={id} />
        </>
      }
    >
      {locked && !draft && (
        <p className="nx-notice" role="status">
          Only drafts can be edited. Copy this invoice to make changes.
        </p>
      )}
      <PaperSheet {...paper} />
      <VoidDialog id={voiding ? id : null} onClose={() => setVoiding(false)} />
      <ReminderDialog invoiceId={reminding ? id : null} onClose={() => setReminding(false)} />
    </RecordPage>
  )
}

export function InvoicePage() {
  const { id = "" } = useParams()
  const document = useRead(documentQuery(id))
  if (document === undefined) return null
  if (document?.type !== "invoice") {
    return <RecordNotFound title="Invoice not found" list="Invoices" path="invoices" />
  }
  return <Invoice key={id} document={document} />
}
