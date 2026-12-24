import { minorToDecimal, toMinor } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { Link } from "react-router"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import type { DocumentDetails } from "../../db/repos/documents"
import {
  clientCreditQuery,
  documentCreditsQuery,
  documentPaymentsQuery,
  recordPayment,
  type ClientCredit,
  type DocumentCredit,
  type DocumentPayment,
} from "../../db/repos/payments"
import { settingQuery } from "../../db/repos/settings"
import { DateField, DecimalInput, SelectField, TextAreaField, TextField } from "../fields"
import { Money } from "../Money"
import { href } from "../modules"
import { amountProblem, money, readAmount } from "../payments/amounts"
import {
  ApplyCreditDialog,
  ReverseDialog,
  UnapplyDialog,
  type ReverseDialogProps,
  type SourceDialogProps,
  type UnapplyDialogProps,
} from "../payments/dialogs"
import { formatDate, today, useRead } from "../read"
import { StatusBadge } from "../StatusBadge"
import { findField } from "./findField"

const methodsQuery = settingQuery("payment_methods")

export const AMOUNT_ID = "nx-payment-amount"

const fields = { amount: AMOUNT_ID, keep: "nx-payment-keep", paid_on: "nx-payment-date" }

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
  const [errors, setErrors] = useState<{ amount?: string; keep?: string; paid_on?: string }>({})
  const [keep, setKeep] = useState(false)
  const chosen = method ?? methods?.[0] ?? ""
  const extra = Math.max(0, readAmount(amount ?? full, currency) - balance)

  const submit = async () => {
    const text = amount ?? full
    const found: typeof errors = {
      amount: amountProblem(text, currency),
      paid_on: partly || !paidOn ? "Enter the date it was paid." : undefined,
    }
    if (extra && !keep) found.keep = "Tick this to keep the extra as credit."
    setErrors(found)
    const first = (["amount", "keep", "paid_on"] as const).find((key) => found[key])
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
            keep_extra: keep,
          },
          actor,
        ),
      )
      setAmount(null)
      setReference("")
      setNotes("")
      setKeep(false)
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
      {extra > 0 && (
        <>
          <p role="status">
            That's more than the balance. {money(extra, currency)} will be kept as the client's
            credit.
          </p>
          <Field className="nx-check" invalid={errors.keep ? true : undefined}>
            <Checkbox
              id={fields.keep}
              checked={keep}
              onCheckedChange={(checked) => {
                setKeep(checked === true)
                setErrors((errors) => ({ ...errors, keep: undefined }))
              }}
            >
              <CheckboxIndicator />
            </Checkbox>
            <FieldLabel>Keep the extra as credit</FieldLabel>
            {errors.keep && <FieldError match>{errors.keep}</FieldError>}
          </Field>
        </>
      )}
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
      <Button
        type="submit"
        data-agent-confirm={`Records a payment of ${amount ?? full} ${currency} on ${document.number}${
          extra > 0 ? `, keeping ${money(extra, currency)} as credit` : ""
        }`}
      >
        Record payment
      </Button>
    </form>
  )
}

type Entry = { date: string } & ({ payment: DocumentPayment } | { credit: DocumentCredit })

export function Payments({ document }: { document: DocumentDetails }) {
  const payments = useRead(documentPaymentsQuery(document.id))
  const credits = useRead(documentCreditsQuery(document.id))
  const available = useRead(clientCreditQuery(document.party_id ?? ""))
  const [reversing, setReversing] = useState<ReverseDialogProps["payment"]>(null)
  const [taking, setTaking] = useState<UnapplyDialogProps["target"]>(null)
  const [applying, setApplying] = useState<SourceDialogProps["source"]>(null)
  const { currency, id } = document
  const choose = useRef<HTMLButtonElement>(null)
  const owed = document.status === "issued" && document.balance > 0

  const entries: Entry[] = [
    ...(payments ?? []).map((payment) => ({ date: payment.paid_on, payment })),
    ...(credits ?? []).map((credit) => ({ date: credit.issue_date, credit })),
  ].sort((a, b) => a.date.localeCompare(b.date))

  const sources = owed ? (available ?? []).filter((found) => found.currency === currency) : []
  const sourceLabel = ({ number, date }: ClientCredit) =>
    number ? `credit note ${number}` : `the payment of ${formatDate(date)}`
  const apply = ({ source, remaining }: ClientCredit, label: string) =>
    setApplying({ source, party_id: document.party_id!, currency, remaining, label })

  const row = (entry: Entry) => {
    if ("credit" in entry) {
      const { document_id, number, amount } = entry.credit
      return (
        <li key={document_id}>
          <div className="nx-payment-head">
            <Link to={href(`credit-notes/${document_id}`)}>Credit note {number}</Link>
            <Money amount={amount} currency={currency} />
          </div>
          <Button
            aria-label={`Take off ${money(amount, currency)} of credit note ${number}`}
            onClick={() =>
              setTaking({
                source: { kind: "credit_note", id: document_id },
                document_id: id,
                amount,
                currency,
                label: `credit note ${number}`,
              })
            }
          >
            Take off
          </Button>
        </li>
      )
    }
    const { payment } = entry
    const reversal = payment.kind === "reversal"
    const details = [payment.method, payment.reference].filter(Boolean).join(" · ")
    const date = formatDate(payment.paid_on)
    return (
      <li key={payment.id}>
        <div className="nx-payment-head">
          <Link to={href(`payments/${reversal ? payment.reverses_payment_id : payment.id}`)}>
            {date}
          </Link>
          <Money amount={payment.applied} currency={payment.currency} />
        </div>
        {details && <div className="nx-muted">{details}</div>}
        {!reversal && payment.amount !== payment.applied && !payment.reversed && (
          <div className="nx-muted">Part of a {money(payment.amount, currency)} payment</div>
        )}
        {payment.notes && <div className="nx-muted nx-wrap">{payment.notes}</div>}
        {reversal && <StatusBadge label="Reversal" />}
        {payment.reversed && <StatusBadge label="Reversed" />}
        {!reversal && !payment.reversed && (
          <div className="nx-row-buttons">
            <Button
              aria-label={`Take off ${money(payment.applied, currency)} of the payment of ${date}`}
              onClick={() =>
                setTaking({
                  source: { kind: "payment", id: payment.id },
                  document_id: id,
                  amount: payment.applied,
                  currency,
                  label: `the payment of ${date}`,
                })
              }
            >
              Take off
            </Button>
            <Button
              aria-label={`Reverse payment of ${minorToDecimal(payment.amount, payment.currency)} ${payment.currency} on ${date}`}
              onClick={() =>
                setReversing({
                  id: payment.id,
                  kind: "payment",
                  amount: payment.amount,
                  currency: payment.currency,
                  paid_on: payment.paid_on,
                })
              }
            >
              Reverse
            </Button>
          </div>
        )}
      </li>
    )
  }

  return (
    <section className="nx-payments" aria-labelledby="nx-payments-title">
      <h2 id="nx-payments-title" tabIndex={-1}>
        Payments
      </h2>
      {!entries.length ? <p className="nx-muted">None recorded.</p> : <ul>{entries.map(row)}</ul>}
      {sources.length === 1 && (
        <Button className="nx-add" onClick={() => apply(sources[0], sourceLabel(sources[0]))}>
          Apply credit
        </Button>
      )}
      {sources.length > 1 && (
        <Menu
          onAction={(value) => {
            const found = sources.find((other) => other.source.id === value)
            // The menu's item goes away, so the dialog gives focus back to its trigger.
            choose.current?.focus()
            if (found) apply(found, sourceLabel(found))
          }}
        >
          <MenuTrigger ref={choose} className="nx-add">Apply credit</MenuTrigger>
          <MenuContent>
            {sources.map((found) => (
              <MenuItem key={found.source.id} value={found.source.id}>
                {money(found.remaining, currency)} from {sourceLabel(found)}
              </MenuItem>
            ))}
          </MenuContent>
        </Menu>
      )}
      {owed && <RecordForm document={document} />}
      <ApplyCreditDialog source={applying} first={id} onClose={() => setApplying(null)} />
      <UnapplyDialog target={taking} onClose={() => setTaking(null)} />
      <ReverseDialog payment={reversing} onClose={() => setReversing(null)} />
    </section>
  )
}
