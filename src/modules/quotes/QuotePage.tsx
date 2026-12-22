import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { Link, useLocation, useNavigate, useParams } from "react-router"
import { useStore } from "../../db/hooks"
import { acceptQuote, documentQuery, type DocumentDetails } from "../../db/repos/documents"
import { quoteProgressQuery, type QuoteProgress } from "../../db/repos/quotes"
import { documentState } from "../../core/documentStates"
import { useInvoiceActions } from "../../core/invoices/actions"
import { History } from "../../core/invoices/History"
import { usePaper } from "../../core/invoices/paperHooks"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { PaperSheet } from "../../core/paper"
import { formatDate, useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { RecordPage } from "../../core/RecordPage"
import { StatusBadge } from "../../core/StatusBadge"
import { EndQuoteDialog, type Ending } from "./EndQuoteDialog"
import { InvoiceQuoteDialog } from "./InvoiceQuoteDialog"

function Invoicing({
  progress,
  currency,
  open,
}: {
  progress: QuoteProgress
  currency: string
  /** Whether more can still be invoiced. */
  open: boolean
}) {
  const amounts: [string, number][] = [
    ["Invoiced", progress.invoiced],
    ["In draft invoices", progress.drafted],
    ...(open ? [["Left to invoice", progress.left] as [string, number]] : []),
  ]
  return (
    <section className="nx-quote-invoicing" aria-labelledby="nx-invoicing-title">
      <h2 id="nx-invoicing-title">Invoicing</h2>
      <p className="nx-muted">Before tax.</p>
      <dl className="nx-issue-facts">
        {amounts.map(([term, amount]) => (
          <div key={term}>
            <dt>{term}</dt>
            <dd>
              <Money amount={amount} currency={currency} />
            </dd>
          </div>
        ))}
      </dl>
      {progress.invoices.length > 0 && (
        <ul className="nx-money-list" aria-label="Invoices from this quote">
          {progress.invoices.map((invoice) => (
            <li key={invoice.id}>
              <span>
                <Link to={href(`invoices/${invoice.id}`)}>
                  {invoice.number ?? "Draft invoice"}
                </Link>{" "}
                <StatusBadge {...documentState(invoice.state)} />
              </span>
              <Money amount={invoice.total} currency={invoice.currency} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Quote({ document, progress }: { document: DocumentDetails; progress: QuoteProgress }) {
  const store = useStore()
  const navigate = useNavigate()
  const locked = Boolean(useLocation().state?.locked)
  const actions = useInvoiceActions()
  const { ready: _, ...paper } = usePaper(document)
  const [ending, setEnding] = useState<Ending | null>(null)
  const [invoicing, setInvoicing] = useState(false)
  const accepting = useRef(false)
  const { id, status, number, state, total, currency, expires_on } = document
  const draft = status === "draft"
  const open = status === "issued" || status === "accepted"
  // A quote for nothing has nothing "left", but can still be invoiced once.
  const invoiceable =
    open &&
    (progress.left > 0 ||
      (progress.net === 0 && progress.invoices.every((invoice) => invoice.status === "void")))

  const accept = async () => {
    if (accepting.current) return
    accepting.current = true
    try {
      await store.write((db, actor) => acceptQuote(db, id, actor))
      toast(`Accepted ${number}`)
      // The button goes with the state.
      window.document.querySelector("h1")?.focus()
    } catch (error) {
      console.error(error)
      toast(`Couldn't accept ${number}`)
      accepting.current = false
    }
  }

  const remove = async () => {
    if (await actions.remove(id)) void navigate(href("quotes"))
  }

  return (
    <RecordPage
      title={number ? `Quote ${number}` : "Draft quote"}
      status={<StatusBadge {...documentState(state)} />}
      actions={
        <>
          {draft && (
            <>
              <Button data-variant="solid" render={<Link to={href(`quotes/${id}/edit?issue`)} />}>
                Issue…
              </Button>
              <Button render={<Link to={href(`quotes/${id}/edit`)} />}>Edit</Button>
            </>
          )}
          {invoiceable && (
            <Button data-variant="solid" onClick={() => setInvoicing(true)}>
              Create invoice…
            </Button>
          )}
          {status === "issued" && (
            <>
              <Button
                data-agent-confirm={`Marks ${number} accepted, which can't be undone`}
                onClick={() => void accept()}
              >
                Accept
              </Button>
              <Button id="nx-quote-decline" onClick={() => setEnding("decline")}>
                Decline…
              </Button>
            </>
          )}
          <Button render={<Link to={href(`quotes/${id}/print`)} />}>Print / Save PDF</Button>
          <Button onClick={() => void actions.copy(id, "quote")}>Copy</Button>
          {draft && (
            <Button data-agent-confirm="Deletes this draft" onClick={() => void remove()}>
              Delete
            </Button>
          )}
          {open && (
            <Button id="nx-quote-void" onClick={() => setEnding("void")}>
              Void…
            </Button>
          )}
        </>
      }
      asideLabel="Total, invoicing and history"
      aside={
        <>
          <section className="nx-balance" aria-label="Total">
            <h2>Total</h2>
            <p>
              <Money amount={total} currency={currency} />
            </p>
            {expires_on && <div className="nx-muted">Valid until {formatDate(expires_on)}</div>}
          </section>
          {(open || progress.invoices.length > 0) && (
            <Invoicing progress={progress} currency={currency} open={open} />
          )}
          <History id={id} />
        </>
      }
    >
      {locked && !draft && (
        <p className="nx-notice" role="status">
          Only drafts can be edited. Copy this quote to make changes.
        </p>
      )}
      <PaperSheet {...paper} />
      <EndQuoteDialog
        document={document}
        invoices={progress.invoices}
        ending={ending}
        onClose={() => setEnding(null)}
      />
      <InvoiceQuoteDialog
        document={document}
        progress={progress}
        open={invoicing}
        onClose={() => setInvoicing(false)}
      />
    </RecordPage>
  )
}

export function QuotePage() {
  const { id = "" } = useParams()
  const document = useRead(documentQuery(id))
  const progress = useRead(quoteProgressQuery(id))
  if (document === undefined || progress === undefined) return null
  if (document?.type !== "quote" || !progress) {
    return <RecordNotFound title="Quote not found" list="Quotes" path="quotes" />
  }
  return <Quote key={id} document={document} progress={progress} />
}
