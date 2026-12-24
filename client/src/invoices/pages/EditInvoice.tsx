import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { DeleteInvoiceDialog } from "../components/DeleteInvoiceDialog"
import type { Invoice } from "../invoice"
import { InvoiceEditor } from "../components/InvoiceEditor"
import { InvoicePreview } from "../components/InvoicePreview"
import { useStore } from "../../storage/store"
import { useInvoiceForm } from "./useInvoiceForm"

function EditInvoice() {
  const { id = "" } = useParams()
  const store = useStore()
  const [start] = useState(() => store.getInvoice(id))

  if (!start) {
    return (
      <section className="section empty">
        <h2>Invoice not found</h2>
        <p>There's no such invoice in {store.fileName}.</p>
        <Button render={<Link to="/invoices" />}>Back to invoices</Button>
      </section>
    )
  }
  return <EditForm start={start} />
}

function EditForm({ start }: { start: Invoice }) {
  const navigate = useNavigate()
  const { createClient, store, saved, invoice, setInvoice, dirty, save, guard } =
    useInvoiceForm(start)

  const update = async () => {
    if (await save()) toast("Changes saved", { description: `${invoice.number} was updated.` })
  }

  const remove = async () => {
    guard.allow()
    navigate("/invoices")
    if (await store.removeInvoice(invoice.id)) {
      toast("Invoice deleted", {
        description: `${invoice.number} was removed from ${store.fileName}.`,
      })
    }
  }

  return (
    <>
      <div className="page-head">
        <h2>Edit {saved.number}</h2>
        <div className="actions">
          <Button render={<Link to="/invoices" />}>Back to invoices</Button>
          <Button onClick={() => window.print()}>Print or save as PDF</Button>
          <DeleteInvoiceDialog invoice={invoice} fileName={store.fileName} onDelete={remove} />
          <Button type="submit" form="invoice-form" disabled={!dirty}>
            Save changes
          </Button>
        </div>
      </div>
      <div className="layout">
        <InvoiceEditor
          id="invoice-form"
          invoice={invoice}
          clients={store.clients}
          onCreateClient={createClient}
          onChange={setInvoice}
          onSubmit={update}
        />
        <div className="preview-pane">
          <InvoicePreview invoice={invoice} />
        </div>
      </div>
      {guard.dialog}
    </>
  )
}

export { EditInvoice }
