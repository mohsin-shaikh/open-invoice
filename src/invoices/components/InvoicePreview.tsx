import { formatDate, formatMoney, lineAmount, statusLabel, totals, type Invoice } from "../invoice"

function InvoicePreview({ invoice }: { invoice: Invoice }) {
  const money = (value: number) => formatMoney(value, invoice.currency)
  const sums = totals(invoice)
  const items = invoice.items.filter((item) => item.description || lineAmount(item))

  return (
    <article className="paper" aria-label="Invoice preview">
      <header className="paper-head">
        <div>
          <h2 className="paper-from">{invoice.fromName || "Your business"}</h2>
          {invoice.fromEmail && <p>{invoice.fromEmail}</p>}
          {invoice.fromAddress && <p className="pre">{invoice.fromAddress}</p>}
        </div>
        <div className="paper-meta">
          <p className="paper-title">Invoice</p>
          <dl>
            <dt>Number</dt>
            <dd>{invoice.number || "—"}</dd>
            <dt>Issued</dt>
            <dd>{formatDate(invoice.issueDate)}</dd>
            <dt>Due</dt>
            <dd>{formatDate(invoice.dueDate)}</dd>
            <dt>Status</dt>
            <dd>{statusLabel(invoice.status)}</dd>
          </dl>
        </div>
      </header>

      <section className="paper-to">
        <h3>Bill to</h3>
        <p className="strong">{invoice.toName || "Client name"}</p>
        {invoice.toEmail && <p>{invoice.toEmail}</p>}
        {invoice.toAddress && <p className="pre">{invoice.toAddress}</p>}
      </section>

      <table className="paper-items">
        <thead>
          <tr>
            <th scope="col">Description</th>
            <th scope="col" className="num">
              Qty
            </th>
            <th scope="col" className="num">
              Rate
            </th>
            <th scope="col" className="num">
              Amount
            </th>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 ? (
            <tr>
              <td colSpan={4} className="empty">
                No line items yet
              </td>
            </tr>
          ) : (
            items.map((item) => (
              <tr key={item.id}>
                <td>{item.description || "Untitled item"}</td>
                <td className="num">{item.quantity ?? 0}</td>
                <td className="num">{money(item.rate ?? 0)}</td>
                <td className="num">{money(lineAmount(item))}</td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      <dl className="paper-totals">
        <dt>Subtotal</dt>
        <dd>{money(sums.subtotal)}</dd>
        {sums.discount > 0 && (
          <>
            <dt>Discount</dt>
            <dd>−{money(sums.discount)}</dd>
          </>
        )}
        {(invoice.taxRate ?? 0) > 0 && (
          <>
            <dt>
              Tax (
              {new Intl.NumberFormat(undefined, {
                style: "percent",
                maximumFractionDigits: 2,
              }).format(invoice.taxRate ?? 0)}
              )
            </dt>
            <dd>{money(sums.tax)}</dd>
          </>
        )}
        <dt className="grand">Total due</dt>
        <dd className="grand" data-testid="total">
          {money(sums.total)}
        </dd>
      </dl>

      {invoice.notes && (
        <section className="paper-notes">
          <h3>Notes</h3>
          <p className="pre">{invoice.notes}</p>
        </section>
      )}
    </article>
  )
}

export { InvoicePreview }
