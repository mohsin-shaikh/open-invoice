import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { Link } from "react-router"
import { useStore } from "../../db/hooks"
import {
  declineQuote,
  voidDocument,
  type DocumentDetails,
  type DocumentListItem,
} from "../../db/repos/documents"
import { href } from "../../core/modules"

export type Ending = "decline" | "void"

const ENDINGS = {
  decline: {
    run: declineQuote,
    done: "Declined",
    verb: "decline",
    past: "declined",
    text: "It stays in your records marked declined. This can't be undone; copy it to quote again.",
    button: "Decline quote",
  },
  void: {
    run: voidDocument,
    done: "Voided",
    verb: "void",
    past: "voided",
    text: "It stays in your records marked void. This can't be undone.",
    button: "Void quote",
  },
}

/** Asks before a quote is declined or voided, and says which invoices are in the way. */
export function EndQuoteDialog({
  document: quote,
  invoices,
  ending,
  onClose,
}: {
  document: DocumentDetails
  invoices: readonly DocumentListItem[]
  /** Null when closed. */
  ending: Ending | null
  onClose: () => void
}) {
  const store = useStore()
  const done = useRef(false)
  // Kept while the dialog closes, so it doesn't empty as it goes.
  const [last, setLast] = useState<Ending>("void")
  if (ending && ending !== last) setLast(ending)
  const shown = ENDINGS[ending ?? last]
  const name = quote.number!
  const blocking = invoices.filter((invoice) => invoice.status !== "void")
  const blocked = blocking.length > 0

  const confirm = () => {
    done.current = true
    void store
      .write((db, actor) => shown.run(db, quote.id, actor))
      .then(
        () => toast(`${shown.done} ${name}`),
        (error: unknown) => {
          console.error(error)
          toast(`Couldn't ${shown.verb} ${name}`)
        },
      )
  }

  return (
    <AlertDialog
      open={ending !== null}
      onOpenChange={(open, details) => {
        if (open) return
        if (details.returnValue === "end") confirm()
        onClose()
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        finalFocus={() => {
          const acted = done.current
          done.current = false
          // The button that asked goes once it's done.
          const opener = !acted && document.getElementById(`nx-quote-${ending ?? last}`)
          return opener || document.querySelector<HTMLElement>("h1")
        }}
      >
        <AlertDialogTitle>
          {blocked ? `${name} can't be ${shown.past} yet` : `${capital(shown.verb)} ${name}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {blocked ? "These invoices were made from it:" : shown.text}
        </AlertDialogDescription>
        {blocked && (
          <ul className="nx-issue-problems">
            {blocking.map((invoice) => (
              <li key={invoice.id}>
                <Link to={href(`invoices/${invoice.id}`)}>
                  {invoice.number ?? "Draft invoice"}
                </Link>
                : {invoice.status === "draft" ? "delete the draft first" : "void it first"}
              </li>
            ))}
          </ul>
        )}
        <div className="nx-dialog-actions">
          <AlertDialogClose>{blocked ? "Close" : "Keep it"}</AlertDialogClose>
          {!blocked && (
            <AlertDialogClose value="end" data-agent-confirm={`${capital(shown.verb)}s ${name} for good`}>
              {shown.button}
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const capital = (word: string) => word.charAt(0).toUpperCase() + word.slice(1)
