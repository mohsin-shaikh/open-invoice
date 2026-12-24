import { minorToDecimal, type DocumentType } from "@open-invoice/shared"
import { toast } from "@ui-sdk/react/toast"
import { useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import {
  copyDocument,
  deleteDraft,
  draftOf,
  getDocument,
  restoreDraft,
} from "../../db/repos/documents"
import { recordPayment } from "../../db/repos/payments"
import { undoToast } from "../fields"
import { href } from "../modules"
import { today } from "../read"
import { kindOf } from "./kinds"

/** What an assistant's "Mark paid" asks the person. */
export const markPaidConfirm = (number: string, balance: number, currency: string) =>
  `Records a payment of ${minorToDecimal(balance, currency)} ${currency} on ${number}, marking it paid`

/** What a list and a document's page both do. Each says so itself when it can't. */
export function useInvoiceActions() {
  const store = useStore()
  const navigate = useNavigate()
  const failed = (what: string) => (error: unknown) => {
    console.error(error)
    toast(`Couldn't ${what}`)
    return false
  }

  return {
    copy: (id: string, type: DocumentType = "invoice") =>
      store
        .write((db, actor) => copyDocument(db, id, today(), actor))
        .then((copy) => {
          toast("Copied to a new draft")
          void navigate(href(`${kindOf(type).path}/${copy}/edit`))
          return true
        }, failed(`copy the ${kindOf(type).noun}`)),

    remove: (id: string) =>
      store
        .write((db, actor) => {
          const draft = draftOf(getDocument(db, id)!)
          deleteDraft(db, id, actor)
          return draft
        })
        .then((draft) => {
          const billed = draft.lines.some((line) => line.billed)
          const deleted = "Deleted the draft"
          undoToast(billed ? `${deleted}. Its work is unbilled again` : deleted, () =>
            store
              .write((db, actor) => restoreDraft(db, draft, actor))
              .catch((error: unknown) => {
                const taken =
                  billed &&
                  error instanceof ValidationError &&
                  error.problems.some(({ field }) => field === "lines")
                if (!taken) throw error
                toast(
                  "The draft can't be brought back: some of its time or expenses has been billed or changed since",
                )
              }),
          )
          return true
        }, failed("delete the draft")),

    markPaid: (id: string) =>
      store
        .write((db, actor) => {
          const { balance, number } = getDocument(db, id)!
          const payment = { document_id: id, amount: balance, paid_on: today(), method: null }
          recordPayment(db, payment, actor)
          return number
        })
        .then((number) => {
          toast(`Marked ${number} paid`)
          return true
        }, failed("mark it paid")),
  }
}
