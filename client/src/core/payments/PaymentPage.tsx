import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, useParams } from "react-router"
import { paymentQuery, type PaymentDetails } from "../../db/repos/payments"
import { modulesQuery } from "../../db/repos/settings"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { RecordPage } from "../RecordPage"
import { StatusBadge } from "../StatusBadge"
import { money } from "./amounts"
import {
  ApplyCreditDialog,
  RefundDialog,
  ReverseDialog,
  UnapplyDialog,
  type SourceDialogProps,
  type UnapplyDialogProps,
} from "./dialogs"

function Payment({ payment }: { payment: PaymentDetails }) {
  const [applying, setApplying] = useState<SourceDialogProps["source"]>(null)
  const [refunding, setRefunding] = useState<SourceDialogProps["source"]>(null)
  const [reversing, setReversing] = useState(false)
  const [taking, setTaking] = useState<UnapplyDialogProps["target"]>(null)
  const { id, kind, amount, currency, remaining, reversed, source, reversal, receipt_id } = payment
  const modules = useRead(modulesQuery)
  // A sales receipt's money is taken back by voiding it, or given back by a return.
  const receipt = receipt_id !== null
  const refund = kind === "refund"
  const label = `the payment of ${formatDate(payment.paid_on)}`
  const credit = {
    source: { kind: "payment" as const, id },
    // Only a receipt's payment can be without one, and it has nothing left to use.
    party_id: payment.party_id!,
    currency,
    remaining,
    label,
  }
  const facts = [
    [
      "Client",
      payment.party_id ? (
        <Link key="client" to={href(`clients/${payment.party_id}`)}>
          {payment.party_name}
        </Link>
      ) : (
        "No customer"
      ),
    ],
    [refund ? "Date refunded" : "Date paid", formatDate(payment.paid_on)],
    ["Method", payment.method],
    ["Reference", payment.reference],
    ["Notes", payment.notes && <span className="nx-wrap">{payment.notes}</span>],
  ] as const

  return (
    <RecordPage
      title={`${refund ? "Refund" : "Payment"} of ${money(amount, currency)}`}
      status={reversed && <StatusBadge label="Reversed" />}
      actions={
        <>
          {remaining > 0 && (
            <>
              <Button data-variant="solid" onClick={() => setApplying(credit)}>
                Apply credit
              </Button>
              <Button onClick={() => setRefunding(credit)}>Refund…</Button>
            </>
          )}
          {!reversed && !receipt && <Button onClick={() => setReversing(true)}>Reverse…</Button>}
        </>
      }
    >
      <div className="nx-payment-page">
        <dl className="nx-facts">
          {facts.map(
            ([term, value]) =>
              value && (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </div>
              ),
          )}
        </dl>

        {receipt && !reversed && (
          <p>
            This payment belongs to its sales receipt. To take it back, void the receipt; to give
            money back, record a return on it.
          </p>
        )}

        {reversal && (
          <p role="status">
            Reversed on {formatDate(reversal.created_at.slice(0, 10))}. It settles nothing and
            gives no credit.
          </p>
        )}

        {refund ? (
          source && (
            <section aria-labelledby="payment-source">
              <h2 id="payment-source">Where it came from</h2>
              <p>
                {source.kind === "payment" ? (
                  <Link to={href(`payments/${source.id}`)}>
                    Payment of {formatDate(source.date)}
                  </Link>
                ) : (
                  <Link to={href(`credit-notes/${source.id}`)}>Credit note {source.number}</Link>
                )}
              </p>
            </section>
          )
        ) : (
          <section aria-labelledby="payment-went">
            <h2 id="payment-went" tabIndex={-1}>
              {reversed ? "What it had paid" : "Where it went"}
            </h2>
            <ul className="nx-money-list">
              {payment.settled.map((part) => (
                <li key={part.document_id}>
                  {!receipt ? (
                    <Link to={href(`invoices/${part.document_id}`)}>{part.number}</Link>
                  ) : modules?.includes("stock") ? (
                    <Link to={href(`sales-receipts/${part.document_id}`)}>
                      Sales receipt {part.number}
                    </Link>
                  ) : (
                    <span>Sales receipt {part.number}</span>
                  )}
                  <span className="nx-row-buttons">
                    <Money amount={part.amount} currency={currency} />
                    {!reversed && !receipt && (
                      <Button
                        aria-label={`Take ${money(part.amount, currency)} off ${part.number}`}
                        onClick={() =>
                          setTaking({
                            source: credit.source,
                            document_id: part.document_id,
                            amount: part.amount,
                            currency,
                            label,
                          })
                        }
                      >
                        Take off
                      </Button>
                    )}
                  </span>
                </li>
              ))}
              {payment.refunds.map((other) => (
                <li key={other.id}>
                  <span>
                    <Link to={href(`payments/${other.id}`)}>
                      Refund of {formatDate(other.paid_on)}
                    </Link>{" "}
                    {other.reversed && <StatusBadge label="Reversed" />}
                  </span>
                  <Money amount={other.amount} currency={currency} />
                </li>
              ))}
              {!reversed && (
                <li>
                  <strong>Credit left</strong>
                  <strong>
                    <Money amount={remaining} currency={currency} />
                  </strong>
                </li>
              )}
            </ul>
          </section>
        )}
      </div>
      <ApplyCreditDialog source={applying} onClose={() => setApplying(null)} />
      <RefundDialog source={refunding} onClose={() => setRefunding(null)} />
      <ReverseDialog
        payment={
          reversing
            ? { id, kind: refund ? "refund" : "payment", amount, currency, paid_on: payment.paid_on }
            : null
        }
        onClose={() => setReversing(false)}
      />
      <UnapplyDialog target={taking} onClose={() => setTaking(null)} />
    </RecordPage>
  )
}

export function PaymentPage() {
  const { id = "" } = useParams()
  const payment = useRead(paymentQuery(id))
  if (payment === undefined) return null
  if (!payment) {
    return <RecordNotFound title="Payment not found" list="Payments" path="payments" />
  }
  return <Payment key={id} payment={payment} />
}
