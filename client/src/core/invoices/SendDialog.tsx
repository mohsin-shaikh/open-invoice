import { readPaymentLink } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { useEffect, useRef, useState } from "react"
import { emailInvoice, sendInvoice, type Emailed, type Sent } from "../../cloud/actions"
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

const UPLOADING = "Putting the invoice online…"
const EMAILING = "Emailing it. This can take 20 seconds or more."

// The button that asks again, by how the last try went.
function againLabel(email: Emailed | null) {
  if (email?.status === "sent") return null
  if (email?.status !== "unsure") return "Try email again"
  return email.again ? "Check again" : "Email again"
}

function SendForm({ document, start, onBusy }: FormProps) {
  const store = useStore()
  const [email, setEmail] = useState(start.email)
  const [payment, setPayment] = useState(start.payment_link)
  const [emailIt, setEmailIt] = useState(true)
  const [problems, setProblems] = useState<Problems>({})
  const [progress, setProgress] = useState("")
  const [sent, setSent] = useState<Sent | null>(null)
  // Null until the server has said, or when no email was asked for.
  const [emailed, setEmailed] = useState<Emailed | null>(null)
  // State updates too late to stop a second click.
  const busy = useRef(false)
  // Kept until the server says for certain how it went, so a lost reply never emails twice.
  const emailId = useRef<string>(null)

  const url = sent?.url
  useEffect(() => {
    if (url) window.document.getElementById(LINK_ID)?.focus()
  }, [url])

  const replyTo = document.organization_snapshot?.email?.trim()
  const business = document.organization_snapshot?.name?.trim()
  const sender = business ? `${business} via Open Invoice` : "Open Invoice"
  const working = progress !== ""

  const fail = (next: Problems) => {
    setProblems(next)
    const id = next.email ? EMAIL_ID : next.payment ? PAYMENT_ID : null
    if (id) window.document.getElementById(id)?.focus()
  }

  // Holds the dialog open and takes no second press while it runs.
  const hold = async (run: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    onBusy(true)
    try {
      await run()
    } finally {
      busy.current = false
      onBusy(false)
      setProgress("")
    }
  }

  const askForEmail = async () => {
    setProgress(EMAILING)
    emailId.current ??= crypto.randomUUID()
    let result: Emailed
    try {
      result = await emailInvoice(store, document.id, emailId.current)
    } catch (error) {
      const message = error instanceof Error ? error.message : "The email couldn't be sent. Try again."
      result = { status: "failed", message }
    }
    if (!(result.status === "unsure" && result.again)) emailId.current = null
    // What's due has been told again by now.
    if (result.status === "sent") setSent((last) => last && { ...last, warning: null })
    setEmailed(result)
  }

  const send = () => {
    if (busy.current) return
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return fail({ email: "Enter the client's email address." })
    if (payment.trim() && !readPaymentLink(payment)) {
      return fail({ payment: `The payment link ${PAYMENT_LINK_PROBLEM}.` })
    }
    void hold(async () => {
      setProgress(UPLOADING)
      setProblems({})
      let done: Sent
      try {
        done = await sendInvoice(store, document.id, email, payment)
      } catch (error) {
        return fail(problemsOf(error))
      }
      setSent(done)
      if (!emailIt) return
      // With what's due not told, the PDF could show the wrong amount.
      if (done.warning) setEmailed({ status: "failed", message: "Nothing was emailed." })
      else await askForEmail()
    })
  }

  if (sent) {
    const again = emailIt && !working ? againLabel(emailed) : null
    return (
      <>
        <p role="status">Invoice {document.number} is online.</p>
        {sent.warning && (
          <p className="nx-warning" role="alert">
            {sent.warning}
          </p>
        )}
        <p role="status" className={!working && emailed && emailed.status !== "sent" ? "nx-warning" : undefined}>
          {working ? progress : emailed?.message}
        </p>
        <LinkActions document={document} url={sent.url} email={email.trim()} inputId={LINK_ID} />
        <div className="nx-dialog-actions">
          {again && (
            <Button
              data-agent-confirm={`Emails invoice ${document.number} to ${email.trim()}`}
              onClick={() => void hold(askForEmail)}
            >
              {again}
            </Button>
          )}
          <DialogClose disabled={working}>Done</DialogClose>
        </div>
      </>
    )
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        send()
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
      <Field className="nx-check">
        <Checkbox checked={emailIt} disabled={working} onCheckedChange={(next) => setEmailIt(next === true)}>
          <CheckboxIndicator />
        </Checkbox>
        <FieldLabel>Email it to the client</FieldLabel>
        <FieldDescription>
          {emailIt
            ? `From “${sender}”, with a PDF. Replies go to ${replyTo || "the address you signed in with"}.`
            : "Nothing is emailed: you get the link to send yourself."}
        </FieldDescription>
      </Field>
      <p className="nx-status" role="status">
        {progress}
      </p>
      <p className="nx-warning" role="alert">
        {problems.other}
      </p>
      <div className="nx-dialog-actions">
        <DialogClose disabled={working}>Not yet</DialogClose>
        <Button
          type="submit"
          data-variant="solid"
          disabled={working}
          data-agent-confirm={
            emailIt
              ? `Uploads invoice ${document.number} and emails its link and a PDF to ${email.trim()}`
              : `Uploads invoice ${document.number} and makes a link a client can open`
          }
        >
          {working ? "Sending…" : "Send"}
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
          It's put online at a link for your client.
        </DialogDescription>
        {opening > 0 && (
          <Start key={opening} document={document} onBusy={(next) => (busy.current = next)} />
        )}
      </DialogContent>
    </Dialog>
  )
}
