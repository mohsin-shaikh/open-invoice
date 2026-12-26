import { Button } from "@ui-sdk/react/button"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Input } from "@ui-sdk/react/input"
import { useRef, useState } from "react"
import type { DocumentDetails } from "../../db/repos/documents"
import { mailtoHref } from "../reminders/text"

type Props = {
  document: DocumentDetails
  url: string
  email: string
  inputId?: string
}

function mail(document: DocumentDetails, url: string, email: string) {
  const business = document.organization_snapshot?.name ?? ""
  const client = document.party_snapshot?.contact?.name || document.party_name || ""
  return mailtoHref(
    email,
    `Invoice ${document.number} from ${business}`,
    `Hi ${client},\n\nHere is invoice ${document.number}:\n${url}\n\nThank you,\n${business}`
  )
}

/** The client's link, and what to do with it. */
export function LinkActions({ document, url, email, inputId }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [copied, setCopied] = useState("")

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      setCopied("Copied the link.")
    } catch {
      input.current?.select()
      setCopied("Couldn't copy. The link is selected: copy it yourself.")
    }
  }

  return (
    <>
      <Field className="nx-field">
        <FieldLabel>Client's link</FieldLabel>
        <Input ref={input} id={inputId} readOnly value={url} onFocus={(event) => event.currentTarget.select()} />
      </Field>
      <div className="nx-link-actions">
        <Button onClick={() => void copy()}>Copy link</Button>
        <a data-slot="button" href={mail(document, url, email)}>
          Write email
        </a>
        <a data-slot="button" href={`${url}#preview`} target="_blank" rel="noreferrer">
          See what they see
        </a>
      </div>
      <p className="nx-status" role="status">
        {copied}
      </p>
    </>
  )
}
