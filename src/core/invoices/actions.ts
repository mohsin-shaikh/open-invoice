import { toast } from "@ui-sdk/react/toast"
import { useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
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

/** What the list and an invoice's page both do. Each says so itself when it can't. */
export function useInvoiceActions() {
  const store = useStore()
  const navigate = useNavigate()
  const failed = (what: string) => (error: unknown) => {
    console.error(error)
    toast(`Couldn't ${what}`)
    return false
  }

  return {
    copy: (id: string) =>
      store
        .write((db, actor) => copyDocument(db, id, today(), actor))
        .then((copy) => {
          toast("Copied to a new draft")
          void navigate(href(`invoices/${copy}/edit`))
          return true
        }, failed("copy the invoice")),

    remove: (id: string) =>
      store
        .write((db, actor) => {
          const draft = draftOf(getDocument(db, id)!)
          deleteDraft(db, id, actor)
          return draft
        })
        .then((draft) => {
          undoToast("Deleted the draft", () =>
            store.write((db, actor) => restoreDraft(db, draft, actor)),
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
