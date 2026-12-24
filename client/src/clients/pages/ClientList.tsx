import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link } from "react-router"
import { RowLabel } from "../../shared/RowLabel"
import { useStore } from "../../storage/store"
import { DeleteClientDialog } from "../components/DeleteClientDialog"

function ClientList() {
  const store = useStore()
  const [query, setQuery] = useState("")
  const words = query.trim().toLowerCase()
  const shown = store.clients.filter(
    (client) =>
      !words ||
      client.name.toLowerCase().includes(words) ||
      client.email.toLowerCase().includes(words),
  )

  return (
    <>
      <div className="page-head">
        <h2>Clients</h2>
        <div className="actions">
          <Button render={<Link to="/clients/new" />}>New client</Button>
        </div>
      </div>
      {store.clients.length === 0 ? (
        <section className="section empty">
          <p>No clients in {store.fileName} yet. Add one here, or while you create an invoice.</p>
        </section>
      ) : (
        <div className="stack">
          <Field className="search">
            <FieldLabel>Search clients</FieldLabel>
            <Input
              type="search"
              value={query}
              placeholder="Name or email"
              onValueChange={setQuery}
            />
          </Field>
          {shown.length === 0 ? (
            <section className="section empty">
              <p>No client matches “{query.trim()}”.</p>
            </section>
          ) : (
            <div className="section table-wrap">
              <table className="data-table">
                <caption className="sr-only">Clients in {store.fileName}</caption>
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Email</th>
                    <th scope="col" className="num">
                      Invoices
                    </th>
                    <th scope="col">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((client) => (
                    <tr key={client.id}>
                      <td className="strong">{client.name}</td>
                      <td>{client.email || <span className="muted">No email</span>}</td>
                      <td className="num">{client.invoiceCount}</td>
                      <td>
                        <div className="row-actions">
                          <Button render={<Link to={`/clients/${client.id}`} />}>
                            <RowLabel text="Edit" context={client.name} />
                          </Button>
                          <DeleteClientDialog
                            client={client}
                            inRow
                            onDelete={async () => {
                              if (await store.removeClient(client.id)) {
                                toast("Client deleted", {
                                  description: `${client.name} was removed from your clients.`,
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

export { ClientList }
