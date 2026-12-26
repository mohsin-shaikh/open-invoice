import { formatDay, formatMoney, readPaymentLink, type PublicInvoiceAnswer } from "@open-invoice/shared"
import { useEffect, useMemo, useRef, useState } from "react"
import { fromSentInvoice } from "../core/paper/fromSentInvoice.ts"
import { PaperSheet } from "../core/paper/PaperSheet.tsx"
import { loadInvoice, tokenIn, type Loaded } from "./answer.ts"
import { useViewed } from "./viewed.ts"

// A load this quick shows nothing on the way.
const LOADING_AFTER = 400

const PROVIDERS = [
  ["stripe.com", "Stripe"],
  ["square.link", "Square"],
  ["square.site", "Square"],
  ["paypal.", "PayPal"],
  ["venmo.com", "Venmo"],
]

const providerOf = (link: string) => {
  const host = new URL(link).hostname
  return PROVIDERS.find(([part]) => host.includes(part))?.[1] ?? host
}

function titleOf({ invoice }: PublicInvoiceAnswer) {
  const business = invoice.organization_snapshot.name.trim()
  return business ? `Invoice ${invoice.number} from ${business}` : `Invoice ${invoice.number}`
}

function statusOf({ invoice, status, due }: PublicInvoiceAnswer) {
  if (status === "void") return "This invoice is void. There's nothing to pay."
  if (!due) return "Nothing is due on this invoice."
  return `${formatMoney(due, invoice.currency)} due`
}

type State = Loaded | { kind: "loading"; slow: boolean }

function useInvoice(token: string | null) {
  const [state, setState] = useState<State>(token ? { kind: "loading", slow: false } : { kind: "unavailable" })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!token) return
    let current = true
    const timer = window.setTimeout(() => setState({ kind: "loading", slow: true }), LOADING_AFTER)
    void loadInvoice(token).then((loaded) => {
      if (!current) return
      window.clearTimeout(timer)
      setState(loaded)
    })
    return () => {
      current = false
      window.clearTimeout(timer)
    }
  }, [token, attempt])

  const retry = () => {
    setState({ kind: "loading", slow: false })
    setAttempt((n) => n + 1)
  }
  return { state, retry }
}

function Actions({ answer }: { answer: PublicInvoiceAnswer }) {
  const { invoice, status, due } = answer
  // Checked again here, since this is what the client clicks.
  const link = status === "open" && due ? readPaymentLink(answer.payment_link) : null
  const provider = link && providerOf(link)
  return (
    <>
      <div className="page-actions">
        {link && (
          <a className="page-button page-pay" href={link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer">
            Pay with {provider}
          </a>
        )}
        <button type="button" className="page-button" onClick={() => window.print()}>
          Print
        </button>
      </div>
      {link && (
        <p className="page-hint">
          {provider} opens in a new tab. If it asks, enter the amount, <strong>{formatMoney(due, invoice.currency)}</strong>,
          and the invoice number, <strong>{invoice.number}</strong>.
        </p>
      )}
    </>
  )
}

export function InvoicePage() {
  const token = tokenIn(location.pathname)
  const { state, retry } = useInvoice(token)
  const heading = useRef<HTMLHeadingElement>(null)
  const answer = state.kind === "ready" ? state.answer : null
  useViewed(answer && token)
  const paper = useMemo(() => answer && fromSentInvoice(answer.invoice), [answer])

  const { title, status } = {
    loading: { title: "Invoice", status: state.kind === "loading" && state.slow ? "Loading the invoice…" : "" },
    ready: { title: answer && titleOf(answer), status: answer && statusOf(answer) },
    unavailable: {
      title: "Invoice not available",
      status: "This invoice isn't available. Ask the business that sent it for a new link.",
    },
    unreachable: {
      title: "Can't load the invoice",
      status: "The server can't be reached. Check your connection, then try again.",
    },
  }[state.kind]

  useEffect(() => {
    document.title = title!
  }, [title])

  const void_ = answer?.status === "void"
  return (
    <main className="page">
      {/* The heading and the status stay in place from the start, so a change to them is read out. */}
      <header className="page-summary" data-quiet={(state.kind === "loading" && !state.slow) || undefined}>
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <p role="status" className="page-status" data-state={state.kind} data-due={(!void_ && answer?.due) || undefined}>
          {status}
        </p>
        {answer && !void_ && answer.due > 0 && answer.invoice.due_date && (
          <p className="page-hint">Due date: {formatDay(answer.invoice.due_date)}</p>
        )}
        {answer && <Actions answer={answer} />}
        {state.kind === "unreachable" && (
          <div className="page-actions">
            <button
              type="button"
              className="page-button page-pay"
              onClick={() => {
                // The button goes away, so the focus moves to what says how it went.
                heading.current!.focus()
                retry()
              }}
            >
              Try again
            </button>
          </div>
        )}
      </header>
      {answer && paper && (
        <div className="page-paper">
          <PaperSheet
            {...paper}
            document={void_ ? { ...paper.document, status: "void", state: "void" } : paper.document}
            settled={void_ ? undefined : answer.invoice.total - answer.due}
          />
        </div>
      )}
    </main>
  )
}
