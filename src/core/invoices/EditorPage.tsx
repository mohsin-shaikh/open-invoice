import { useState } from "react"
import { Navigate, useParams, useSearchParams } from "react-router"
import { draftOf, getDocument, newInvoice, type DocumentDraft } from "../../db/repos/documents"
import type { Query } from "../../db/store"
import { href } from "../modules"
import { today, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { Editor } from "./Editor"

type Start =
  | { kind: "edit"; draft: DocumentDraft; created: boolean }
  | { kind: "missing" }
  | { kind: "locked"; id: string }

const existing = (id: string): Query<Start> => ({
  key: `editor:${id}`,
  areas: [],
  read: (db) => {
    const found = getDocument(db, id)
    if (!found || found.type !== "invoice") return { kind: "missing" }
    if (found.status !== "draft") return { kind: "locked", id }
    return { kind: "edit", draft: draftOf(found), created: true }
  },
})

const fresh = (client: string | null, session: number): Query<Start> => ({
  key: `editor:new:${client ?? ""}:${session}`,
  areas: [],
  read: (db) => ({
    kind: "edit",
    draft: { ...newInvoice(db, { party_id: client, today: today() }), id: crypto.randomUUID() },
    created: false,
  }),
})

function Loaded({ query, isNew }: { query: Query<Start>; isNew: boolean }) {
  // What the editor opened with; later changes to the address bar don't reload it.
  const [initialQuery] = useState(query)
  const start = useRead(initialQuery)
  if (!start) return null
  if (start.kind === "missing") {
    return <RecordNotFound title="Invoice not found" list="Invoices" path="invoices" />
  }
  if (start.kind === "locked") {
    return <Navigate replace to={href(`invoices/${start.id}`)} state={{ locked: true }} />
  }
  return (
    <Editor key={start.draft.id} initial={start.draft} created={start.created} isNew={isNew} />
  )
}

export function NewInvoicePage() {
  const [params] = useSearchParams()
  const draft = params.get("draft")
  const [session, setSession] = useState({ n: 0, saved: Boolean(draft) })
  // Losing ?draft= means "New invoice" was chosen again while on one.
  if (draft && !session.saved) setSession({ ...session, saved: true })
  if (!draft && session.saved) setSession({ n: session.n + 1, saved: false })
  const query = draft ? existing(draft) : fresh(params.get("client"), session.n)
  return <Loaded key={session.n} query={query} isNew />
}

export function EditInvoicePage() {
  const { id = "" } = useParams()
  return <Loaded key={id} query={existing(id)} isNew={false} />
}
