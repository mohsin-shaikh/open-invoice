import { minorToDecimal, toMinor } from "@open-invoice/shared"
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@ui-sdk/react/alert-dialog"
import { Button } from "@ui-sdk/react/button"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState, type RefObject } from "react"
import { Link } from "react-router"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { documentQuery } from "../../db/repos/documents"
import {
  applyCredit,
  openInvoicesQuery,
  paymentQuery,
  recordRefund,
  reversePayment,
  unapplyCredit,
  type CreditSource,
} from "../../db/repos/payments"
import { settingQuery } from "../../db/repos/settings"
import {
  DateField,
  DecimalInput,
  fieldId,
  SelectField,
  TextAreaField,
  TextField,
} from "../fields"
import { findField } from "../invoices/findField"
import { useMovedStock } from "../invoices/useMovedStock"
import { href } from "../modules"
import { formatDate, today, useRead } from "../read"
import { AllocationFields } from "./AllocationFields"
import {
  allocationId,
  amountProblem,
  filled,
  money,
  readAllocations,
  readAmount,
  type Amounts,
} from "./amounts"
import "./payments.css"

export type SourceDialogProps = {
  /** Null when closed. */
  source: {
    source: CreditSource
    party_id: string
    currency: string
    remaining: number
    /** Names the source in a sentence, such as "credit note CN-0001". */
    label: string
  } | null
  onClose: () => void
}

type Source = NonNullable<SourceDialogProps["source"]>

const methodsQuery = settingQuery("payment_methods")

/**
 * Keeps the last target while the dialog closes, and sends focus somewhere that still exists: back
 * to what opened it, or, once something was done that may have removed that, to its section.
 */
function useDialog<T>(target: T | null) {
  const [state, setState] = useState({
    open: false,
    count: 0,
    last: null as T | null,
    opener: null as Element | null,
    home: null as HTMLElement | null,
  })
  const doneRef = useRef(false)
  const open = target !== null
  if (open !== state.open) {
    const opener = open ? document.activeElement : state.opener
    setState({
      open,
      count: state.count + Number(open),
      last: target ?? state.last,
      opener,
      home: open
        ? (opener?.closest("section")?.querySelector<HTMLElement>("h2[tabindex]") ?? null)
        : state.home,
    })
  }
  return {
    open,
    shown: target ?? state.last,
    /** Changes each time the dialog opens, so its form starts over. */
    key: state.count,
    doneRef,
    finalFocus: () => {
      const acted = doneRef.current
      doneRef.current = false
      const opener = state.opener as HTMLElement | null
      if (!acted && opener?.isConnected) return opener
      if (state.home?.isConnected) return state.home
      return document.querySelector<HTMLElement>("h1")
    },
  }
}

/** Runs a write once, and keeps what went wrong for the dialog to show. */
function useSubmit(doneRef: RefObject<boolean>, onClose: () => void) {
  const busy = useRef(false)
  const [problem, setProblem] = useState("")
  const submit = async (write: () => Promise<unknown>, said: string) => {
    if (busy.current) return
    busy.current = true
    setProblem("")
    try {
      await write()
      doneRef.current = true
      toast(said)
      onClose()
    } catch (error) {
      console.error(error)
      const found = error instanceof ValidationError ? error.problems[0] : null
      const what = found?.field.startsWith("allocations") ? "An amount" : "This"
      setProblem(found ? `${what} ${found.message}.` : "Couldn't save. Try again.")
      // Only a failure allows another go: the closing dialog's button can still be pressed.
      busy.current = false
    }
  }
  return { problem, submit }
}

const Problem = ({ children }: { children: string }) => (
  <p className="nx-dialog-problem" role="alert">
    {children}
  </p>
)

type FormProps = { source: Source; doneRef: RefObject<boolean>; onClose: () => void }

function ApplyForm({ source, first, doneRef, onClose }: FormProps & { first?: string }) {
  const store = useStore()
  const { currency, remaining } = source
  const open = useRead(openInvoicesQuery(source.party_id))
  // Until one is edited, the oldest are filled first.
  const [edited, setEdited] = useState<Amounts | null>(null)
  const [tried, setTried] = useState(false)
  const { problem, submit } = useSubmit(doneRef, onClose)
  if (!open) return null
  const invoices = open
    .filter((invoice) => invoice.currency === currency)
    .sort((a, b) => Number(b.id === first) - Number(a.id === first))
  if (!invoices.length) {
    return (
      <>
        <p>This client has no open invoices in {currency}.</p>
        <div className="nx-dialog-actions">
          <Button onClick={onClose}>Close</Button>
        </div>
      </>
    )
  }
  const amounts = edited ?? filled(invoices, remaining, currency, first)
  const { allocations, errors, total } = readAllocations(invoices, amounts, currency)
  const over = total - remaining

  const apply = () => {
    setTried(true)
    const wrong = invoices.find((invoice) => errors[invoice.id])
    if (wrong || over > 0 || !total) {
      return void findField(allocationId((wrong ?? invoices[0]).id))?.focus()
    }
    void submit(
      () => store.write((db, actor) => applyCredit(db, source.source, allocations, actor)),
      "Credit applied",
    )
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        apply()
      }}
    >
      <AllocationFields
        invoices={invoices}
        amounts={amounts}
        errors={errors}
        onChange={(id, text) => setEdited({ ...amounts, [id]: text })}
      />
      <p className="nx-summary" data-over={over > 0 || undefined} aria-live="polite">
        {over > 0
          ? `Over by ${money(over, currency)}`
          : `Applying ${money(total, currency)} · ${money(-over, currency)} stays as credit`}
      </p>
      <Problem>{tried && !total ? "Enter an amount for at least one invoice." : problem}</Problem>
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          type="submit"
          data-variant="solid"
          data-agent-confirm={`Applies ${money(total, currency)} of credit from ${source.label} to ${invoices
            .filter((invoice) => allocations.some(({ document_id }) => document_id === invoice.id))
            .map((invoice) => invoice.number)
            .join(", ")}`}
        >
          Apply credit
        </Button>
      </div>
    </form>
  )
}

/** Settles the client's open invoices with what's left of a payment or credit note. */
export function ApplyCreditDialog({
  source,
  first,
  onClose,
}: SourceDialogProps & {
  /** An invoice to list and fill before the others, such as the one it was opened from. */
  first?: string
}) {
  const dialog = useDialog(source)
  const { shown } = dialog
  return (
    <Dialog open={dialog.open} onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop />
      <DialogContent className="nx-pay-dialog" finalFocus={dialog.finalFocus}>
        <DialogTitle>Apply credit</DialogTitle>
        {shown && (
          <>
            <DialogDescription>
              {money(shown.remaining, shown.currency)} left from {shown.label}.
            </DialogDescription>
            <ApplyForm
              key={dialog.key}
              source={shown}
              first={first}
              doneRef={dialog.doneRef}
              onClose={onClose}
            />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

const REFUND = { amount: fieldId("refund-amount"), paid_on: fieldId("refund-date") }

function RefundForm({ source, doneRef, onClose }: FormProps) {
  const store = useStore()
  const methods = useRead(methodsQuery)
  const { currency, remaining } = source
  const [amount, setAmount] = useState(() => minorToDecimal(remaining, currency))
  const [paidOn, setPaidOn] = useState(today)
  const [partly, setPartly] = useState(false)
  const [method, setMethod] = useState<string>()
  const [reference, setReference] = useState("")
  const [notes, setNotes] = useState("")
  const [errors, setErrors] = useState<{ amount?: string; paid_on?: string }>({})
  const { problem, submit } = useSubmit(doneRef, onClose)
  const chosen = method ?? methods?.[0] ?? ""

  const refund = () => {
    const found: typeof errors = {
      amount:
        amountProblem(amount, currency) ??
        (readAmount(amount, currency) > remaining ? "That is more than what's left." : undefined),
      paid_on: partly || !paidOn ? "Enter the date it was refunded." : undefined,
    }
    setErrors(found)
    const first = (["amount", "paid_on"] as const).find((key) => found[key])
    if (first) return void findField(REFUND[first])?.focus()
    void submit(
      () =>
        store.write((db, actor) =>
          recordRefund(
            db,
            {
              source: source.source,
              amount: toMinor(amount, currency),
              paid_on: paidOn,
              method: chosen || null,
              reference,
              notes: notes.trim(),
            },
            actor,
          ),
        ),
      "Refund recorded",
    )
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        refund()
      }}
    >
      <DecimalInput
        label="Amount"
        id={REFUND.amount}
        error={errors.amount}
        value={amount}
        onValueChange={(next) => {
          setAmount(next)
          setErrors((errors) => ({ ...errors, amount: undefined }))
        }}
      />
      <DateField
        label="Date refunded"
        id={REFUND.paid_on}
        error={errors.paid_on}
        value={paidOn}
        onValueChange={setPaidOn}
        onIncompleteChange={setPartly}
      />
      <SelectField
        label="Method"
        value={chosen}
        onValueChange={setMethod}
        options={[
          ...(methods ?? []).map((name) => ({ value: name, label: name })),
          { value: "", label: "Not given" },
        ]}
      />
      <TextField
        label="Reference"
        autoComplete="off"
        value={reference}
        onValueChange={setReference}
      />
      <TextAreaField label="Refund notes" rows={1} value={notes} onValueChange={setNotes} />
      <Problem>{problem}</Problem>
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          type="submit"
          data-variant="solid"
          data-agent-confirm={`Records a refund of ${amount} ${currency} from ${source.label}`}
        >
          Record refund
        </Button>
      </div>
    </form>
  )
}

/** Records credit given back to the client. */
export function RefundDialog({ source, onClose }: SourceDialogProps) {
  const dialog = useDialog(source)
  const { shown } = dialog
  return (
    <Dialog open={dialog.open} onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop />
      <DialogContent className="nx-pay-dialog" finalFocus={dialog.finalFocus}>
        <DialogTitle>Record a refund</DialogTitle>
        {shown && (
          <>
            <DialogDescription>
              {money(shown.remaining, shown.currency)} left from {shown.label}. This records money
              you've given back; it doesn't send it.
            </DialogDescription>
            <RefundForm key={dialog.key} source={shown} doneRef={dialog.doneRef} onClose={onClose} />
          </>
        )}
      </DialogContent>
    </Dialog>
  )
}

export type ReverseDialogProps = {
  /** Null when closed. */
  payment: {
    id: string
    kind: "payment" | "refund"
    amount: number
    currency: string
    paid_on: string
  } | null
  onClose: () => void
}

type Reversing = NonNullable<ReverseDialogProps["payment"]>

function ReverseBody({
  payment,
  doneRef,
  onClose,
}: {
  payment: Reversing
  doneRef: RefObject<boolean>
  onClose: () => void
}) {
  const store = useStore()
  const details = useRead(paymentQuery(payment.id))
  const { problem, submit } = useSubmit(doneRef, onClose)
  const { id, kind, amount, currency, paid_on } = payment
  const sum = money(amount, currency)
  // Taking the refund of a return back leaves the returned goods counted.
  const note = details?.source?.kind === "credit_note" ? details.source : null
  const putBack = useMovedStock(note?.id ?? "")
  if (!details) return null
  const blocked = details.refunds.some((refund) => !refund.reversed)
  const credit = details.amount - details.applied - details.refunded

  return (
    <>
      <AlertDialogTitle>
        {blocked ? "Reverse the refund first" : `Reverse this ${kind}?`}
      </AlertDialogTitle>
      <AlertDialogDescription>
        {blocked
          ? `Part of the ${sum} payment of ${formatDate(paid_on)} was refunded. Reverse the refund, then the payment.`
          : kind === "refund"
            ? `The ${sum} refund of ${formatDate(paid_on)} stays in the history with a reversal beside it, and the amount is the client's credit again.`
            : `The whole ${sum} payment of ${formatDate(paid_on)} stays in the history with a reversal beside it.`}
      </AlertDialogDescription>
      {!blocked && kind === "payment" && details.settled.length > 0 && (
        <>
          <p>
            {details.settled.length === 1
              ? "This invoice will owe its part again:"
              : `It covers ${details.settled.length} invoices, and each will owe its part again:`}
          </p>
          <ul className="nx-facts-list">
            {details.settled.map((part) => (
              <li key={part.document_id}>
                {part.number}: {money(part.amount, currency)}
              </li>
            ))}
          </ul>
        </>
      )}
      {!blocked && putBack && (
        <p>
          This doesn't move stock: the goods {note?.number} put back stay in it. Void the credit
          note to take them out.
        </p>
      )}
      {!blocked && kind === "payment" && credit > 0 && (
        <p>{money(credit, currency)} of client credit goes away.</p>
      )}
      <Problem>{problem}</Problem>
      <div className="nx-dialog-actions">
        <AlertDialogClose>{blocked ? "Close" : "Keep it"}</AlertDialogClose>
        {blocked ? (
          <Link to={href(`payments/${id}`)} onClick={onClose}>
            See the refund
          </Link>
        ) : (
          <Button
            data-agent-confirm={`Reverses a ${kind} of ${minorToDecimal(amount, currency)} ${currency}`}
            onClick={() =>
              void submit(
                () => store.write((db, actor) => reversePayment(db, id, actor)),
                kind === "refund" ? "Refund reversed" : "Payment reversed",
              )
            }
          >
            Reverse {kind}
          </Button>
        )}
      </div>
    </>
  )
}

/** Asks before taking a whole payment or refund back. */
export function ReverseDialog({ payment, onClose }: ReverseDialogProps) {
  const dialog = useDialog(payment)
  return (
    <AlertDialog open={dialog.open} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogBackdrop />
      <AlertDialogContent className="nx-pay-dialog" finalFocus={dialog.finalFocus}>
        {dialog.shown && (
          <ReverseBody
            key={dialog.key}
            payment={dialog.shown}
            doneRef={dialog.doneRef}
            onClose={onClose}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}

export type UnapplyDialogProps = {
  /** Null when closed. */
  target: {
    source: CreditSource
    document_id: string
    amount: number
    currency: string
    /** Names the source in a sentence. */
    label: string
  } | null
  onClose: () => void
}

type Target = NonNullable<UnapplyDialogProps["target"]>

function UnapplyBody({
  target,
  doneRef,
  onClose,
}: {
  target: Target
  doneRef: RefObject<boolean>
  onClose: () => void
}) {
  const store = useStore()
  const invoice = useRead(documentQuery(target.document_id))
  const { problem, submit } = useSubmit(doneRef, onClose)
  const { source, document_id, amount, currency, label } = target
  const sum = money(amount, currency)
  const number = invoice?.number ?? "the invoice"

  return (
    <>
      <AlertDialogTitle>
        Take {sum} off {number}?
      </AlertDialogTitle>
      <AlertDialogDescription>
        It goes back to the client as credit from {label}, and {number} owes it again.
      </AlertDialogDescription>
      <Problem>{problem}</Problem>
      <div className="nx-dialog-actions">
        <AlertDialogClose>Keep it</AlertDialogClose>
        <Button
          data-agent-confirm={`Takes ${minorToDecimal(amount, currency)} ${currency} off ${number}`}
          onClick={() =>
            void submit(
              () => store.write((db, actor) => unapplyCredit(db, source, document_id, actor)),
              `Taken off ${number}`,
            )
          }
        >
          Take off
        </Button>
      </div>
    </>
  )
}

/** Asks before taking a source off one invoice. */
export function UnapplyDialog({ target, onClose }: UnapplyDialogProps) {
  const dialog = useDialog(target)
  return (
    <AlertDialog open={dialog.open} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogBackdrop />
      <AlertDialogContent className="nx-pay-dialog" finalFocus={dialog.finalFocus}>
        {dialog.shown && (
          <UnapplyBody
            key={dialog.key}
            target={dialog.shown}
            doneRef={dialog.doneRef}
            onClose={onClose}
          />
        )}
      </AlertDialogContent>
    </AlertDialog>
  )
}
