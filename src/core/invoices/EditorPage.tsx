import type { DocumentType } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, Navigate, useParams, useSearchParams } from "react-router"
import {
  creditable,
  draftOf,
  getDocument,
  newCreditNote,
  newInvoice,
  type DocumentDraft,
} from "../../db/repos/documents"
import { newPurchaseOrder } from "../../db/repos/purchases"
import { newQuote } from "../../db/repos/quotes"
import { newReceipt } from "../../db/repos/sales"
import type { Query } from "../../db/store"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"
import { today, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { Editor } from "./Editor"
import { kindOf } from "./kinds"

type Start =
  | { kind: "edit"; draft: DocumentDraft; created: boolean }
  | { kind: "missing" }
  | { kind: "locked"; id: string }
  | { kind: "blocked"; title: string; message: string; path: string; action: string }

const existing = (type: DocumentType, id: string): Query<Start> => ({
  key: `editor:${type}:${id}`,
  areas: [],
  read: (db) => {
    const found = getDocument(db, id)
    if (!found || found.type !== type) return { kind: "missing" }
    if (found.status !== "draft") return { kind: "locked", id }
    return { kind: "edit", draft: draftOf(found), created: true }
  },
})

const started = (draft: DocumentDraft): Start => ({
  kind: "edit",
  draft: { ...draft, id: crypto.randomUUID() },
  created: false,
})

const newInvoiceStart = (client: string | null, session: number): Query<Start> => ({
  key: `editor:new:${client ?? ""}:${session}`,
  areas: [],
  read: (db) => started(newInvoice(db, { party_id: client, today: today() })),
})

const newQuoteStart = (client: string | null, session: number): Query<Start> => ({
  key: `editor:quote:${client ?? ""}:${session}`,
  areas: [],
  read: (db) => started(newQuote(db, { party_id: client, today: today() })),
})

const newReceiptStart = (client: string | null, session: number): Query<Start> => ({
  key: `editor:receipt:${client ?? ""}:${session}`,
  areas: [],
  read: (db) => started(newReceipt(db, { party_id: client, today: today() })),
})

// The items are the ones to order, such as what's low.
const newOrderStart = (
  supplier: string | null,
  session: number,
  params: URLSearchParams,
): Query<Start> => {
  const items = params.get("items")?.split(",").filter(Boolean) ?? []
  return {
    key: `editor:order:${supplier ?? ""}:${items.join()}:${session}`,
    areas: [],
    read: (db) =>
      started(newPurchaseOrder(db, { party_id: supplier, item_ids: items, today: today() })),
  }
}

const newCreditStart = (
  invoiceId: string | null,
  session: number,
  params: URLSearchParams,
): Query<Start> => {
  const receiptId = params.get("receipt")
  const wanted = invoiceId ?? receiptId
  return {
    key: `editor:credit:${wanted ?? ""}:${session}`,
    areas: [],
    read: (db) => {
      const found = wanted ? getDocument(db, wanted) : null
      const source = found?.type === "invoice" || found?.type === "sales_receipt" ? found : null
      const receipt = source ? source.type === "sales_receipt" : Boolean(receiptId)
      const { list, path } = kindOf(receipt ? "sales_receipt" : "invoice")
      const word = receipt ? "receipt" : "invoice"
      const blocked = (title: string, message: string): Start => ({
        kind: "blocked",
        title,
        message,
        path: source ? `${path}/${source.id}` : path,
        action: source ? `View ${word}` : `Go to ${list}`,
      })
      if (!source) {
        const title = receipt ? "Receipt not found" : "Invoice not found"
        return blocked(
          wanted ? title : "Choose an invoice first",
          receipt
            ? "Returns are made from a sales receipt. Open an issued one and choose Return."
            : "Credit notes are made from an invoice. Open an issued one and choose Credit note.",
        )
      }
      if (source.status === "draft") {
        return receipt
          ? blocked(
              "Take payment first",
              "Nothing has been sold on a draft, so there's nothing to return.",
            )
          : blocked("Issue the invoice first", "A draft has nothing to credit. You can still edit it.")
      }
      if (source.status === "void") {
        return blocked(
          `This ${word} is void`,
          receipt
            ? "Its payment was reversed, so there's nothing to return."
            : "Nothing is owed on it, so there's nothing to credit.",
        )
      }
      if (creditable(db, source.id) <= 0) {
        return blocked(
          `${source.number} is fully ${receipt ? "refunded" : "credited"}`,
          "Its credit notes already come to its total. Void one to make another.",
        )
      }
      return started(newCreditNote(db, { document_id: source.id, today: today() }))
    },
  }
}

function Loaded({
  type,
  query,
  isNew,
}: {
  type: DocumentType
  query: Query<Start>
  isNew: boolean
}) {
  // What the editor opened with; later changes to the address bar don't reload it.
  const [initialQuery] = useState(query)
  const start = useRead(initialQuery)
  const { name, list, path } = kindOf(type)
  if (!start) return null
  if (start.kind === "missing") {
    return <RecordNotFound title={`${name} not found`} list={list} path={path} />
  }
  if (start.kind === "locked") {
    return <Navigate replace to={href(`${path}/${start.id}`)} state={{ locked: true }} />
  }
  if (start.kind === "blocked") {
    return (
      <div className="nx-page">
        <EmptyState
          heading="h1"
          title={start.title}
          description={start.message}
          action={<Button render={<Link to={href(start.path)} />}>{start.action}</Button>}
        />
      </div>
    )
  }
  return (
    <Editor key={start.draft.id} initial={start.draft} created={start.created} isNew={isNew} />
  )
}

/** A new document, seeded from the address parameter `from`, or the draft it has since become. */
function NewPage({
  type,
  from,
  start,
}: {
  type: DocumentType
  from: string
  start: (id: string | null, session: number, params: URLSearchParams) => Query<Start>
}) {
  const [params] = useSearchParams()
  const draft = params.get("draft")
  const [session, setSession] = useState({ n: 0, saved: Boolean(draft) })
  // Losing ?draft= means "New" was chosen again while on one.
  if (draft && !session.saved) setSession({ ...session, saved: true })
  if (!draft && session.saved) setSession({ n: session.n + 1, saved: false })
  const query = draft ? existing(type, draft) : start(params.get(from), session.n, params)
  return <Loaded key={session.n} type={type} query={query} isNew />
}

export const NewInvoicePage = () => (
  <NewPage type="invoice" from="client" start={newInvoiceStart} />
)

export const NewQuotePage = () => <NewPage type="quote" from="client" start={newQuoteStart} />

export const NewSalesReceiptPage = () => (
  <NewPage type="sales_receipt" from="client" start={newReceiptStart} />
)

export const NewPurchaseOrderPage = () => (
  <NewPage type="purchase_order" from="supplier" start={newOrderStart} />
)

export const NewCreditNotePage = () => (
  <NewPage type="credit_note" from="invoice" start={newCreditStart} />
)

function EditPage({ type }: { type: DocumentType }) {
  const { id = "" } = useParams()
  return <Loaded key={id} type={type} query={existing(type, id)} isNew={false} />
}

export const EditInvoicePage = () => <EditPage type="invoice" />

export const EditCreditNotePage = () => <EditPage type="credit_note" />

export const EditQuotePage = () => <EditPage type="quote" />

export const EditSalesReceiptPage = () => <EditPage type="sales_receipt" />

export const EditPurchaseOrderPage = () => <EditPage type="purchase_order" />
