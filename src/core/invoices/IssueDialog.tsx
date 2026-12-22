import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { useRef, useState } from "react"
import { Link } from "react-router"
import type { Problem } from "../../db/repos/common"
import type { DocumentDetails } from "../../db/repos/documents"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate } from "../read"
import { namedProblem, type DraftProblem } from "./draft"
import { findField } from "./findField"
import { kindOf } from "./kinds"

export type Review = {
  document: DocumentDetails
  problems: Problem[]
  number: string
  /** The invoice a credit note was made from. */
  source?: { number: string; balance: number } | null
}

const where = (problem: Problem) =>
  problem.field === "organization.name"
    ? href("settings/business")
    : problem.field === "number"
      ? href("settings/numbering")
      : null

export function IssueDialog({
  review,
  onClose,
  onIssue,
}: {
  review: Review | null
  onClose: () => void
  onIssue: (apply: boolean) => void
}) {
  const goTo = useRef<string | null>(null)
  // Kept while the dialog closes, so it doesn't empty as it goes.
  const [last, setLast] = useState(review)
  const [apply, setApply] = useState(true)
  if (review && review !== last) {
    setLast(review)
    setApply(true)
  }
  const shown = review ?? last
  const errors = shown?.problems.filter((problem) => problem.level === "error") ?? []

  const type = shown?.document.type ?? "invoice"
  const { noun } = kindOf(type)
  const isCredit = type === "credit_note"
  const total = shown?.document.total ?? 0
  // What applying would settle. Nothing is offered when the invoice owes nothing.
  const settles = errors.length ? 0 : Math.min(total, shown?.source?.balance ?? 0)
  const applies = apply && settles > 0

  const item = (problem: Problem) => {
    const named: DraftProblem = namedProblem(shown!.document.lines, problem, type)
    const elsewhere = where(problem)
    return (
      <li key={`${problem.field} ${problem.message}`} data-level={problem.level}>
        <strong>{problem.level === "error" ? "Fix: " : "Check: "}</strong>
        {elsewhere ? (
          <Link to={elsewhere}>{named.message}</Link>
        ) : named.fieldId ? (
          <a
            href={`#${named.fieldId}`}
            onClick={(event) => {
              event.preventDefault()
              goTo.current = named.fieldId
              onClose()
            }}
          >
            {named.message}
          </a>
        ) : (
          named.message
        )}
      </li>
    )
  }

  return (
    <AlertDialog
      open={Boolean(review)}
      onOpenChange={(open, details) => {
        if (open) return
        if (details.returnValue === "issue") onIssue(applies)
        onClose()
      }}
    >
      <AlertDialogBackdrop />
      <AlertDialogContent
        className="nx-issue"
        finalFocus={() => {
          const id = goTo.current
          goTo.current = null
          return (id && findField(id)) || document.getElementById("nx-issue-button")
        }}
      >
        <AlertDialogTitle>
          {errors.length ? "Not ready to issue" : `Issue ${shown?.number ?? noun}?`}
        </AlertDialogTitle>
        <AlertDialogDescription>
          {errors.length
            ? "Fix these first."
            : "Issuing is final: it gets this number and can't be edited, only voided."}
        </AlertDialogDescription>
        {shown && (
          <dl className="nx-issue-facts">
            <div>
              <dt>Client</dt>
              <dd>{shown.document.party_name ?? "None"}</dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>
                <Money amount={shown.document.total} currency={shown.document.currency} />
              </dd>
            </div>
            <div>
              <dt>Issue date</dt>
              <dd>{formatDate(shown.document.issue_date)}</dd>
            </div>
            {isCredit ? (
              <div>
                <dt>Credit for</dt>
                <dd>{shown.source?.number ?? "None"}</dd>
              </div>
            ) : type === "quote" ? (
              <div>
                <dt>Valid until</dt>
                <dd>{formatDate(shown.document.expires_on)}</dd>
              </div>
            ) : (
              <div>
                <dt>Due date</dt>
                <dd>{formatDate(shown.document.due_date)}</dd>
              </div>
            )}
            <div>
              <dt>Number</dt>
              <dd>{shown.number}</dd>
            </div>
          </dl>
        )}
        {Boolean(shown?.problems.length) && (
          <ul className="nx-issue-problems">
            {errors.map(item)}
            {shown!.problems.filter((problem) => problem.level === "warning").map(item)}
          </ul>
        )}
        {isCredit && !errors.length && shown && (
          <>
            {settles > 0 && (
              <Field className="nx-check">
                <Checkbox checked={apply} onCheckedChange={(checked) => setApply(checked === true)}>
                  <CheckboxIndicator />
                </Checkbox>
                <FieldLabel>Apply to {shown.source!.number}</FieldLabel>
                <FieldDescription>
                  Settles <Money amount={settles} currency={shown.document.currency} /> of what's
                  owed on it.
                </FieldDescription>
              </Field>
            )}
            <p>
              <Money
                amount={total - (applies ? settles : 0)}
                currency={shown.document.currency}
              />{" "}
              will be left as the client's credit.
            </p>
          </>
        )}
        <div className="nx-dialog-actions">
          <AlertDialogClose>{errors.length ? "Close" : "Not yet"}</AlertDialogClose>
          {!errors.length && (
            <AlertDialogClose
              value="issue"
              data-variant="solid"
              data-agent-confirm={`Issues ${noun} ${shown?.number}${
                applies ? ` and applies it to ${shown?.source?.number}` : ""
              }, which can't be undone`}
            >
              Issue {noun}
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
