import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import { documentState } from "../../../core/documentStates"
import { useInvoiceActions } from "../../../core/invoices/actions"
import { History } from "../../../core/invoices/History"
import { usePaper } from "../../../core/invoices/paperHooks"
import { Money } from "../../../core/Money"
import { href } from "../../../core/modules"
import { PaperSheet } from "../../../core/paper"
import { formatDate, useRead } from "../../../core/read"
import { RecordNotFound } from "../../../core/RecordNotFound"
import { RecordPage } from "../../../core/RecordPage"
import { StatusBadge } from "../../../core/StatusBadge"
import { documentQuery, type DocumentDetails } from "../../../db/repos/documents"
import { orderLinesQuery, type OrderLine } from "../../../db/repos/purchases"
import { movementsQuery, type StockMovement } from "../../../db/repos/stock"
import { Deliveries, DELIVERIES_ID } from "./Deliveries"
import { EndOrderDialog, type Ending } from "./EndOrderDialog"
import { isLate } from "./late"
import { ReceiveDialog } from "./ReceiveDialog"

/** By line: what was ordered, what has come, and what's left. */
function Items({
  document,
  lines,
}: {
  document: DocumentDetails
  lines: readonly OrderLine[]
}) {
  const closed = document.status === "closed"
  const others = document.lines.filter((line) => line.kind === "item").length > lines.length
  return (
    <section className="nx-order-items" aria-labelledby="nx-order-items-title">
      <h2 id="nx-order-items-title">Items</h2>
      {lines.length > 0 && (
        <ul>
          {lines.map((line) => (
            <li key={line.line_id}>
              <strong>{line.name}</strong>
              <div className="nx-muted">
                Ordered {line.ordered} · Received {line.received} ·{" "}
                {closed ? "Not coming" : "Left"} {line.left}
              </div>
            </li>
          ))}
        </ul>
      )}
      {others && (
        <p className="nx-muted">
          {lines.length
            ? "Lines not tracked in stock aren't listed."
            : "Nothing on this order is tracked in stock."}
        </p>
      )}
    </section>
  )
}

function Order({
  document,
  lines,
  movements,
}: {
  document: DocumentDetails
  lines: readonly OrderLine[]
  movements: readonly StockMovement[]
}) {
  const navigate = useNavigate()
  const locked = Boolean(useLocation().state?.locked)
  const actions = useInvoiceActions()
  const { ready: _, ...paper } = usePaper(document)
  const [receiving, setReceiving] = useState(false)
  const [ending, setEnding] = useState<Ending | null>(null)
  const { id, status, number, state, total, currency, due_date } = document
  const draft = status === "draft"
  const issued = status === "issued"
  const late = isLate(document)

  const remove = async () => {
    if (await actions.remove(id)) void navigate(href("purchase-orders"))
  }

  return (
    <RecordPage
      title={number ? `Purchase order ${number}` : "Draft purchase order"}
      status={
        <>
          <StatusBadge {...documentState(state)} />
          {late && <StatusBadge label="Late" tone="bad" />}
        </>
      }
      actions={
        <>
          {draft && (
            <>
              <Button
                data-variant="solid"
                render={<Link to={href(`purchase-orders/${id}/edit?issue`)} />}
              >
                Order…
              </Button>
              <Button render={<Link to={href(`purchase-orders/${id}/edit`)} />}>Edit</Button>
            </>
          )}
          {issued && (
            <Button data-variant="solid" onClick={() => setReceiving(true)}>
              Receive…
            </Button>
          )}
          {issued && state !== "received" && (
            <Button id="nx-order-close" onClick={() => setEnding("close")}>
              Close…
            </Button>
          )}
          <Button render={<Link to={href(`purchase-orders/${id}/print`)} />}>
            Print / Save PDF
          </Button>
          <Button onClick={() => void actions.copy(id, "purchase_order")}>Copy</Button>
          {draft && (
            <Button data-agent-confirm="Deletes this draft" onClick={() => void remove()}>
              Delete
            </Button>
          )}
          {issued && (
            <Button id="nx-order-void" onClick={() => setEnding("void")}>
              Void…
            </Button>
          )}
        </>
      }
      asideLabel="Total, items and history"
      aside={
        <>
          <section className="nx-balance" aria-label="Total">
            <h2>Total</h2>
            <p>
              <Money amount={total} currency={currency} />
            </p>
            {due_date && (
              <div className="nx-muted">
                {late ? "Late: was due" : "Deliver by"} {formatDate(due_date)}
              </div>
            )}
          </section>
          {(issued || status === "closed") && <Items document={document} lines={lines} />}
          <History id={id} />
        </>
      }
    >
      {locked && !draft && (
        <p className="nx-notice" role="status">
          Only drafts can be edited. Copy this order to make changes.
        </p>
      )}
      <PaperSheet {...paper} />
      {!draft && <Deliveries movements={movements} />}
      <ReceiveDialog
        document={document}
        lines={lines}
        open={receiving}
        onClose={() => setReceiving(false)}
      />
      <EndOrderDialog
        document={document}
        lines={lines}
        received={movements.some((movement) => movement.can_undo)}
        ending={ending}
        deliveries={DELIVERIES_ID}
        onClose={() => setEnding(null)}
      />
    </RecordPage>
  )
}

export function OrderPage() {
  const { id = "" } = useParams()
  const document = useRead(documentQuery(id))
  const lines = useRead(orderLinesQuery(id))
  const movements = useRead(movementsQuery({ document_id: id }))
  if (document === undefined || !lines || !movements) return null
  if (document?.type !== "purchase_order") {
    return <RecordNotFound title="Purchase order not found" list="Purchase orders" path="purchase-orders" />
  }
  return <Order key={id} document={document} lines={lines} movements={movements} />
}
