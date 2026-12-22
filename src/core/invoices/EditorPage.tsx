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
import { newQuote } from "../../db/repos/quotes"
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

const newCreditStart = (invoiceId: string | null, session: number): Query<Start> => ({
  key: `editor:credit:${invoiceId ?? ""}:${session}`,
  areas: [],
  read: (db) => {
    const invoice = invoiceId ? getDocument(db, invoiceId) : null
    const blocked = (title: string, message: string, path = "invoices"): Start => ({
      kind: "blocked",
      title,
      message,
      path,
      action: path === "invoices" ? "Go to Invoices" : "View invoice",
    })
    if (invoice?.type !== "invoice") {
      return blocked(
        invoiceId ? "Invoice not found" : "Choose an invoice first",
        "Credit notes are made from an invoice. Open an issued one and choose Credit note.",
      )
    }
    const page = `invoices/${invoice.id}`
    if (invoice.status === "draft") {
      return blocked(
        "Issue the invoice first",
        "A draft has nothing to credit. You can still edit it.",
        page,
      )
    }
    if (invoice.status === "void") {
      return blocked(
        "This invoice is void",
        "Nothing is owed on it, so there's nothing to credit.",
        page,
      )
    }
    if (creditable(db, invoice.id) <= 0) {
      return blocked(
        `${invoice.number} is fully credited`,
        "Its credit notes already come to its total. Void one to make another.",
        page,
      )
    }
    return started(newCreditNote(db, { invoice_id: invoice.id, today: today() }))
  },
})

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
  start: (id: string | null, session: number) => Query<Start>
}) {
  const [params] = useSearchParams()
  const draft = params.get("draft")
  const [session, setSession] = useState({ n: 0, saved: Boolean(draft) })
  // Losing ?draft= means "New" was chosen again while on one.
  if (draft && !session.saved) setSession({ ...session, saved: true })
  if (!draft && session.saved) setSession({ n: session.n + 1, saved: false })
  const query = draft ? existing(type, draft) : start(params.get(from), session.n)
  return <Loaded key={session.n} type={type} query={query} isNew />
}

export const NewInvoicePage = () => (
  <NewPage type="invoice" from="client" start={newInvoiceStart} />
)

export const NewQuotePage = () => <NewPage type="quote" from="client" start={newQuoteStart} />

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
