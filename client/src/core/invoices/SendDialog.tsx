import { readPaymentLink } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog"
import { useEffect, useRef, useState } from "react"
import { sendInvoice, type Sent } from "../../cloud/actions"
import { CloudError } from "../../cloud/api"
import { useStore } from "../../db/hooks"
import { sendDefaultsQuery } from "../../db/repos/cloud"
import type { DocumentDetails } from "../../db/repos/documents"
import { PAYMENT_LINK_PROBLEM } from "../../db/repos/settings"
import { TextField } from "../fields"
import { useRead } from "../read"
import { LinkActions } from "./LinkActions"

const EMAIL_ID = "nx-send-email"
const PAYMENT_ID = "nx-send-payment"
const LINK_ID = "nx-send-link"

type Problems = { email?: string; payment?: string; other?: string }

// What the server names in a problem, put at its field.
function problemsOf(error: unknown): Problems {
  if (error instanceof CloudError && error.problem?.startsWith("client_email")) {
    return { email: "The server didn't accept this email address." }
  }
  if (error instanceof CloudError && error.problem) return { other: `${error.message} (${error.problem})` }
  return { other: error instanceof Error ? error.message : "The invoice couldn't be sent. Try again." }
}

type FormProps = {
  document: DocumentDetails
  start: { email: string; payment_link: string }
  onBusy: (busy: boolean) => void
}

function SendForm({ document, start, onBusy }: FormProps) {
  const store = useStore()
  const [email, setEmail] = useState(start.email)
  const [payment, setPayment] = useState(start.payment_link)
  const [problems, setProblems] = useState<Problems>({})
  const [sending, setSending] = useState(false)
  const [sent, setSent] = useState<Sent | null>(null)
  // State updates too late to stop a second click.
  const busy = useRef(false)

  useEffect(() => {
    if (sent) window.document.getElementById(LINK_ID)?.focus()
  }, [sent])

  const fail = (next: Problems) => {
    setProblems(next)
    const id = next.email ? EMAIL_ID : next.payment ? PAYMENT_ID : null
    if (id) window.document.getElementById(id)?.focus()
  }

  const send = async () => {
    if (busy.current) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return fail({ email: "Enter the client's email address." })
    if (payment.trim() && !readPaymentLink(payment)) {
      return fail({ payment: `The payment link ${PAYMENT_LINK_PROBLEM}.` })
    }
    busy.current = true
    setSending(true)
    onBusy(true)
    setProblems({})
    try {
      setSent(await sendInvoice(store, document.id, email, payment))
    } catch (error) {
      fail(problemsOf(error))
    } finally {
      busy.current = false
      setSending(false)
      onBusy(false)
    }
  }

  if (sent) {
    return (
      <>
        <p role="status">Invoice {document.number} is online.</p>
        {sent.warning && (
          <p className="nx-warning" role="alert">
            {sent.warning}
          </p>
        )}
        <LinkActions document={document} url={sent.url} email={email.trim()} inputId={LINK_ID} />
        <div className="nx-dialog-actions">
          <DialogClose>Done</DialogClose>
        </div>
      </>
    )
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void send()
      }}
    >
      <TextField
        label="Client's email"
        id={EMAIL_ID}
        type="email"
        autoComplete="off"
        error={problems.email}
        value={email}
        onValueChange={setEmail}
      />
      <TextField
        label="Payment link"
        id={PAYMENT_ID}
        type="url"
        autoComplete="off"
        description="Optional. Stripe, Square, PayPal or Venmo. Leave it empty for no Pay button."
        error={problems.payment}
        value={payment}
        onValueChange={setPayment}
      />
      <p className="nx-warning" role="alert">
        {problems.other}
      </p>
      <div className="nx-dialog-actions">
        <DialogClose disabled={sending}>Not yet</DialogClose>
        <Button
          type="submit"
          data-variant="solid"
          disabled={sending}
          data-agent-confirm={`Uploads invoice ${document.number} and makes a link a client can open`}
        >
          {sending ? "Sending…" : "Send"}
        </Button>
      </div>
    </form>
  )
}

function Start(props: Omit<FormProps, "start">) {
  const start = useRead(sendDefaultsQuery(props.document.id))
  return start ? <SendForm {...props} start={start} /> : null
}

export function SendDialog({ document }: { document: DocumentDetails }) {
  const [open, setOpen] = useState(false)
  // Each opening starts the form afresh.
  const [opening, setOpening] = useState(0)
  const busy = useRef(false)

  return (
    <Dialog
      open={open}
      onOpenChange={(next, details) => {
        if (!next && busy.current) return details.cancel()
        if (next) setOpening((count) => count + 1)
        setOpen(next)
      }}
    >
      <DialogTrigger render={<Button />}>Send…</DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="nx-send">
        <DialogTitle>Send invoice {document.number}</DialogTitle>
        <DialogDescription>
          It's put online at a link for your client. No email goes out: you send the link.
        </DialogDescription>
        {opening > 0 && (
          <Start key={opening} document={document} onBusy={(next) => (busy.current = next)} />
        )}
      </DialogContent>
    </Dialog>
  )
}
