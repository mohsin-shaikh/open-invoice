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
import type { DocumentType } from "@open-invoice/shared"
import type { Problem } from "../../db/repos/common"
import type { DocumentDetails } from "../../db/repos/documents"
import { settingQuery } from "../../db/repos/settings"
import { SelectField, TextField } from "../fields"
import { Money } from "../Money"
import { href } from "../modules"
import { money } from "../payments/amounts"
import { formatDate, useRead } from "../read"
import { namedProblem, type DraftProblem } from "./draft"
import { findField } from "./findField"
import { kindOf } from "./kinds"

export type Review = {
  document: DocumentDetails
  problems: Problem[]
  number: string
  /** The invoice or sales receipt a credit note was made from. */
  source?: { type: DocumentType; number: string; balance: number } | null
  /** A credit note with goods that are counted in stock. */
  tracked: boolean
  stockOn: boolean
}

export type IssueChoices = {
  apply: boolean
  restock: boolean
  method: string | null
  reference: string
}

const methodsQuery = settingQuery("payment_methods")

const where = (problem: Problem) =>
  problem.field === "organization.name"
    ? href("settings/business")
    : problem.field === "number"
      ? href("settings/numbering")
      : null

const fresh = { apply: true, restock: true, method: undefined as string | undefined, reference: "" }

export function IssueDialog({
  review,
  onClose,
  onIssue,
}: {
  review: Review | null
  onClose: () => void
  onIssue: (choices: IssueChoices) => void
}) {
  const goTo = useRef<string | null>(null)
  const methods = useRead(methodsQuery)
  // Kept while the dialog closes, so it doesn't empty as it goes.
  const [last, setLast] = useState(review)
  const [chosen, setChosen] = useState(fresh)
  if (review && review !== last) {
    setLast(review)
    setChosen(fresh)
  }
  const shown = review ?? last
  const errors = shown?.problems.filter((problem) => problem.level === "error") ?? []

  const type = shown?.document.type ?? "invoice"
  const { noun } = kindOf(type)
  const isCredit = type === "credit_note"
  const isReceipt = type === "sales_receipt"
  const isOrder = type === "purchase_order"
  // A sales receipt's goods come back for money, not for credit.
  const isReturn = isCredit && shown?.source?.type === "sales_receipt"
  const total = shown?.document.total ?? 0
  // Money changes hands as it's issued.
  const moves = (isReceipt || isReturn) && total > 0
  // What applying would settle. Nothing is offered when the invoice owes nothing.
  const settles = errors.length || isReturn ? 0 : Math.min(total, shown?.source?.balance ?? 0)
  const applies = chosen.apply && settles > 0
  const method = chosen.method ?? methods?.[0] ?? ""
  // With Stock off there's nothing to ask: what's counted keeps moving.
  const restock = Boolean(shown?.tracked) && (chosen.restock || !shown?.stockOn)
  const party = isOrder ? "Supplier" : isReceipt || isReturn ? "Customer" : "Client"

  const title = errors.length
    ? `Not ready to ${isReceipt ? "take payment" : isOrder ? "order" : "issue"}`
    : isReceipt && moves
      ? `Take payment for ${shown?.number}?`
      : `${isOrder ? "Order" : "Issue"} ${shown?.number ?? noun}?`
  const description = errors.length
    ? "Fix these first."
    : isReceipt
      ? `${
          moves
            ? "This records the payment and issues the receipt."
            : "There's nothing to pay, so no payment is recorded."
        } It's final: the receipt can't be edited, only voided.`
      : `${isOrder ? "Ordering" : "Issuing"} is final: it gets this number and can't be edited, only voided.`
  const action =
    isReceipt && moves
      ? "Take payment"
      : isOrder
        ? "Order"
        : isReturn && moves
          ? "Issue and refund"
          : `Issue ${isReceipt ? "receipt" : noun}`
  const sum = shown && money(total, shown.document.currency)
  const agentConfirm = isOrder
    ? `Orders ${shown?.number}, which can't be undone`
    : isReceipt
      ? `${moves ? `Takes a payment of ${sum} and issues` : "Issues"} receipt ${shown?.number}, which can't be undone`
      : `Issues ${noun} ${shown?.number}${
          applies ? ` and applies it to ${shown?.source?.number}` : ""
        }${isReturn && moves ? ` and records a refund of ${sum}` : ""}, which can't be undone`

  const item = (problem: Problem) => {
    const named: DraftProblem = namedProblem(shown!.document.lines, problem, type)
    // The problem names what a credit note came from, which needn't be an invoice.
    if (isReturn && problem.field === "source_document_id") {
      named.message = `The receipt ${problem.message}`
    }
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
        if (details.returnValue === "issue") {
          onIssue({
            apply: applies,
            restock,
            method: method || null,
            reference: chosen.reference,
          })
        }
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
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>{description}</AlertDialogDescription>
        {shown && (
          <dl className="nx-issue-facts">
            <div>
              <dt>{party}</dt>
              <dd>
                {shown.document.party_name ?? (party === "Customer" ? "No customer" : "None")}
              </dd>
            </div>
            <div>
              <dt>Total</dt>
              <dd>
                <Money amount={shown.document.total} currency={shown.document.currency} />
              </dd>
            </div>
            <div>
              <dt>{isReceipt ? "Date" : "Issue date"}</dt>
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
            ) : isReceipt ? null : (
              <div>
                <dt>{isOrder ? "Deliver by" : "Due date"}</dt>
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
        {shown && !errors.length && (
          <>
            {moves && (
              <>
                {isReturn && (
                  <p>
                    {sum} is refunded as the note is issued, dated{" "}
                    {formatDate(shown.document.issue_date)}.
                  </p>
                )}
                <SelectField
                  label={isReturn ? "Refund method" : "Method"}
                  value={method}
                  onValueChange={(method) => setChosen((chosen) => ({ ...chosen, method }))}
                  options={[
                    ...(methods ?? []).map((name) => ({ value: name, label: name })),
                    { value: "", label: "Not given" },
                  ]}
                />
                <TextField
                  label="Reference"
                  autoComplete="off"
                  value={chosen.reference}
                  onValueChange={(reference) => setChosen((chosen) => ({ ...chosen, reference }))}
                />
              </>
            )}
            {isCredit && shown.tracked && shown.stockOn && (
              <Field className="nx-check">
                <Checkbox
                  checked={chosen.restock}
                  onCheckedChange={(checked) =>
                    setChosen((chosen) => ({ ...chosen, restock: checked === true }))
                  }
                >
                  <CheckboxIndicator />
                </Checkbox>
                <FieldLabel>Put the goods back in stock</FieldLabel>
                <FieldDescription>Damaged goods shouldn't go back.</FieldDescription>
              </Field>
            )}
            {isCredit && !isReturn && (
              <>
                {settles > 0 && (
                  <Field className="nx-check">
                    <Checkbox
                      checked={chosen.apply}
                      onCheckedChange={(checked) =>
                        setChosen((chosen) => ({ ...chosen, apply: checked === true }))
                      }
                    >
                      <CheckboxIndicator />
                    </Checkbox>
                    <FieldLabel>Apply to {shown.source!.number}</FieldLabel>
                    <FieldDescription>
                      Settles <Money amount={settles} currency={shown.document.currency} /> of
                      what's owed on it.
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
          </>
        )}
        <div className="nx-dialog-actions">
          <AlertDialogClose>{errors.length ? "Close" : "Not yet"}</AlertDialogClose>
          {!errors.length && (
            <AlertDialogClose value="issue" data-variant="solid" data-agent-confirm={agentConfirm}>
              {action}
            </AlertDialogClose>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
