import { useEffect, useRef, useState } from "react"
import { closeLink, newLink } from "../../cloud/actions"
import { useStore } from "../../db/hooks"
import type { CloudDocument } from "../../db/repos/cloud"
import type { DocumentDetails } from "../../db/repos/documents"
import { Ask } from "../Ask"
import { LinkActions } from "./LinkActions"

/** The sent invoice's link, beside it. */
export function CloudLink({ document, sent }: { document: DocumentDetails; sent: CloudDocument }) {
  const store = useStore()
  const heading = useRef<HTMLHeadingElement>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState({ text: "", failed: false, count: 0 })
  const live = sent.gone_at === null
  const voided = document.status === "void"

  // The button pressed may be gone, taking focus with it.
  useEffect(() => {
    if (result.count && window.document.activeElement === window.document.body) heading.current?.focus()
  }, [result.count])

  const run = async (change: typeof newLink, done: string) => {
    setBusy(true)
    setResult((last) => ({ ...last, text: "" }))
    try {
      await change(store, document.id)
      setResult((last) => ({ text: done, failed: false, count: last.count + 1 }))
    } catch (error) {
      const text = error instanceof Error ? error.message : "That didn't work. Try again."
      setResult((last) => ({ text, failed: true, count: last.count + 1 }))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="nx-online" aria-labelledby="nx-online-title">
      <h2 id="nx-online-title" ref={heading} tabIndex={-1}>
        Online
      </h2>
      {!live ? (
        <p>This invoice is no longer on the server.{voided ? "" : " Press Send to put it back."}</p>
      ) : sent.url ? (
        <>
          <LinkActions document={document} url={sent.url} email={sent.client_email} />
          {sent.told_settled === null && (
            <p className="nx-warning">The page may show the wrong amount due. The app will try again.</p>
          )}
        </>
      ) : (
        <p>The link is closed.</p>
      )}
      {live && (
        <div className="nx-link-actions">
          {!voided && (
            <Ask
              label="New link…"
              title="Make a new link?"
              description="The old link stops working. Send the new one to your client."
              action="Make new link"
              agentConfirm={`Replaces the link to invoice ${document.number}`}
              disabled={busy}
              onConfirm={() => void run(newLink, "Made a new link.")}
            />
          )}
          {sent.url && (
            <Ask
              label="Close link…"
              title="Close the link?"
              description={`Your client can't open invoice ${document.number} at it any more.`}
              action="Close link"
              agentConfirm={`Closes the client's link to invoice ${document.number}`}
              disabled={busy}
              onConfirm={() => void run(closeLink, "Closed the link.")}
            />
          )}
        </div>
      )}
      <p className={result.failed ? "nx-status nx-warning" : "nx-status"} role="status">
        {result.text}
      </p>
    </section>
  )
}
