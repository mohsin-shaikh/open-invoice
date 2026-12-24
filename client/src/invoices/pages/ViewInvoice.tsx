import { Button } from "@ui-sdk/react/button"
import { Link, useParams } from "react-router"
import { InvoicePreview } from "../components/InvoicePreview"
import { PaymentsSection } from "../components/PaymentsSection"
import { useStore } from "../../storage/store"

function ViewInvoice() {
  const { id } = useParams()
  const store = useStore()
  const invoice = store.getInvoice(id ?? "")

  if (!invoice) {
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
    <div className="view-page">
      <div className="page-head">
        <h2>Invoice {invoice.number}</h2>
        <div className="actions">
          <Button render={<Link to={`/invoices/${invoice.id}`} />}>Edit</Button>
          <Button onClick={() => window.print()}>Print / Save as PDF</Button>
        </div>
      </div>
      <InvoicePreview invoice={invoice} />
      <PaymentsSection invoice={invoice} />
    </div>
  )
}

export { ViewInvoice }