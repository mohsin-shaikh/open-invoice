import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { toast } from "@ui-sdk/react/toast"
import { Link } from "react-router"
import { useStore } from "../../../db/hooks"
import {
  documentQuery,
  documentsQuery,
  type DocumentDetails,
} from "../../../db/repos/documents"
import { voidReceipt } from "../../../db/repos/sales"
import { useMovedStock } from "../../../core/invoices/useMovedStock"
import { href } from "../../../core/modules"
import { useRead } from "../../../core/read"

function Question({ document, onClose }: { document: DocumentDetails; onClose: () => void }) {
  const store = useStore()
  const notes = useRead(documentsQuery({ type: "credit_note", sourceId: document.id }))
  const moved = useMovedStock(document.id)
  if (!notes) return null
  const name = document.number ?? "this receipt"
  const issued = notes.filter((note) => note.status === "issued")
  const blocked = issued.length > 0

  const confirm = () =>
    store
      .write((db, actor) => voidReceipt(db, document.id, actor))
      .then(
        () => {
          toast(`Voided ${name}`)
          // The button that asked goes with the state.
          const focused = window.document.activeElement
          if (!focused || focused === window.document.body) {
            window.document.querySelector("h1")?.focus()
          }
        },
        (error: unknown) => {
          console.error(error)
          toast(`Couldn't void ${name}`)
        },
      )

  return (
    <AlertDialog
      open
      onOpenChange={(open, details) => {
        if (open) return
        if (details.returnValue === "void") void confirm()
        onClose()
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>
          {blocked ? `${name} can't be voided yet` : `Void ${name}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {blocked
            ? "Goods have come back on it. Void the credit note first:"
            : `It stays in your records marked void.${
                document.paid ? " Its payment is reversed." : ""
              }${moved ? " Its goods go back into stock." : ""} This can't be undone.`}
        </AlertDialogDescription>
        {blocked && (
          <ul className="nx-issue-problems">
            {issued.map((note) => (
              <li key={note.id}>
                <Link to={href(`credit-notes/${note.id}`)} onClick={onClose}>
                  Credit note {note.number}
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="nx-dialog-actions">
          <AlertDialogClose>{blocked ? "Close" : "Keep it"}</AlertDialogClose>
          {!blocked && (
            <AlertDialogClose value="void" data-agent-confirm={`Voids ${name} for good`}>
              Void receipt
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function Ready({ id, onClose }: { id: string; onClose: () => void }) {
  const document = useRead(documentQuery(id))
  return document ? <Question document={document} onClose={onClose} /> : null
}

/** Asks before voiding, and says what a credit note has in the way. */
export function VoidReceiptDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
  return id ? <Ready key={id} id={id} onClose={onClose} /> : null
}
