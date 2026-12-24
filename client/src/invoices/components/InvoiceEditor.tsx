import { Button } from "@ui-sdk/react/button"
import { DateInput } from "@ui-sdk/react/date-input"
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import {
  NumberInput,
  NumberInputControl,
  NumberInputDecrement,
  NumberInputGroup,
  NumberInputIncrement,
} from "@ui-sdk/react/number-input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { Textarea } from "@ui-sdk/react/textarea"
import type { Client } from "../../clients/client"
import { ClientPicker } from "../../clients/components/ClientPicker"
import {
  currencies,
  formatMoney,
  invoiceStatuses,
  lineAmount,
  newItem,
  type Invoice,
  type InvoiceStatus,
  type LineItem,
} from "../invoice"

type Props = {
  invoice: Invoice
  id: string
  clients: Client[]
  onChange: (invoice: Invoice) => void
  onSubmit: () => void
  onCreateClient: (name: string) => Promise<Client | null>
}

function TrashIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14" />
    </svg>
  )
}

function InvoiceEditor({ id, invoice, clients, onChange, onSubmit, onCreateClient }: Props) {
  const set = <K extends keyof Invoice>(key: K, value: Invoice[K]) =>
    onChange({ ...invoice, [key]: value })

  const billTo = (client: Client | null) =>
    onChange({
      ...invoice,
      clientId: client?.id ?? null,
      toName: client?.name ?? "",
      toEmail: client?.email ?? "",
      toAddress: client?.address ?? "",
    })

  const setItem = (id: string, patch: Partial<LineItem>) =>
    set(
      "items",
      invoice.items.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    )

  const removeItem = (id: string) =>
    set(
      "items",
      invoice.items.filter((item) => item.id !== id),
    )

  const money = { style: "currency", currency: invoice.currency } as const

  return (
    <form
      id={id}
      className="editor"
      onSubmit={(event) => {
        event.preventDefault()
        onSubmit()
      }}
    >
      <section className="section">
        <FieldSet>
          <FieldLegend>Details</FieldLegend>
          <FieldGroup>
            <div className="grid-2">
              <Field>
                <FieldLabel>Invoice number</FieldLabel>
                <Input
                  value={invoice.number}
                  onValueChange={(value) => set("number", value)}
                  required
                />
              </Field>
              <Field>
                <FieldLabel>Currency</FieldLabel>
                <Select
                  items={currencies}
                  value={invoice.currency}
                  onValueChange={(value) => value && set("currency", value)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {currencies.map((currency) => (
                      <SelectItem key={currency.value} value={currency.value}>
                        {currency.label}
                        <SelectItemIndicator />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>Issue date</FieldLabel>
                <DateInput
                  value={invoice.issueDate}
                  onValueChange={(value) => set("issueDate", value)}
                />
              </Field>
              <Field>
                <FieldLabel>Due date</FieldLabel>
                <DateInput
                  value={invoice.dueDate}
                  min={invoice.issueDate ?? undefined}
                  onValueChange={(value) => set("dueDate", value)}
                />
              </Field>
              <Field>
                <FieldLabel>Status</FieldLabel>
                <Select
                  items={[...invoiceStatuses]}
                  value={invoice.status}
                  onValueChange={(value) => value && set("status", value as InvoiceStatus)}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {invoiceStatuses.map((status) => (
                      <SelectItem key={status.value} value={status.value}>
                        {status.label}
                        <SelectItemIndicator />
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </FieldGroup>
        </FieldSet>
      </section>

      <div className="grid-2">
        <section className="section">
          <FieldSet>
            <FieldLegend>From</FieldLegend>
            <FieldGroup>
              <Field>
                <FieldLabel>Business name</FieldLabel>
                <Input
                  value={invoice.fromName}
                  autoComplete="organization"
                  onValueChange={(value) => set("fromName", value)}
                />
              </Field>
              <Field>
                <FieldLabel>Your email</FieldLabel>
                <Input
                  type="email"
                  value={invoice.fromEmail}
                  autoComplete="email"
                  onValueChange={(value) => set("fromEmail", value)}
                />
              </Field>
              <Field>
                <FieldLabel>Your address</FieldLabel>
                <Textarea
                  value={invoice.fromAddress}
                  autoResize
                  onValueChange={(value) => set("fromAddress", value)}
                />
              </Field>
            </FieldGroup>
          </FieldSet>
        </section>

        <section className="section">
          <FieldSet>
            <FieldLegend>Bill to</FieldLegend>
            <FieldGroup>
              <ClientPicker
                clients={clients}
                value={invoice.clientId}
                onChange={billTo}
                onCreate={async (name) => {
                  const client = await onCreateClient(name)
                  if (client) billTo(client)
                }}
              />
              <Field>
                <FieldLabel>Client name</FieldLabel>
                <Input value={invoice.toName} onValueChange={(value) => set("toName", value)} />
              </Field>
              <Field>
                <FieldLabel>Client email</FieldLabel>
                <Input
                  type="email"
                  value={invoice.toEmail}
                  onValueChange={(value) => set("toEmail", value)}
                />
              </Field>
              <Field>
                <FieldLabel>Client address</FieldLabel>
                <Textarea
                  value={invoice.toAddress}
                  autoResize
                  onValueChange={(value) => set("toAddress", value)}
                />
              </Field>
            </FieldGroup>
          </FieldSet>
        </section>
      </div>

      <section className="section">
        <FieldSet>
          <FieldLegend>Line items</FieldLegend>
          <div className="items" role="table" aria-label="Line items">
            <div className="items-head" role="row">
              <span role="columnheader">Description</span>
              <span role="columnheader">Qty</span>
              <span role="columnheader">Rate</span>
              <span role="columnheader" className="num">
                Amount
              </span>
              <span role="columnheader">
                <span className="sr-only">Remove</span>
              </span>
            </div>
            {invoice.items.map((item, index) => {
              const n = index + 1
              return (
                <div className="items-row" role="row" key={item.id}>
                  <span role="cell">
                    <Input
                      aria-label={`Item ${n} description`}
                      placeholder="What you did"
                      value={item.description}
                      onValueChange={(value) => setItem(item.id, { description: value })}
                    />
                  </span>
                  <span role="cell">
                    <NumberInput
                      value={item.quantity}
                      min={0}
                      step={1}
                      smallStep={0.25}
                      onValueChange={(value) => setItem(item.id, { quantity: value })}
                    >
                      <NumberInputGroup>
                        <NumberInputControl aria-label={`Item ${n} quantity`} />
                      </NumberInputGroup>
                    </NumberInput>
                  </span>
                  <span role="cell">
                    <NumberInput
                      value={item.rate}
                      min={0}
                      step={0.01}
                      format={money}
                      onValueChange={(value) => setItem(item.id, { rate: value })}
                    >
                      <NumberInputGroup>
                        <NumberInputControl aria-label={`Item ${n} rate`} />
                      </NumberInputGroup>
                    </NumberInput>
                  </span>
                  <span role="cell" className="num amount">
                    {formatMoney(lineAmount(item), invoice.currency)}
                  </span>
                  <span role="cell">
                    <Button
                      aria-label={`Remove item ${n}`}
                      disabled={invoice.items.length === 1}
                      onClick={() => removeItem(item.id)}
                    >
                      <TrashIcon />
                    </Button>
                  </span>
                </div>
              )
            })}
          </div>
          <div>
            <Button onClick={() => set("items", [...invoice.items, newItem()])}>
              Add line item
            </Button>
          </div>
        </FieldSet>
      </section>

      <section className="section">
        <FieldSet>
          <FieldLegend>Adjustments</FieldLegend>
          <FieldGroup>
            <div className="grid-2">
              <Field>
                <FieldLabel>Discount</FieldLabel>
                <NumberInput
                  value={invoice.discount}
                  min={0}
                  step={0.01}
                  format={money}
                  onValueChange={(value) => set("discount", value)}
                >
                  <NumberInputGroup>
                    <NumberInputControl />
                  </NumberInputGroup>
                </NumberInput>
              </Field>
              <Field>
                <FieldLabel>Tax rate</FieldLabel>
                <NumberInput
                  value={invoice.taxRate}
                  min={0}
                  max={1}
                  step={0.005}
                  format={{ style: "percent", maximumFractionDigits: 2 }}
                  onValueChange={(value) => set("taxRate", value)}
                >
                  <NumberInputGroup>
                    <NumberInputDecrement aria-label="Lower tax rate" />
                    <NumberInputControl />
                    <NumberInputIncrement aria-label="Raise tax rate" />
                  </NumberInputGroup>
                </NumberInput>
              </Field>
            </div>
          </FieldGroup>
          <Field>
            <FieldLabel>Notes</FieldLabel>
            <Textarea
              value={invoice.notes}
              autoResize
              placeholder="Payment terms, bank details, a thank-you…"
              onValueChange={(value) => set("notes", value)}
            />
          </Field>
        </FieldSet>
      </section>
    </form>
  )
}

export { InvoiceEditor }
