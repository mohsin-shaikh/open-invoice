import { formatMoney, toMinor } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { useNavigate } from "react-router"
import { useQuery, useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { previewDraft, type DocumentDetails } from "../../db/repos/documents"
import { getItem } from "../../db/repos/items"
import { invoiceQuote, quoteInvoice, type QuotePart, type QuoteProgress } from "../../db/repos/quotes"
import { getSetting } from "../../db/repos/settings"
import type { Query } from "../../db/store"
import { decimalProblem, DecimalInput } from "../../core/fields"
import { findField } from "../../core/invoices/findField"
import { href } from "../../core/modules"
import { amountProblem } from "../../core/payments/amounts"
import { today, useRead } from "../../core/read"

type Choice = "rest" | "percent" | "amount"
type Result = { net: number; total: number } | { problem: string }

const FIELD = "f-invoice-part"

/** A refusal of a part as a sentence about what was typed. */
function said(error: ValidationError, part: QuotePart) {
  const { field, message } = error.problems[0]
  const typed = part.type === "percent" ? "Percentage" : "Amount"
  const what = field === "part.value" ? typed : field === "quote_id" ? "The quote" : "This"
  return `${what} ${message}.`
}

// The same draft and totals that saving it gives.
const previewQuery = (id: string, part: QuotePart | null): Query<Result | null> => ({
  key: `quotePart:${id}:${JSON.stringify(part)}`,
  areas: ["documents", "parties", "items", "taxes", "settings"],
  daily: true,
  read: (db) => {
    if (!part) return null
    try {
      const { total, tax_total } = previewDraft(db, quoteInvoice(db, id, part, today()))
      return { net: total - tax_total, total }
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error
      return { problem: said(error, part) }
    }
  },
})

/** Whether any of these is a product counted in stock, while Stock is on. */
const countedQuery = (ids: string[]): Query<boolean> => ({
  key: `counted:${ids.join()}`,
  areas: ["items", "settings"],
  read: (db) =>
    getSetting(db, "modules").includes("stock") &&
    ids.some((id) => {
      const item = getItem(db, id)
      return item?.type === "product" && item.tracks_stock
    }),
})

type FormProps = { document: DocumentDetails; progress: QuoteProgress; onClose: () => void }

function PartForm({
  document,
  progress,
  onClose,
  onCreated,
}: FormProps & { onCreated: () => void }) {
  const store = useStore()
  const navigate = useNavigate()
  const { id, currency, number, status } = document
  // What was there on opening: saving changes it before the dialog is gone.
  const [{ fresh, left }] = useState(() => ({
    fresh: !progress.invoiced && !progress.drafted,
    left: progress.left,
  }))
  const [choice, setChoice] = useState<Choice>("rest")
  const [percent, setPercent] = useState("")
  const [amount, setAmount] = useState("")
  const [tried, setTried] = useState(false)
  const [failure, setFailure] = useState("")
  const busy = useRef(false)

  let part: QuotePart | null = null
  let missing: string | undefined
  if (choice === "rest") {
    part = fresh ? { type: "all" } : { type: "amount", value: left }
  } else if (choice === "percent") {
    missing = percent ? decimalProblem(percent) : "Enter a percentage."
    if (!missing) part = { type: "percent", value: percent }
  } else {
    missing = amountProblem(amount, currency)
    if (!missing) part = { type: "amount", value: toMinor(amount, currency) }
  }

  const counted = useRead(
    countedQuery(document.lines.flatMap((line) => (line.item_id ? [line.item_id] : []))),
  )
  // Everything copies the lines, items and all; a part has no items to take out.
  const partial = choice !== "rest" || !fresh
  const { data, error } = useQuery(previewQuery(id, part))
  if (error) throw error
  // The last one stays up while the next is read, so nothing flickers as it's typed.
  const [last, setLast] = useState(data)
  if (data !== undefined && data !== last) setLast(data)
  const result = part ? (data === undefined ? last : data) : null
  const refused = result && "problem" in result ? result.problem : failure
  const problem = refused || (tried ? missing : undefined)

  const change = (apply: () => void) => {
    apply()
    setTried(false)
    setFailure("")
  }

  const create = async () => {
    if (busy.current) return
    if (!part) {
      setTried(true)
      return void findField(FIELD)?.focus()
    }
    busy.current = true
    const chosen = part
    try {
      const invoice = await store.write((db, actor) =>
        invoiceQuote(db, id, chosen, today(), actor),
      )
      toast("Draft invoice created")
      onCreated()
      onClose()
      void navigate(href(`invoices/${invoice}/edit`))
    } catch (error) {
      console.error(error)
      setFailure(
        error instanceof ValidationError ? said(error, chosen) : "Couldn't create the invoice.",
      )
      findField(FIELD)?.focus()
      busy.current = false
    }
  }

  const options: [Choice, string][] = [
    ["rest", fresh ? "Everything" : "What's left"],
    ["percent", "A percentage"],
    ["amount", "An amount before tax"],
  ]

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void create()
      }}
    >
      <Field className="nx-field">
        <FieldLabel>What to invoice</FieldLabel>
        <RadioGroup
          value={choice}
          onValueChange={(value) => change(() => setChoice(value as Choice))}
        >
          {options.map(([value, label]) => (
            <label data-slot="label" className="nx-option" key={value}>
              <Radio value={value}>
                <RadioIndicator />
              </Radio>
              {label}
            </label>
          ))}
        </RadioGroup>
      </Field>
      {choice === "percent" && (
        <DecimalInput
          key="percent"
          label="Percentage of the quote"
          id={FIELD}
          error={problem}
          value={percent}
          onValueChange={(value) => change(() => setPercent(value))}
        />
      )}
      {choice === "amount" && (
        <DecimalInput
          key="amount"
          label={`Amount before tax (${currency})`}
          id={FIELD}
          error={problem}
          value={amount}
          onValueChange={(value) => change(() => setAmount(value))}
        />
      )}
      <div aria-live="polite">
        {counted && partial && (
          <p className="nx-muted">A part invoice doesn't take products out of stock.</p>
        )}
        {result && !("problem" in result) && (
          <dl className="nx-issue-facts">
            <div>
              <dt>Before tax</dt>
              <dd>{formatMoney(result.net, currency)}</dd>
            </div>
            <div>
              <dt>With tax</dt>
              <dd>{formatMoney(result.total, currency)}</dd>
            </div>
          </dl>
        )}
        {/* A field's error isn't read out as it appears. */}
        {choice !== "rest" && <span className="nx-sr">{problem}</span>}
      </div>
      {choice === "rest" && problem && (
        <p className="nx-dialog-problem" role="alert">
          {problem}
        </p>
      )}
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          type="submit"
          data-variant="solid"
          data-agent-confirm={
            status === "issued"
              ? `Drafts an invoice and marks ${number} accepted, which can't be undone`
              : undefined
          }
        >
          Create invoice
        </Button>
      </div>
    </form>
  )
}

export function InvoiceQuoteDialog({
  document,
  progress,
  open,
  onClose,
}: FormProps & { open: boolean }) {
  // Each opening starts the form over.
  const [state, setState] = useState({ open: false, count: 0, created: false })
  if (open !== state.open) {
    setState({ open, count: state.count + Number(open), created: state.created && !open })
  }
  const { number, status, currency } = document

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogBackdrop />
      <DialogContent
        className="nx-pay-dialog"
        // The editor takes focus itself, and the button that asked is gone by then.
        finalFocus={state.created ? "none" : undefined}
      >
        <DialogTitle>Create invoice</DialogTitle>
        <DialogDescription>
          {status === "issued" && `This also marks ${number} as accepted. `}
          You get a draft to check before issuing it. Left to invoice before tax:{" "}
          {formatMoney(progress.left, currency)}.
        </DialogDescription>
        {state.count > 0 && (
          <PartForm
            key={state.count}
            document={document}
            progress={progress}
            onClose={onClose}
            onCreated={() => setState((state) => ({ ...state, created: true }))}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}
