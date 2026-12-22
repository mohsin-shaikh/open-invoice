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
import { useMovedStock } from "../invoices/useMovedStock"
import { href } from "../modules"
import { useRead } from "../read"

/** What has to be undone first. A credit note's `credited` is what's applied, `paid` refunded. */
function inTheWay({ credited, paid }: DocumentDetails) {
  if (credited && paid) {
    return "Some of it is applied and some was refunded. Take it off its invoices and reverse its refunds, then void it."
  }
  if (credited) return "Some of it is applied. Take it off its invoices, then void it."
  if (paid) return "Some of it was refunded. Reverse the refunds, then void it."
}

function Question({
  document,
  linkToPage,
  onClose,
}: {
  document: DocumentDetails
  linkToPage: boolean
  onClose: () => void
}) {
  const store = useStore()
  const used = inTheWay(document)
  const moved = useMovedStock(document.id)
  const name = document.number ?? "this credit note"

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
        <AlertDialogTitle>{used ? `${name} has been used` : `Void ${name}?`}</AlertDialogTitle>
        <AlertDialogDescription>
          {used ??
            `It stays in your records marked void, and its credit is gone.${
              moved ? " The goods it put back are taken out of stock again." : ""
            } This can't be undone.`}
        </AlertDialogDescription>
        <div className="nx-dialog-actions">
          <AlertDialogClose>{used ? "Close" : "Keep it"}</AlertDialogClose>
          {used && linkToPage && (
            <Link to={href(`credit-notes/${document.id}`)}>See where it went</Link>
          )}
          {!used && (
            <AlertDialogClose value="void" data-agent-confirm={`Voids ${name} for good`}>
              Void credit note
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** Asks before voiding, and says what's in the way when some of the credit has been used. */
export function VoidCreditDialog({
  id,
  linkToPage = false,
  onClose,
}: {
  id: string | null
  linkToPage?: boolean
  onClose: () => void
}) {
  return id ? <Ready key={id} {...{ id, linkToPage, onClose }} /> : null
}

function Ready(props: { id: string; linkToPage: boolean; onClose: () => void }) {
  const document = useRead(documentQuery(props.id))
  return document ? <Question {...props} document={document} /> : null
}
