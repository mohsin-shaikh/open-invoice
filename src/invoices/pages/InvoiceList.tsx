import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link } from "react-router"
import { isoDay } from "../../dashboard/stats"
import { DeleteInvoiceDialog } from "../components/DeleteInvoiceDialog"
import { invoicesCsv } from "../csv"
import { formatDate, formatMoney, statusLabel, totals, type InvoiceStatus } from "../invoice"
import { RowLabel } from "../../shared/RowLabel"
import { useStore } from "../../storage/store"

const filters: { value: "all" | InvoiceStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "draft", label: "Draft" },
  { value: "sent", label: "Sent" },
  { value: "paid", label: "Paid" },
]

const isOverdue = (status: InvoiceStatus, dueDate: string | null, today: string) =>
  status !== "paid" && dueDate !== null && dueDate < today

function InvoiceList() {
  const store = useStore()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState<"all" | InvoiceStatus>("all")
  const [marking, setMarking] = useState<string | null>(null)
  const words = query.trim().toLowerCase()
  // Computed once per mount so the lint purity rule sees a stable value.
  const [today] = useState(() => isoDay(new Date()))

  const setStatus = async (invoice: (typeof store.invoices)[number], status: InvoiceStatus) => {
    setMarking(invoice.id)
    try {
      if (await store.saveInvoice({ ...invoice, status })) {
        toast(status === "paid" ? "Invoice marked paid" : "Invoice marked sent", {
          description: `${invoice.number} is now ${statusLabel(status).toLowerCase()}.`,
        })
      }
    } finally {
      setMarking(null)
    }
  }

  const shown = store.invoices.filter(
    (invoice) =>
      (filter === "all" || invoice.status === filter) &&
      (!words ||
        invoice.number.toLowerCase().includes(words) ||
        invoice.toName.toLowerCase().includes(words) ||
        invoice.toEmail.toLowerCase().includes(words) ||
        statusLabel(invoice.status).toLowerCase().includes(words)),
  )

  return (
    <>
      <div className="page-head">
        <h2>Invoices</h2>
        <div className="actions">
          <Button
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([invoicesCsv(shown)], { type: "text/csv;charset=utf-8" }),
              )
              const link = document.createElement("a")
              link.href = url
              link.download = `invoices-${isoDay(new Date())}.csv`
              link.click()
              URL.revokeObjectURL(url)
              toast("CSV exported", {
                description:
                  shown.length === store.invoices.length
                    ? `${shown.length === 1 ? "1 invoice" : `${shown.length} invoices`} saved as a CSV file.`
                    : `${shown.length} of ${store.invoices.length} invoices (matching the search and filter) exported.`,
              })
            }}
            disabled={shown.length === 0}
          >
            Export CSV
          </Button>
          <Button render={<Link to="/invoices/new" />}>New invoice</Button>
        </div>
      </div>
      {store.invoices.length === 0 ? (
        <section className="section empty">
          <p>No invoices in {store.fileName} yet.</p>
        </section>
      ) : (
        <div className="stack">
          <div className="list-tools">
            <Field className="search">
              <FieldLabel>Search invoices</FieldLabel>
              <Input
                type="search"
                value={query}
                placeholder="Number, client or status"
                onValueChange={setQuery}
              />
            </Field>
            <SegmentedControl
              aria-label="Filter by status"
              value={filter}
              onValueChange={(value) => value && setFilter(value as "all" | InvoiceStatus)}
            >
              <SegmentedControlIndicator />
              {filters.map((option) => (
                <SegmentedControlItem key={option.value} value={option.value}>
                  {option.label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
          </div>
          {shown.length === 0 ? (
            <section className="section empty">
              <p>
                {query.trim()
                  ? `No invoice matches “${query.trim()}”.`
                  : `No ${filter === "all" ? "" : statusLabel(filter as InvoiceStatus).toLowerCase() + " "}invoices.`}
              </p>
            </section>
          ) : (
            <div className="section table-wrap">
              <table className="data-table">
                <caption className="sr-only">Invoices in {store.fileName}</caption>
                <thead>
                  <tr>
                    <th scope="col">Number</th>
                    <th scope="col">Client</th>
                    <th scope="col">Issued</th>
                    <th scope="col">Due</th>
                    <th scope="col">Status</th>
                    <th scope="col" className="num">
                      Total
                    </th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((invoice) => (
                    <tr key={invoice.id}>
                      <td className="strong">{invoice.number}</td>
                      <td>{invoice.toName || <span className="muted">No client yet</span>}</td>
                      <td>{formatDate(invoice.issueDate)}</td>
                      <td>
                        {formatDate(invoice.dueDate)}
                        {isOverdue(invoice.status, invoice.dueDate, today) && (
                          <span className="overdue-note">Overdue</span>
                        )}
                      </td>
                      <td>
                        <span
                          className="status-pill"
                          data-status={
                            isOverdue(invoice.status, invoice.dueDate, today)
                              ? "overdue"
                              : invoice.status
                          }
                        >
                          {statusLabel(invoice.status)}
                        </span>
                      </td>
                      <td className="num">{formatMoney(totals(invoice).total, invoice.currency)}</td>
                      <td>
                        <div className="row-actions">
                          <Button render={<Link to={`/invoices/${invoice.id}/view`} />}>
                            <RowLabel text="View" context={invoice.number} />
                          </Button>
                          <Button render={<Link to={`/invoices/${invoice.id}`} />}>
                            <RowLabel text="Edit" context={invoice.number} />
                          </Button>
                          <Button render={<Link to={`/invoices/${invoice.id}/copy`} />}>
                            <RowLabel text="Copy" context={invoice.number} />
                          </Button>
                          {invoice.status === "draft" && (
                            <Button
                              disabled={marking === invoice.id}
                              onClick={() => setStatus(invoice, "sent")}
                            >
                              <RowLabel text="Mark sent" context={invoice.number} />
                            </Button>
                          )}
                          {invoice.status !== "paid" && (
                            <Button
                              disabled={marking === invoice.id}
                              onClick={() => setStatus(invoice, "paid")}
                            >
                              <RowLabel text="Mark paid" context={invoice.number} />
                            </Button>
                          )}
                          {invoice.status === "paid" && (
                            <Button
                              disabled={marking === invoice.id}
                              onClick={() => setStatus(invoice, "sent")}
                            >
                              <RowLabel text="Unpay" context={invoice.number} />
                            </Button>
                          )}
                          <DeleteInvoiceDialog
                            invoice={invoice}
                            fileName={store.fileName}
                            inRow
                            onDelete={async () => {
                              if (await store.removeInvoice(invoice.id)) {
                                toast("Invoice deleted", {
                                  description: `${invoice.number} was removed from ${store.fileName}.`,
                                })
                              }
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </>
  )
}

export { InvoiceList }