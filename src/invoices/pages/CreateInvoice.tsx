import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { InvoiceEditor } from "../components/InvoiceEditor"
import { InvoicePreview } from "../components/InvoicePreview"
import { useStore } from "../../storage/store"
import { useInvoiceForm } from "./useInvoiceForm"

function CreateInvoice() {
  const navigate = useNavigate()
  const [start] = useState(useStore().draftInvoice)
  const { createClient, store, invoice, setInvoice, save, guard } = useInvoiceForm(start)

  const create = async () => {
    if (!(await save())) return
    guard.allow()
    toast("Invoice created", { description: `${invoice.number} was saved to ${store.fileName}.` })
    navigate("/invoices")
  }

  return (
    <>
      <div className="page-head">
        <h2>New invoice</h2>
        <div className="actions">
          <Button render={<Link to="/invoices" />}>Cancel</Button>
          <Button type="submit" form="invoice-form">
            Create invoice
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

export { CreateInvoice }
