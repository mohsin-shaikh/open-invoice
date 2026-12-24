import type { OpenInvoice } from "../../db/repos/payments"
import { DecimalInput } from "../fields"
import { formatDate } from "../read"
import { allocationId, money, type Amounts } from "./amounts"

export function AllocationFields({
  invoices,
  amounts,
  errors,
  onChange,
}: {
  invoices: OpenInvoice[]
  amounts: Amounts
  errors: Record<string, string>
  onChange: (id: string, text: string) => void
}) {
  return (
    <ul className="nx-allocations">
      {invoices.map((invoice) => (
        <li key={invoice.id}>
          <div>
            <strong>{invoice.number}</strong>
            <div className="nx-muted">
              {invoice.due_date ? `Due ${formatDate(invoice.due_date)}` : "No due date"} ·{" "}
              {money(invoice.balance, invoice.currency)} owed
            </div>
          </div>
          <DecimalInput
            label={`Amount for ${invoice.number}`}
            hideLabel
            id={allocationId(invoice.id)}
            error={errors[invoice.id]}
            value={amounts[invoice.id] ?? ""}
            onValueChange={(text) => onChange(invoice.id, text)}
          />
        </li>
      ))}
    </ul>
  )
}
