import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { useState } from "react"
import { Link } from "react-router"
import {
  balanceDue,
  nextNumber,
  currencies,
  formatDate,
  formatMoney,
  paidAmount,
  totals,
} from "../invoices/invoice"
import { RowLabel } from "../shared/RowLabel"
import { useStore } from "../storage/store"
import { AgingReport } from "./AgingReport"
import { MonthlyChart } from "./MonthlyChart"
import {
  aging,
  currenciesByUse,
  isoDay,
  monthlyTotals,
  overdue,
  summary,
  topClients,
  upcomingDue,
} from "./stats"
import { TopClients } from "./TopClients"

function Dashboard() {
  const store = useStore()
  const [today] = useState(() => new Date())
  const used = currenciesByUse(store.invoices)
  const [picked, setPicked] = useState<string | null>(null)
  const currency = picked && used.includes(picked) ? picked : used[0]

  const actions = (
    <div className="actions">
      <Button render={<Link to="/clients/new" />}>New client</Button>
      <Button render={<Link to="/invoices/new" />}>New invoice</Button>
    </div>
  )

  if (!currency) {
    return (
      <>
        <div className="page-head">
          <h2>Dashboard</h2>
          {actions}
        </div>
        <section className="section empty">
          <p>No invoices yet. Your figures show up here once you create one.</p>
        </section>
      </>
    )
  }

  const invoices = store.invoices.filter((invoice) => invoice.currency === currency)
  const stats = summary(invoices, today)
  const money = (value: number) => formatMoney(value, currency)
  const late = overdue(invoices, today, store.paymentsFor)
  const recent = invoices
    .slice()
    .sort((a, b) =>
      (b.issueDate ?? "").localeCompare(a.issueDate ?? "") ||
      nextNumber([b.number]).localeCompare(nextNumber([a.number])),
    )
    .slice(0, 5)
  const due = upcomingDue(invoices, today, 5, store.paymentsFor)
  const year = isoDay(today).slice(0, 4)
  const others = used.length - 1

  return (
    <>
      <div className="page-head">
        <h2>Dashboard</h2>
        {actions}
      </div>

      {used.length > 1 && (
        <div className="filters">
          <Field>
            <FieldLabel>Currency</FieldLabel>
            <Select
              items={used.map(
                (code) =>
                  currencies.find((option) => option.value === code) ?? {
                    value: code,
                    label: code,
                  },
              )}
              value={currency}
              onValueChange={(value) => value && setPicked(value)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {used.map((code) => (
                  <SelectItem key={code} value={code}>
                    {currencies.find((option) => option.value === code)?.label ?? code}
                    <SelectItemIndicator />
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <p className="muted">
            Figures count only {currency} invoices. {others} other{" "}
            {others === 1 ? "currency is" : "currencies are"} in this file.
          </p>
        </div>
      )}

      <div className="dashboard">
        <section className="section hero" aria-label={`Invoiced in ${year}`}>
          <p className="stat-label">Invoiced in {year}</p>
          <p className="hero-value">{money(stats.year)}</p>
        </section>
        <dl className="stats">
          <div className="section stat">
            <dt className="stat-label">This month</dt>
            <dd className="stat-value">{money(stats.month)}</dd>
          </div>
          <div className="section stat">
            <dt className="stat-label">All time</dt>
            <dd className="stat-value">{money(stats.total)}</dd>
          </div>
          <div className="section stat">
            <dt className="stat-label">Invoices</dt>
            <dd className="stat-value">{stats.count}</dd>
          </div>
          <div className="section stat">
            <dt className="stat-label">Average invoice</dt>
            <dd className="stat-value">{money(stats.average)}</dd>
          </div>
          <div className="section stat">
            <dt className="stat-label">Clients</dt>
            <dd className="stat-value">{store.clients.length}</dd>
          </div>
        </dl>

        <div className="chart-row">
          <MonthlyChart months={monthlyTotals(invoices, today)} currency={currency} />
          <TopClients clients={topClients(invoices)} currency={currency} />
        </div>

        <AgingReport buckets={aging(invoices, today, store.paymentsFor)} currency={currency} />

        {late.count > 0 && (
          <section className="section overdue-banner" aria-label="Overdue invoices">
            <p className="stat-label">Overdue</p>
            <p>
              {late.count === 1 ? "1 unpaid invoice" : `${late.count} unpaid invoices`} past due,
              totaling {money(late.total)}.
            </p>
          </section>
        )}

        <div className="chart-row even">
          <InvoiceTable
            title="Recent invoices"
            empty="No invoices yet."
            dateLabel="Issued"
            rows={recent.map((invoice) => ({
              id: invoice.id,
              number: invoice.number,
              client: invoice.toName,
              date: formatDate(invoice.issueDate),
              total: money(totals(invoice).total),
            }))}          />
          <InvoiceTable
            title="Coming due"
            empty="No due dates ahead."
            dateLabel="Due"
            rows={due.map((invoice) => {
              const payments = store.paymentsFor(invoice.id)
              const paid = paidAmount(payments)
              return {
                id: invoice.id,
                number: invoice.number,
                client: invoice.toName,
                date: formatDate(invoice.dueDate),
                total:
                  paid > 0
                    ? `${money(balanceDue(invoice, payments))} of ${money(totals(invoice).total)}`
                    : money(totals(invoice).total),
              }
            })}
          />
        </div>
      </div>
    </>
  )
}

type Row = { id: string; number: string; client: string; date: string; total: string; note?: string }

function InvoiceTable({
  title,
  empty,
  dateLabel,
  rows,
}: {
  title: string
  empty: string
  dateLabel: string
  rows: Row[]
}) {
  return (
    <section className="section">
      <h3 className="section-title">{title}</h3>
      {rows.length === 0 ? (
        <p className="muted">{empty}</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table">
            <caption className="sr-only">{title}</caption>
            <thead>
              <tr>
                <th scope="col">Number</th>
                <th scope="col">Client</th>
                <th scope="col">{dateLabel}</th>
                <th scope="col" className="num">
                  Total
                </th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ id, number, client, date, total, note }) => (
                <tr key={id}>
                  <td className="strong">{number}</td>
                  <td className="cell-truncate" title={client || undefined}>
                    {client || <span className="muted">No client yet</span>}
                  </td>
                  <td>
                    {date}
                    {note && <span className="overdue-note">{note}</span>}
                  </td>
                  <td className="num">{total}</td>
                  <td>
                    <div className="row-actions">
                      <Button render={<Link to={`/invoices/${id}`} />}>
                        <RowLabel text="Open" context={number} />
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export { Dashboard }
