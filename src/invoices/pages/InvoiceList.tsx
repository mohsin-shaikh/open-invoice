import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"

import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link } from "react-router"
import { DeleteInvoiceDialog } from "../components/DeleteInvoiceDialog"
import { formatDate, formatMoney, statusLabel, totals } from "../invoice"
import { RowLabel } from "../../shared/RowLabel"
import { useStore } from "../../storage/store"

function InvoiceList() {
  const store = useStore()
  const [query, setQuery] = useState("")
  const words = query.trim().toLowerCase()
  const shown = store.invoices.filter(
    (invoice) =>
      !words ||
      invoice.number.toLowerCase().includes(words) ||
      invoice.toName.toLowerCase().includes(words) ||
      invoice.toEmail.toLowerCase().includes(words) ||
      statusLabel(invoice.status).toLowerCase().includes(words),
  )

  return (
    <>
      <div className="page-head">
        <h2>Invoices</h2>
        <div className="actions">
          <Button render={<Link to="/invoices/new" />}>New invoice</Button>
        </div>
      </div>
      {store.invoices.length === 0 ? (
        <section className="section empty">
          <p>No invoices in {store.fileName} yet.</p>
        </section>
      ) : (
        <div className="stack">
          <Field className="search">
            <FieldLabel>Search invoices</FieldLabel>
            <Input
              type="search"
              value={query}
              placeholder="Number, client or status"
              onValueChange={setQuery}
            />
          </Field>
          {shown.length === 0 ? (
            <section className="section empty">
              <p>No invoice matches “{query.trim()}”.</p>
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
                  <td>{formatDate(invoice.dueDate)}</td>
                  <td>
                    <span className="status-pill" data-status={invoice.status}>
                      {statusLabel(invoice.status)}
                    </span>
                  </td>
                  <td className="num">{formatMoney(totals(invoice).total, invoice.currency)}</td>
                  <td>
                    <div className="row-actions">
                      <Button render={<Link to={`/invoices/${invoice.id}`} />}>
                        <RowLabel text="Edit" context={invoice.number} />
                      </Button>
                      {invoice.status !== "paid" && (
                        <Button
                          onClick={async () => {
                            if (await store.saveInvoice({ ...invoice, status: "paid" })) {
                              toast("Invoice marked paid", {
                                description: `${invoice.number} is paid.`,
                              })
                            }
                          }}
                        >
                          <RowLabel text="Mark paid" context={invoice.number} />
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
