import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import { documentQuery, type DocumentDetails } from "../../db/repos/documents"
import {
  documentCreditsQuery,
  documentPaymentsQuery,
  type DocumentPayment,
} from "../../db/repos/payments"
import { documentState } from "../documentStates"
import { useInvoiceActions } from "../invoices/actions"
import { History } from "../invoices/History"
import { usePaper } from "../invoices/paperHooks"
import { Money } from "../Money"
import { href } from "../modules"
import { PaperSheet } from "../paper"
import {
  ApplyCreditDialog,
  RefundDialog,
  ReverseDialog,
  UnapplyDialog,
} from "../payments/dialogs"
import { formatDate, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { RecordPage } from "../RecordPage"
import { StatusBadge } from "../StatusBadge"
import { VoidCreditDialog } from "./VoidCreditDialog"

type Credit = { document_id: string; number: string; amount: number }

/** The invoices the credit settled and the refunds paid out of it: the total less what's left. */
function WhereItWent({ document }: { document: DocumentDetails }) {
  const { id, currency, number, status } = document
  const applied = useRead(documentCreditsQuery(id))
  const refunds = useRead(documentPaymentsQuery(id))
  const [takingOff, setTakingOff] = useState<Credit | null>(null)
  const [reversing, setReversing] = useState<DocumentPayment | null>(null)

  return (
    <section className="nx-payments" aria-labelledby="nx-credit-title">
      <h2 id="nx-credit-title" tabIndex={-1}>
        Where it went
      </h2>
      {applied && refunds && !applied.length && !refunds.length ? (
        <p className="nx-muted">
          {status === "void" ? "Nowhere." : "Nowhere yet. It's the client's credit."}
        </p>
      ) : (
        <ul>
          {applied?.map((credit) => (
            <li key={credit.document_id}>
              <div className="nx-payment-head">
                <span>
                  Applied to{" "}
                  <Link to={href(`invoices/${credit.document_id}`)}>{credit.number}</Link>
                </span>
                <Money amount={credit.amount} currency={credit.currency} />
              </div>
              <Button
                aria-label={`Take off ${credit.number}`}
                onClick={() => setTakingOff(credit)}
              >
                Take off
              </Button>
            </li>
          ))}
          {refunds?.map((payment) => {
            const reversal = payment.kind === "reversal"
            const details = [payment.method, payment.reference].filter(Boolean).join(" · ")
            // A reversal has no page of its own: its refund's page shows it.
            const page = (reversal && payment.reverses_payment_id) || payment.id
            return (
              <li key={payment.id}>
                <div className="nx-payment-head">
                  <span>
                    <Link to={href(`payments/${page}`)}>{reversal ? "Reversal" : "Refund"}</Link>{" "}
                    on {formatDate(payment.paid_on)}
                  </span>
                  {/* `applied` is negative for money going out. */}
                  <Money amount={0 - payment.applied} currency={payment.currency} />
                </div>
                {details && <div className="nx-muted">{details}</div>}
                {payment.reversed && <StatusBadge label="Reversed" />}
                {!reversal && !payment.reversed && (
                  <Button
                    aria-label={`Reverse refund of ${formatDate(payment.paid_on)}`}
                    onClick={() => setReversing(payment)}
                  >
                    Reverse
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <UnapplyDialog
        target={
          takingOff && {
            source: { kind: "credit_note", id },
            document_id: takingOff.document_id,
            amount: takingOff.amount,
            currency,
            label: `credit note ${number}`,
          }
        }
        onClose={() => setTakingOff(null)}
      />
      <ReverseDialog
        payment={reversing && { ...reversing, kind: "refund" }}
        onClose={() => setReversing(null)}
      />
    </section>
  )
}

function CreditNote({ document }: { document: DocumentDetails }) {
  const navigate = useNavigate()
  const locked = Boolean(useLocation().state?.locked)
  const actions = useInvoiceActions()
  const { ready: _, ...paper } = usePaper(document)
  const invoice = useRead(documentQuery(document.source_document_id ?? ""))
  const [asking, setAsking] = useState<"apply" | "refund" | "void" | null>(null)
  const { id, status, number, state, balance, total, currency, party_id } = document
  const draft = status === "draft"
  const left = status === "issued" && balance > 0
  const source = {
    source: { kind: "credit_note" as const, id },
    party_id: party_id!,
    currency,
    remaining: balance,
    label: `credit note ${number}`,
  }
  const close = () => setAsking(null)

  const remove = async () => {
    if (await actions.remove(id)) void navigate(href("credit-notes"))
  }

  return (
    <RecordPage
      title={number ? `Credit note ${number}` : "Draft credit note"}
      status={<StatusBadge {...documentState(state)} />}
      actions={
        <>
          {draft && (
            <>
              <Button
                data-variant="solid"
                render={<Link to={href(`credit-notes/${id}/edit?issue`)} />}
              >
                Issue…
              </Button>
              <Button render={<Link to={href(`credit-notes/${id}/edit`)} />}>Edit</Button>
            </>
          )}
          {left && (
            <>
              <Button data-variant="solid" onClick={() => setAsking("apply")}>
                Apply
              </Button>
              <Button onClick={() => setAsking("refund")}>Refund</Button>
            </>
          )}
          <Button render={<Link to={href(`credit-notes/${id}/print`)} />}>Print / Save PDF</Button>
          {draft && (
            <Button data-agent-confirm="Deletes this draft" onClick={() => void remove()}>
              Delete
            </Button>
          )}
          {status === "issued" && <Button onClick={() => setAsking("void")}>Void…</Button>}
        </>
      }
      asideLabel="Remaining credit, where it went and history"
      aside={
        <>
          <section className="nx-balance" aria-label="Remaining credit">
            <h2>{draft ? "Total" : "Credit remaining"}</h2>
            <p>
              <Money amount={draft ? total : balance} currency={currency} />
            </p>
            {invoice && (
              <div className="nx-muted">
                Credit for{" "}
                <Link to={href(`invoices/${invoice.id}`)}>{invoice.number}</Link>
              </div>
            )}
          </section>
          {!draft && <WhereItWent document={document} />}
          <History id={id} />
        </>
      }
    >
      {locked && !draft && (
        <p className="nx-notice" role="status">
          Only drafts can be edited.
        </p>
      )}
      <PaperSheet {...paper} />
      <ApplyCreditDialog source={asking === "apply" ? source : null} onClose={close} />
      <RefundDialog source={asking === "refund" ? source : null} onClose={close} />
      <VoidCreditDialog id={asking === "void" ? id : null} onClose={close} />
    </RecordPage>
  )
}

export function CreditNotePage() {
  const { id = "" } = useParams()
  const document = useRead(documentQuery(id))
  if (document === undefined) return null
  if (document?.type !== "credit_note") {
    return <RecordNotFound title="Credit note not found" list="Credit notes" path="credit-notes" />
  }
  return <CreditNote key={id} document={document} />
}
