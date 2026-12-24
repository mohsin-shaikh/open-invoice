import { formatMoney } from "@open-invoice/shared"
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
import { billedWorkQuery } from "../../db/repos/billing"
import {
  documentQuery,
  documentsQuery,
  voidDocument,
  type DocumentDetails,
} from "../../db/repos/documents"
import { documentCreditsQuery, documentPaymentsQuery } from "../../db/repos/payments"
import { href } from "../modules"
import { formatDate, useRead } from "../read"
import { countsText, workOf } from "./billedText"
import { useMovedStock } from "./useMovedStock"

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
  const payments = useRead(documentPaymentsQuery(document.id))
  const credits = useRead(documentCreditsQuery(document.id))
  const notes = useRead(documentsQuery({ type: "credit_note", sourceId: document.id }))
  const work = useRead(billedWorkQuery(workOf(document.lines)))
  const moved = useMovedStock(document.id)
  if (!payments || !credits || !notes || !work) return null
  const freed = countsText(work)

  const name = document.number ?? "this invoice"
  const { currency } = document
  const paid = payments.filter(
    (payment) => payment.kind === "payment" && !payment.reversed && payment.applied > 0,
  )
  const issued = notes.filter((note) => note.status === "issued")
  const blocked = paid.length + credits.length + issued.length > 0

  const confirm = () =>
    store
      .write((db, actor) => voidDocument(db, document.id, actor))
      .then(
        () => toast(freed ? `Voided ${name}. Its work is unbilled again` : `Voided ${name}`),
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
            ? "These are in the way:"
            : `It stays in your records marked void, and nothing more is owed on it.${
                freed ? ` What it bills becomes unbilled again: ${freed}.` : ""
              }${
                moved ? " Its goods go back into stock." : ""
              } This can't be undone.`}
        </AlertDialogDescription>
        {blocked && (
          <>
            <ul className="nx-issue-problems">
              {paid.map((payment) => (
                <li key={payment.id}>
                  {formatMoney(payment.applied, currency)} from the{" "}
                  <Link to={href(`payments/${payment.id}`)} onClick={onClose}>
                    payment of {formatDate(payment.paid_on)}
                  </Link>
                </li>
              ))}
              {credits.map((credit) => (
                <li key={credit.document_id}>
                  {formatMoney(credit.amount, currency)} of credit applied from{" "}
                  <Link to={href(`credit-notes/${credit.document_id}`)} onClick={onClose}>
                    {credit.number}
                  </Link>
                </li>
              ))}
              {issued.map((note) => (
                <li key={note.id}>
                  <Link to={href(`credit-notes/${note.id}`)} onClick={onClose}>
                    Credit note {note.number}
                  </Link>{" "}
                  was issued from it
                </li>
              ))}
            </ul>
            {paid.length > 0 && (
              <p>
                Take a payment off to keep it as the client's credit, or reverse it if the money
                never arrived.
              </p>
            )}
            {credits.length > 0 && <p>Take applied credit off.</p>}
            {issued.length > 0 && <p>Void the credit note too.</p>}
          </>
        )}
        <div className="nx-dialog-actions">
          <AlertDialogClose>{blocked ? "Close" : "Keep it"}</AlertDialogClose>
          {paid.length + credits.length > 0 && linkToPayments && (
            <Link to={href(`invoices/${document.id}`)}>See payments</Link>
          )}
          {!blocked && (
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
