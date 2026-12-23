import { useEffect, useState } from "react"
import { useStore } from "../../db/hooks"
import {
  documentQuery,
  previewDraft,
  type DocumentDetails,
  type DocumentDraft,
} from "../../db/repos/documents"
import { documentPaymentsQuery } from "../../db/repos/payments"
import { imageQuery, organizationQuery } from "../../db/repos/settings"
import type { PaperProps } from "../paper"
import { useRead } from "../read"
import { previewable } from "./draft"

/** What the paper draws for a document. `ready` is false until its logo has been read. */
export function usePaper(document: DocumentDetails): PaperProps & { ready: boolean } {
  const organization = useRead(organizationQuery)
  const snapshot = document.organization_snapshot
  const draft = document.status === "draft"
  const logoId = draft ? organization?.logo_image_id : snapshot?.logo_image_id
  const logo = useRead(imageQuery(logoId ?? ""))
  const sourceId = document.type === "credit_note" ? (document.source_document_id ?? "") : ""
  const source = useRead(documentQuery(sourceId))
  const receiptId = document.type === "sales_receipt" && !draft ? document.id : ""
  const payments = useRead(documentPaymentsQuery(receiptId))
  return {
    document,
    logo: logoId ? logo : null,
    // The paper reads these three for drafts only; issued documents use their snapshots.
    business: snapshot,
    client: document.party_snapshot,
    look: snapshot,
    source: source?.number,
    method: payments?.find((payment) => payment.kind === "payment" && !payment.reversed)?.method,
    ready:
      Boolean(organization) &&
      (!logoId || logo !== undefined) &&
      (!sourceId || source !== undefined) &&
      (!receiptId || payments !== undefined),
  }
}

/** The draft as issuing it now would leave it, following both the form and the database. */
export function usePreview(draft: DocumentDraft) {
  const store = useStore()
  const [preview, setPreview] = useState<DocumentDetails>()
  const text = JSON.stringify(previewable(draft))

  useEffect(() => {
    let latest = 0
    const load = () => {
      const ticket = ++latest
      store
        .query({
          key: "preview",
          areas: [],
          read: (db) => previewDraft(db, JSON.parse(text) as DocumentDraft),
        })
        .then(
          (next) => ticket === latest && setPreview(next),
          // What can't be calculated keeps the last good preview; the form says why.
          () => {},
        )
    }
    load()
    const stop = store.subscribe(["settings", "parties", "items", "taxes"], load)
    return () => {
      latest = Infinity
      stop()
    }
  }, [store, text])

  return preview
}
