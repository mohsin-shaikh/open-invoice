import { Button } from "@ui-sdk/react/button"
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { toast } from "@ui-sdk/react/toast"
import { useState, type ReactNode } from "react"
import { Link } from "react-router"
import { useStore } from "../../db/hooks"
import {
  documentEventsQuery,
  documentQuery,
  recordReminderOpened,
  type DocumentDetails,
} from "../../db/repos/documents"
import { partyQuery } from "../../db/repos/parties"
import { organizationQuery, settingQuery } from "../../db/repos/settings"
import { TextAreaField, TextField } from "../fields"
import { href } from "../modules"
import { today, useRead } from "../read"
import { fillReminder, mailtoHref, MAILTO_LIMIT, reminderValues } from "./text"
import "./reminders.css"

export type ReminderDialogProps = {
  /** Null when closed. */
  invoiceId: string | null
  onClose: () => void
}

export function ReminderDialog({ invoiceId, onClose }: ReminderDialogProps) {
  return invoiceId ? <Ready key={invoiceId} invoiceId={invoiceId} onClose={onClose} /> : null
}

type Start = { to: string; subject: string; message: string }

function Ready({ invoiceId, onClose }: { invoiceId: string; onClose: () => void }) {
  const invoice = useRead(documentQuery(invoiceId))
  const party = useRead(partyQuery(invoice?.party_id ?? ""))
  const organization = useRead(organizationQuery)
  const subject = useRead(settingQuery("reminder_subject"))
  const body = useRead(settingQuery("reminder_body"))
  if (invoice === undefined || party === undefined || !organization) return null
  if (subject === undefined || body === undefined) return null

  if (invoice?.type !== "invoice" || invoice.status !== "issued" || invoice.balance <= 0 || !party) {
    return (
      <Frame description="Only an issued invoice with something left to pay needs one." onClose={onClose}>
        <div className="nx-dialog-actions">
          <DialogClose>Close</DialogClose>
        </div>
      </Frame>
    )
  }

  const contact = party.contacts.find(({ is_primary }) => is_primary)
  const values = reminderValues({
    client: contact?.name.trim() || party.name,
    number: invoice.number!,
    balance: invoice.balance,
    currency: invoice.currency,
    due_date: invoice.due_date,
    business: organization.name,
    today: today(),
  })
  return (
    <Compose
      invoice={invoice}
      start={{
        to: contact?.email?.trim() || party.email?.trim() || "",
        subject: fillReminder(subject, values),
        message: fillReminder(body, values),
      }}
      onClose={onClose}
    />
  )
}

function Frame({
  description,
  onClose,
  children,
}: {
  description: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop />
      <DialogContent className="nx-reminder">
        <DialogTitle>Payment reminder</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  )
}

const when = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" })

type ComposeProps = { invoice: DocumentDetails; start: Start; onClose: () => void }

function Compose({ invoice, start, onClose }: ComposeProps) {
  const store = useStore()
  const events = useRead(documentEventsQuery(invoice.id))
  // Taken once, so a change elsewhere can't replace what's being written.
  const [noAddress] = useState(!start.to)
  const [{ to, subject, message }, setValues] = useState(start)
  const [copied, setCopied] = useState("")
  const set = (key: keyof Start) => (value: string) => {
    setValues((current) => ({ ...current, [key]: value }))
    setCopied("")
  }

  const link = mailtoHref(to, subject, message)
  const tooLong = link.length > MAILTO_LIMIT
  const opened = events?.findLast((event) => event.type === "reminder_opened")

  const record = () =>
    store
      .write((db, actor) => recordReminderOpened(db, invoice.id, actor))
      .catch((error: unknown) => {
        console.error(error)
        toast("Couldn't note that the reminder was opened")
      })

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${subject}\n\n${message}`)
      setCopied("Copied the subject and message.")
    } catch {
      setCopied("Couldn't copy. Select the text and copy it yourself.")
    }
  }

  return (
    <Frame description={`For invoice ${invoice.number}. You send it from your own mail.`} onClose={onClose}>
      <TextField
        label="To"
        type="email"
        multiple
        autoComplete="off"
        description={noAddress ? "This client has no email address. Type one here." : undefined}
        value={to}
        onValueChange={set("to")}
      />
      <TextField label="Subject" value={subject} onValueChange={set("subject")} />
      <TextAreaField label="Message" rows={8} value={message} onValueChange={set("message")} />
      <p>
        Attach the PDF yourself:{" "}
        <Link to={href(`invoices/${invoice.id}/print`)} onClick={onClose}>
          save invoice {invoice.number} as PDF
        </Link>
        .
      </p>
      {opened && (
        <p className="nx-muted">Last opened {when.format(new Date(opened.created_at))}.</p>
      )}
      {tooLong && (
        <p role="alert">
          This message is too long to open in a mail app. Use Copy, then paste it into your mail.
        </p>
      )}
      <p role="status">{copied}</p>
      <div className="nx-dialog-actions">
        <DialogClose>Close</DialogClose>
        <Button onClick={() => void copy()}>Copy</Button>
        {tooLong ? (
          <Button data-variant="solid" disabled>
            Open in mail app
          </Button>
        ) : (
          <a data-slot="button" data-variant="solid" href={link} onClick={() => void record()}>
            Open in mail app
          </a>
        )}
      </div>
    </Frame>
  )
}
