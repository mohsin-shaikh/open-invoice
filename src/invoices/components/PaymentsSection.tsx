import { Button } from "@ui-sdk/react/button"
import { DateInput } from "@ui-sdk/react/date-input"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { Input } from "@ui-sdk/react/input"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import {
  balanceDue,
  blankPayment,
  formatMoney,
  paidAmount,
  paymentMethods,
  totals,
  type Invoice,
} from "../invoice"
import { useStore } from "../../storage/store"

function PaymentsSection({ invoice }: { invoice: Invoice }) {
  const store = useStore()
  const payments = store.paymentsFor(invoice.id)
  const money = (value: number) => formatMoney(value, invoice.currency)
  const [amount, setAmount] = useState("")
  const [paidOn, setPaidOn] = useState<string | null>(null)
  const [method, setMethod] = useState("bank_transfer")
  const [note, setNote] = useState("")
  const [adding, setAdding] = useState(false)

  const due = balanceDue(invoice, payments)
  const received = paidAmount(payments)

  const add = async () => {
    const value = Number(amount)
    if (!amount.trim() || !Number.isFinite(value) || value <= 0) {
      toast("Enter a payment amount", { description: "The amount must be more than zero." })
      return
    }
    setAdding(true)
    try {
      await store.addPayment(
        invoice.id,
        blankPayment({
          amount: value,
          paidOn: paidOn ?? blankPayment().paidOn,
          method,
          note: note.trim(),
        }),
      )
      setAmount("")
      setPaidOn(null)
      setNote("")
      setMethod("bank_transfer")
      toast("Payment recorded", { description: `${money(value)} added to ${invoice.number}.` })
    } finally {
      setAdding(false)
    }
  }

  return (
    <section className="section payments print-hide" aria-label="Payments">
      <h3>Payments</h3>
      {payments.length === 0 ? (
        <p className="muted">No payments recorded yet.</p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">Method</th>
              <th scope="col">Note</th>
              <th scope="col" className="num">
                Amount
              </th>
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {payments.map((payment) => (
              <tr key={payment.id}>
                <td>{payment.paidOn}</td>
                <td>{methodLabel(payment.method)}</td>
                <td>{payment.note}</td>
                <td className="num">{money(payment.amount)}</td>
                <td>
                  <Button
                    aria-label={`Remove ${money(payment.amount)} payment of ${payment.paidOn}`}
                    onClick={async () => {
                      if (await store.removePayment(invoice.id, payment.id)) {
                        toast("Payment removed", {
                          description: `${money(payment.amount)} taken off ${invoice.number}.`,
                        })
                      }
                    }}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <dl className="paper-totals">
        <dt>Invoice total</dt>
        <dd>{money(totals(invoice).total)}</dd>
        <dt>Received</dt>
        <dd>{money(received)}</dd>
        <dt className="grand">Balance due</dt>
        <dd className="grand" data-testid="balance-due">
          {money(due)}
        </dd>
      </dl>

      {invoice.status !== "draft" && (
        <form
          className="grid-2 payment-form"
          onSubmit={(event) => {
            event.preventDefault()
            add()
          }}
        >
          <Field>
            <FieldLabel>Payment amount</FieldLabel>
            <Input
              type="number"
              min="0"
              step="0.01"
              value={amount}
              placeholder="0.00"
              onValueChange={setAmount}
            />
          </Field>
          <Field>
            <FieldLabel>Date paid</FieldLabel>
            <DateInput value={paidOn} onValueChange={setPaidOn} />
          </Field>
          <Field>
            <FieldLabel>Method</FieldLabel>
            <Select items={[...paymentMethods]} value={method} onValueChange={(value) => value && setMethod(value)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {paymentMethods.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                    <SelectItemIndicator />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field>
            <FieldLabel>Note</FieldLabel>
            <Input value={note} onValueChange={setNote} placeholder="Reference, check number…" />
          </Field>
          <div className="actions">
            <Button type="submit" disabled={adding}>
              Add payment
            </Button>
          </div>
        </form>
      )}
    </section>
  )
}

function methodLabel(method: string) {
  return paymentMethods.find((option) => option.value === method)?.label ?? "Other"
}

export { PaymentsSection }