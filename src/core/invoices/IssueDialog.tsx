import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { useRef, useState } from "react"
import { Link } from "react-router"
import type { Problem } from "../../db/repos/common"
import type { DocumentDetails } from "../../db/repos/documents"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate } from "../read"
import { namedProblem, type DraftProblem } from "./draft"
import { findField } from "./findField"

export type Review = { document: DocumentDetails; problems: Problem[]; number: string }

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
  onIssue: () => void
}) {
  const goTo = useRef<string | null>(null)
  // Kept while the dialog closes, so it doesn't empty as it goes.
  const [last, setLast] = useState(review)
  if (review && review !== last) setLast(review)
  const shown = review ?? last
  const errors = shown?.problems.filter((problem) => problem.level === "error") ?? []

  const item = (problem: Problem) => {
    const named: DraftProblem = namedProblem(shown!.document.lines, problem)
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
        if (details.returnValue === "issue") onIssue()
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
          {errors.length ? "Not ready to issue" : `Issue ${shown?.number ?? "invoice"}?`}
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
            <div>
              <dt>Due date</dt>
              <dd>{formatDate(shown.document.due_date)}</dd>
            </div>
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
        <div className="nx-dialog-actions">
          <AlertDialogClose>{errors.length ? "Close" : "Not yet"}</AlertDialogClose>
          {!errors.length && (
            <AlertDialogClose
              value="issue"
              data-variant="solid"
              data-agent-confirm={`Issues invoice ${shown?.number}, which can't be undone`}
            >
              Issue invoice
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
