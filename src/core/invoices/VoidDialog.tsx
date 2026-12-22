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
import { useStore } from "../../db/hooks"
import { documentQuery, voidDocument, type DocumentDetails } from "../../db/repos/documents"
import { href } from "../modules"
import { useRead } from "../read"

function Question({
  document,
  linkToPayments,
  onClose,
}: {
  document: DocumentDetails
  linkToPayments: boolean
  onClose: () => void
}) {
  const store = useStore()
  const paid = document.paid !== 0 || document.credited !== 0
  const name = document.number ?? "this invoice"

  const confirm = () =>
    store
      .write((db, actor) => voidDocument(db, document.id, actor))
      .then(
        () => toast(`Voided ${name}`),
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
        <AlertDialogTitle>{paid ? `${name} has payments` : `Void ${name}?`}</AlertDialogTitle>
        <AlertDialogDescription>
          {paid
            ? "Reverse its payments first, then you can void it."
            : "It stays in your records marked void, and nothing more is owed on it. This can't be undone."}
        </AlertDialogDescription>
        <div className="nx-dialog-actions">
          <AlertDialogClose>{paid ? "Close" : "Keep it"}</AlertDialogClose>
          {paid && linkToPayments && (
            <Link to={href(`invoices/${document.id}`)}>See payments</Link>
          )}
          {!paid && (
            <AlertDialogClose value="void" data-agent-confirm={`Voids ${name} for good`}>
              Void invoice
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Asks before voiding, and says what's in the way when money has been taken against it. */
export function VoidDialog({
  id,
  linkToPayments = false,
  onClose,
}: {
  id: string | null
  linkToPayments?: boolean
  onClose: () => void
}) {
  return id ? <Ready key={id} {...{ id, linkToPayments, onClose }} /> : null
}

function Ready(props: { id: string; linkToPayments: boolean; onClose: () => void }) {
  const document = useRead(documentQuery(props.id))
  return document ? <Question {...props} document={document} /> : null
}
