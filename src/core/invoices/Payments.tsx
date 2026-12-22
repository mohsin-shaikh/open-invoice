import { minorDigits, minorToDecimal, toMinor } from "@open-invoice/shared"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import type { DocumentDetails } from "../../db/repos/documents"
import {
  documentPaymentsQuery,
  recordPayment,
  reversePayment,
  type DocumentPayment,
} from "../../db/repos/payments"
import { settingQuery } from "../../db/repos/settings"
import {
  DateField,
  decimalProblem,
  DecimalInput,
  SelectField,
  TextAreaField,
  TextField,
} from "../fields"
import { Money } from "../Money"
import { formatDate, today, useRead } from "../read"
import { StatusBadge } from "../StatusBadge"
import { findField } from "./findField"

const methodsQuery = settingQuery("payment_methods")

export const AMOUNT_ID = "nx-payment-amount"

const fields = { amount: AMOUNT_ID, paid_on: "nx-payment-date" }

function amountProblem(text: string, currency: string) {
  if (!text.trim()) return "Enter an amount."
  const problem = decimalProblem(text)
  if (problem) return problem
  const digits = minorDigits(currency)
  if ((text.split(".")[1]?.replace(/0+$/, "").length ?? 0) > digits) {
    return digits ? `Use at most ${digits} decimals.` : "Use a whole amount."
  }
}

function RecordForm({ document }: { document: DocumentDetails }) {
  const store = useStore()
  const methods = useRead(methodsQuery)
  const { balance, currency, id } = document
  const full = minorToDecimal(balance, currency)
  // Until it's typed in, the amount is whatever is still owed.
  const [amount, setAmount] = useState<string | null>(null)
  const [paidOn, setPaidOn] = useState(today)
  const [partly, setPartly] = useState(false)
  const [method, setMethod] = useState<string>()
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [errors, setErrors] = useState<{ amount?: string; paid_on?: string }>({})
  const chosen = method ?? methods?.[0] ?? ""

  const submit = async () => {
    const text = amount ?? full
    const found: typeof errors = {
      amount: amountProblem(text, currency),
      paid_on: partly || !paidOn ? "Enter the date it was paid." : undefined,
    }
    if (!found.amount) {
      const minor = toMinor(text, currency)
      if (minor <= 0) found.amount = "Enter more than zero."
      else if (minor > balance) found.amount = "That is more than the balance."
    }
    setErrors(found)
    const first = (["amount", "paid_on"] as const).find((key) => found[key])
    if (first) return void findField(fields[first])?.focus()
    try {
      await store.write((db, actor) =>
        recordPayment(
          db,
          {
            document_id: id,
            amount: toMinor(text, currency),
            paid_on: paidOn,
            method: chosen || null,
            reference,
            notes: notes.trim(),
          },
          actor,
        ),
      )
      setAmount(null)
      setReference("")
      setNotes("")
      toast("Payment recorded")
    } catch (error) {
      console.error(error)
      const problem = error instanceof ValidationError ? error.problems[0] : null
      toast("Couldn't record the payment", {
        description: problem ? `The ${problem.field.replace("_", " ")} ${problem.message}.` : undefined,
      })
    }
  }

  return (
    <form
      className="nx-payment-form"
      aria-label="Record a payment"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <h3>Record a payment</h3>
      <DecimalInput
        label="Amount"
        id={AMOUNT_ID}
        error={errors.amount}
        value={amount ?? full}
        onValueChange={(next) => {
          setAmount(next)
          setErrors((errors) => ({ ...errors, amount: undefined }))
        }}
      />
      <DateField
        label="Date paid"
        id={fields.paid_on}
        error={errors.paid_on}
        value={paidOn}
        onValueChange={setPaidOn}
        onIncompleteChange={setPartly}
      />
      <SelectField
        label="Method"
        value={chosen}
        onValueChange={setMethod}
        options={[
          ...(methods ?? []).map((name) => ({ value: name, label: name })),
          { value: "", label: "Not given" },
        ]}
      />
      <TextField
        label="Reference"
        autoComplete="off"
        value={reference}
        onValueChange={setReference}
      />
      <TextAreaField label="Payment notes" rows={1} value={notes} onValueChange={setNotes} />
      <Button type="submit">Record payment</Button>
    </form>
  )
}

export function Payments({ document }: { document: DocumentDetails }) {
  const store = useStore()
  const payments = useRead(documentPaymentsQuery(document.id))
  const [asking, setAsking] = useState<DocumentPayment | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const reversed = useRef(false)
  const { currency } = document

  const reverse = (payment: DocumentPayment) =>
    store
      .write((db, actor) => reversePayment(db, payment.id, actor))
      .then(
        () => toast("Payment reversed"),
        (error: unknown) => {
          console.error(error)
          toast("Couldn't reverse the payment")
        },
      )

  return (
    <section className="nx-payments" aria-labelledby="nx-payments-title">
      <h2 id="nx-payments-title" ref={heading} tabIndex={-1}>
        Payments
      </h2>
      {!payments?.length ? (
        <p className="nx-muted">None recorded.</p>
      ) : (
        <ul>
          {payments.map((payment) => {
            const reversal = payment.kind === "reversal"
            const details = [payment.method, payment.reference].filter(Boolean).join(" · ")
            return (
              <li key={payment.id}>
                <div className="nx-payment-head">
                  <span>{formatDate(payment.paid_on)}</span>
                  <Money
                    amount={reversal ? -payment.amount : payment.amount}
                    currency={payment.currency}
                  />
                </div>
                {details && <div className="nx-muted">{details}</div>}
                {payment.notes && <div className="nx-muted nx-wrap">{payment.notes}</div>}
                {reversal && <StatusBadge label="Reversal" />}
                {payment.reversed && <StatusBadge label="Reversed" />}
                {!reversal && !payment.reversed && (
                  <Button
                    aria-label={`Reverse payment of ${minorToDecimal(payment.amount, payment.currency)} ${payment.currency} on ${formatDate(payment.paid_on)}`}
                    onClick={() => setAsking(payment)}
                  >
                    Reverse
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {document.status === "issued" && document.balance > 0 && <RecordForm document={document} />}
      <AlertDialog
        open={Boolean(asking)}
        onOpenChange={(open, details) => {
          if (open) return
          reversed.current = details.returnValue === "reverse"
          if (reversed.current && asking) void reverse(asking)
          setAsking(null)
        }}
      >
        <AlertDialogBackdrop />
        <AlertDialogContent
          // Reversing removes the button that asked.
          finalFocus={() => (reversed.current ? heading.current : null)}
        >
          <AlertDialogTitle>Reverse this payment?</AlertDialogTitle>
          <AlertDialogDescription>
            The payment stays in the history with a reversal beside it, and the amount is owed
            again.
          </AlertDialogDescription>
          <div className="nx-dialog-actions">
            <AlertDialogClose>Keep it</AlertDialogClose>
            <AlertDialogClose
              value="reverse"
              data-agent-confirm={`Reverses a payment on ${document.number} in ${currency}`}
            >
              Reverse payment
            </AlertDialogClose>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  )
}
