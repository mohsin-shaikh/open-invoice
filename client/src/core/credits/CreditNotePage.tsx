import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import { documentQuery, type DocumentDetails } from "../../db/repos/documents"
import {
  documentCreditsQuery,
  documentPaymentsQuery,
  type DocumentPayment,
} from "../../db/repos/payments"
import { modulesQuery } from "../../db/repos/settings"
import { documentState, returnState } from "../documentStates"
import { useInvoiceActions } from "../invoices/actions"
import { History } from "../invoices/History"
import { kindOf } from "../invoices/kinds"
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
function WhereItWent({ document, spot }: { document: DocumentDetails; spot: boolean }) {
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
          {status === "void"
            ? "Nowhere."
            : spot
              ? "Nowhere yet. It's still to be refunded."
              : "Nowhere yet. It's the client's credit."}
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
  const credited = useRead(documentQuery(document.source_document_id ?? ""))
  const modules = useRead(modulesQuery)
  // A sales receipt's note is money back, never credit to apply.
  const spot = credited?.type === "sales_receipt"
  const [asking, setAsking] = useState<"apply" | "refund" | "void" | null>(null)
  const { id, status, number, state, balance, total, currency, party_id } = document
  const draft = status === "draft"
  const left = status === "issued" && balance > 0
  const source = {
    source: { kind: "credit_note" as const, id },
    // Only applying needs a client, and a receipt's note can't be applied.
    party_id: party_id ?? "",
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
      status={<StatusBadge {...(spot ? returnState : documentState)(state)} />}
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
          {left && credited !== undefined && (
            <>
              {!spot && (
                <Button data-variant="solid" onClick={() => setAsking("apply")}>
                  Apply
                </Button>
              )}
              <Button data-variant={spot ? "solid" : undefined} onClick={() => setAsking("refund")}>
                Refund
              </Button>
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
      asideLabel={
        spot ? "Still to refund, where it went and history" : "Remaining credit, where it went and history"
      }
      aside={
        <>
          <section className="nx-balance" aria-label={spot ? "Still to refund" : "Remaining credit"}>
            <h2>{draft ? "Total" : spot ? "Still to refund" : "Credit remaining"}</h2>
            <p>
              <Money amount={draft ? total : balance} currency={currency} />
            </p>
            {credited && (
              <div className="nx-muted">
                Credit for{" "}
                {!spot || modules?.includes("stock") ? (
                  <Link to={href(`${kindOf(credited.type).path}/${credited.id}`)}>
                    {credited.number}
                  </Link>
                ) : (
                  credited.number
                )}
              </div>
            )}
          </section>
          {!draft && <WhereItWent document={document} spot={spot} />}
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
