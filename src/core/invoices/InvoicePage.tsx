import { Button } from "@ui-sdk/react/button"
import { useEffect, useState } from "react"
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router"
import { documentQuery, type DocumentDetails } from "../../db/repos/documents"
import { documentState } from "../documentStates"
import { Money } from "../Money"
import { href } from "../modules"
import { PaperSheet } from "../paper"
import { useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { RecordPage } from "../RecordPage"
import { StatusBadge } from "../StatusBadge"
import { useInvoiceActions } from "./actions"
import { History } from "./History"
import { findField } from "./findField"
import { usePaper } from "./paperHooks"
import { AMOUNT_ID, Payments } from "./Payments"
import { VoidDialog } from "./VoidDialog"

function Invoice({ document }: { document: DocumentDetails }) {
  const navigate = useNavigate()
  const locked = Boolean(useLocation().state?.locked)
  const [params, setParams] = useSearchParams()
  const actions = useInvoiceActions()
  const { ready, ...paper } = usePaper(document)
  const [voiding, setVoiding] = useState(false)
  const { id, status, number, state, balance, total, currency } = document
  const draft = status === "draft"
  const owed = status === "issued" && balance > 0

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
              <Button onClick={() => void actions.markPaid(id)}>Mark paid</Button>
            </>
          )}
          <Button render={<Link to={href(`invoices/${id}/print`)} />}>Print / Save PDF</Button>
          <Button onClick={() => void actions.copy(id)}>Copy</Button>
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
          </section>
          {!draft && <Payments document={document} />}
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
