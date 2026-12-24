import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link, useNavigate, useParams } from "react-router"
import { copyInvoice } from "../copy"
import { InvoiceEditor } from "../components/InvoiceEditor"
import { InvoicePreview } from "../components/InvoicePreview"
import { useStore } from "../../storage/store"
import { useInvoiceForm } from "./useInvoiceForm"

function CopyInvoice() {
  const { id } = useParams()
  const navigate = useNavigate()
  const store = useStore()
  const source = store.getInvoice(id ?? "")
  const [start] = useState(() =>
    source
      ? copyInvoice(source, store.invoices.map((invoice) => invoice.number))
      : store.draftInvoice(),
  )
  const { createClient, invoice, setInvoice, save, guard } = useInvoiceForm(start)

  const create = async () => {
    if (!(await save())) return
    guard.allow()
    toast("Invoice copied", {
      description: `${invoice.number} was saved to ${store.fileName}.`,
    })
    navigate("/invoices")
  }

  if (!source) {
    return (
      <>
        <div className="page-head">
          <h2>Invoice not found</h2>
          <div className="actions">
            <Button render={<Link to="/invoices" />}>Back to invoices</Button>
          </div>
        </div>
        <section className="section empty">
          <p>That invoice is no longer in {store.fileName}.</p>
        </section>
      </>
    )
  }

  return (
    <>
      <div className="page-head">
        <h2>Copy invoice {source.number}</h2>
        <div className="actions">
          <Button render={<Link to="/invoices" />}>Cancel</Button>
          <Button type="submit" form="invoice-form">
            Create copy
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
          onSubmit={create}
        />
        <div className="preview-pane">
          <InvoicePreview invoice={invoice} />
        </div>
      </div>
      {guard.dialog}
    </>
  )
}

export { CopyInvoice }