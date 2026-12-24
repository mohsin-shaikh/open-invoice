import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { formatDate, formatMoney, totals } from "../../invoices/invoice"
import type { ClientSummary } from "../../storage/db"
import { RowLabel } from "../../shared/RowLabel"
import { useStore } from "../../storage/store"
import { ClientForm } from "../components/ClientForm"
import { DeleteClientDialog } from "../components/DeleteClientDialog"
import { useClientForm } from "./useClientForm"

function EditClient() {
  const { id = "" } = useParams()
  const store = useStore()
  const [start] = useState(() => store.clients.find((client) => client.id === id))

  if (!start) {
    return (
      <section className="section empty">
        <h2>Client not found</h2>
        <p>There's no such client in {store.fileName}.</p>
        <Button render={<Link to="/clients" />}>Back to clients</Button>
      </section>
    )
  }
  return <EditForm start={start} />
}

function EditForm({ start }: { start: ClientSummary }) {
  const navigate = useNavigate()
  const { store, saved, client, setClient, dirty, save, guard } = useClientForm(start)
  const invoices = store.invoices.filter((invoice) => invoice.clientId === start.id)

  const update = async () => {
    if (await save()) {
      toast("Changes saved", {
        description: "Invoices you already made keep the details they were sent with.",
      })
    }
  }

  const remove = async () => {
    guard.allow()
    navigate("/clients")
    if (await store.removeClient(start.id)) {
      toast("Client deleted", { description: `${saved.name} was removed from your clients.` })
    }
  }

  return (
    <>
      <div className="page-head">
        <h2>Edit {saved.name}</h2>
        <div className="actions">
          <Button render={<Link to="/clients" />}>Back to clients</Button>
          <DeleteClientDialog
            client={{ ...start, invoiceCount: invoices.length }}
            onDelete={remove}
          />
          <Button type="submit" form="client-form" disabled={!dirty}>
            Save changes
          </Button>
        </div>
      </div>
      <div className="stack">
        <ClientForm id="client-form" client={client} onChange={setClient} onSubmit={update} />
        <section className="section">
          <h3 className="section-title">Invoices</h3>
          {invoices.length === 0 ? (
            <p className="muted">No invoices for {saved.name} yet.</p>
          ) : (
            <table className="data-table">
              <caption className="sr-only">Invoices for {saved.name}</caption>
              <thead>
                <tr>
                  <th scope="col">Number</th>
                  <th scope="col">Issued</th>
                  <th scope="col" className="num">
                    Total
                  </th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="strong">{invoice.number}</td>
                    <td>{formatDate(invoice.issueDate)}</td>
                    <td className="num">{formatMoney(totals(invoice).total, invoice.currency)}</td>
                    <td>
                      <div className="row-actions">
                        <Button render={<Link to={`/invoices/${invoice.id}`} />}>
                          <RowLabel text="Open" context={invoice.number} />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>
      {guard.dialog}
    </>
  )
}

export { EditClient }
