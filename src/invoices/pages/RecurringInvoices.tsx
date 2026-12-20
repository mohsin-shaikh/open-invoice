import { useState } from "react"
import { Link } from "react-router"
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
import { toast } from "@ui-sdk/react/toast"
import {
  blankRecurring,
  dueDraft,
  isDue,
  nextOccurrence,
  recurringIntervals,
  type Recurring,
  type RecurringInterval,
} from "../recurring"
import { formatDate, formatMoney, isoDay, nextNumber, totals } from "../invoice"
import { useStore } from "../../storage/store"

function intervalLabel(recurring: Recurring) {
  const every = recurring.intervalCount === 1 ? "" : `${recurring.intervalCount} `
  return `Every ${every}${recurring.interval}`
}

export function RecurringInvoices() {
  const store = useStore()
  const [today] = useState(() => isoDay(new Date()))
  const [editing, setEditing] = useState<Recurring | null>(null)
  const [sourceId, setSourceId] = useState("")
  const [interval, setInterval] = useState<RecurringInterval>("monthly")
  const [nextDate, setNextDate] = useState("")
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const byId = new Map(store.clients.map((client) => [client.id, client.name]))
  const source = store.invoices.find((invoice) => invoice.id === sourceId)

  async function generate(recurring: Recurring) {
    const invoice = dueDraft(recurring, new Date())
    if (!invoice) return
    invoice.number = nextNumber([...store.invoices.map((entry) => entry.number), invoice.number])
    if (!(await store.saveInvoice(invoice))) return
    await store.saveRecurring({
      ...recurring,
      nextDate: nextOccurrence(
        recurring.nextDate!,
        recurring.interval,
        recurring.intervalCount,
        isoDay(new Date()),
      ),
      lastGenerated: isoDay(new Date()),
    })
    toast("Invoice created", { description: `${invoice.number} is a draft, ready to review.` })
  }

  async function save() {
    if (!source || !nextDate) return
    if (!(await store.saveRecurring(blankRecurring(source, interval, new Date(`${nextDate}T00:00:00`)))))
      return
    toast("Schedule added", { description: `${source.number} repeats ${interval}.` })
    setCreating(false)
    setSourceId("")
    setNextDate("")
  }

  async function remove(recurring: Recurring) {
    if (await store.removeRecurring(recurring.id)) {
      setEditing(null)
      toast("Schedule deleted")
    }
  }

  const due = store.recurring.filter((schedule) => isDue(schedule, today))

  return (
    <div className="recurring-page">
      <div className="page-head">
        <h1>Recurring invoices</h1>
        <Button onClick={() => setCreating((open) => !open)}>
          {creating ? "Cancel" : "New schedule"}
        </Button>
      </div>

      {due.length > 0 && (
        <section className="section" aria-label="Due now">
          <h2 className="section-title">Due now</h2>
          <ul className="due-list">
            {due.map((schedule) => (
              <li key={schedule.id}>
                <span>
                  <strong>
                    {schedule.template.toName ||
                      (schedule.template.clientId && byId.get(schedule.template.clientId)) ||
                      "Unassigned"}
                  </strong>{" "}
                  · {formatMoney(totals(schedule.template).total, schedule.template.currency)} ·
                  from {schedule.template.number}
                </span>
                <Button onClick={() => generate(schedule)}>Create draft</Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {creating && (
        <section className="section" aria-label="New schedule">
          <h2 className="section-title">New schedule</h2>
          <div className="grid-2">
            <Field>
              <FieldLabel>Repeat invoice</FieldLabel>
              <Select
                items={store.invoices.map((invoice) => invoice.id)}
                value={sourceId}
                onValueChange={(value) => {
                  setSourceId(value ?? "")
                  setError(null)
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {store.invoices.map((invoice) => (
                    <SelectItem key={invoice.id} value={invoice.id}>
                      {invoice.number}
                      {invoice.toName ? ` · ${invoice.toName}` : ""}
                      <SelectItemIndicator />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>Repeats</FieldLabel>
              <Select
                items={[...recurringIntervals.map((option) => option.value)]}
                value={interval}
                onValueChange={(value) => value && setInterval(value as RecurringInterval)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {recurringIntervals.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                      <SelectItemIndicator />
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field>
              <FieldLabel>First occurrence</FieldLabel>
              <DateInput value={nextDate} onValueChange={(value) => setNextDate(value ?? "")} />
            </Field>
          </div>
          {error && <p className="overdue-note">{error}</p>}
          <Button onClick={save} disabled={!source || !nextDate}>
            Add schedule
          </Button>
        </section>
      )}

      {store.recurring.length === 0 ? (
        <p className="muted">
          No schedules yet. Pick an invoice to repeat it weekly, monthly, quarterly or yearly.
        </p>
      ) : (
        <div className="section table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Template</th>
                <th>Client</th>
                <th>Repeats</th>
                <th>Next</th>
                <th>Last generated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {store.recurring.map((schedule) => (
                <tr key={schedule.id} data-due={isDue(schedule, today) ? "true" : undefined}>
                  <td>
                    <strong>{schedule.template.number}</strong>
                  </td>
                  <td>
                    {schedule.template.toName ||
                      (schedule.template.clientId && byId.get(schedule.template.clientId)) ||
                      "—"}
                  </td>
                  <td>{intervalLabel(schedule)}</td>
                  <td className={isDue(schedule, today) ? "overdue-note" : undefined}>
                    {schedule.nextDate ? formatDate(schedule.nextDate) : "—"}
                  </td>
                  <td>{schedule.lastGenerated ? formatDate(schedule.lastGenerated) : "Never"}</td>
                  <td>
                    <Button onClick={() => setEditing(schedule)}>Edit</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {editing && (
        <section className="section" aria-label={`Edit schedule for ${editing.template.number}`}>
          <h2 className="section-title">Edit schedule · {editing.template.number}</h2>
          <Field>
            <FieldLabel>Next occurrence</FieldLabel>
            <DateInput
              value={editing.nextDate}
              onValueChange={(value) => {
                if (!value) return
                void store
                  .saveRecurring({
                    ...editing,
                    nextDate: nextOccurrence(value, editing.interval, editing.intervalCount, today),
                  })
                  .then((saved) => saved && setEditing(null))
              }}
            />
          </Field>
          <p className="muted">
            Template: {editing.template.number} ·{" "}
            {formatMoney(totals(editing.template).total, editing.template.currency)} ·{" "}
            <Link to={`/invoices/${editing.template.id}`}>open template</Link>
          </p>
          <div className="row-actions">
            <Button onClick={() => remove(editing)}>Delete schedule</Button>
            <Button onClick={() => setEditing(null)}>Done</Button>
          </div>
        </section>
      )}
    </div>
  )
}