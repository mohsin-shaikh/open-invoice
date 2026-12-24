import type { DocumentType } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { useEffect, useRef } from "react"
import { Link, useParams } from "react-router"
import { documentQuery, type DocumentDetails } from "../../db/repos/documents"
import { href } from "../modules"
import { PaperSheet } from "../paper"
import { useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { useHeadingFocus } from "../useHeadingFocus"
import { kindOf } from "./kinds"
import { usePaper } from "./paperHooks"

function Print({ document: shown }: { document: DocumentDetails }) {
  const { ready, ...paper } = usePaper(shown)
  const heading = useHeadingFocus()
  const sheet = useRef<HTMLDivElement>(null)
  const printed = useRef(false)
  // The browser names a saved PDF after the title.
  const { name, path } = kindOf(shown.type)
  const title = `${name} ${shown.number ?? "draft"}`

  useEffect(() => {
    const before = window.document.title
    window.document.title = title
    return () => {
      window.document.title = before
    }
  }, [title])

  useEffect(() => {
    if (!ready || printed.current) return
    let cancelled = false
    const logo = sheet.current?.querySelector("img")
    // A picture that can't be drawn mustn't stop the printing.
    void Promise.resolve(logo?.decode?.())
      .catch(() => {})
      .then(() => {
        if (cancelled) return
        printed.current = true
        window.print()
      })
    return () => {
      cancelled = true
    }
  }, [ready])

  return (
    <div className="nx-page nx-print">
      <div className="nx-head nx-print-tools">
        <h1 ref={heading} tabIndex={-1}>
          {title}
        </h1>
        <div className="nx-head-actions">
          <Button render={<Link to={href(`${path}/${shown.id}`)} />}>Back</Button>
          <Button data-variant="solid" onClick={() => window.print()}>
            Print / Save PDF
          </Button>
        </div>
      </div>
      <div ref={sheet}>{ready && <PaperSheet {...paper} />}</div>
    </div>
  )
}

export function PrintPage({ type = "invoice" }: { type?: DocumentType }) {
  const { id = "" } = useParams()
  const document = useRead(documentQuery(id))
  if (document === undefined) return null
  if (document?.type !== type) {
    const { name, list, path } = kindOf(type)
    return <RecordNotFound title={`${name} not found`} list={list} path={path} />
  }
  return <Print key={id} document={document} />
}
