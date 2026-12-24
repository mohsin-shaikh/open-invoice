import { Button } from "@ui-sdk/react/button"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { DecimalInput, fieldId, TextField, undoToast } from "../../../core/fields"
import { findField } from "../../../core/invoices/findField"
import { useRead } from "../../../core/read"
import { useStore } from "../../../db/hooks"
import { ValidationError } from "../../../db/repos/common"
import type { DocumentDetails } from "../../../db/repos/documents"
import { receiveOrder, type OrderLine } from "../../../db/repos/purchases"
import { organizationQuery } from "../../../db/repos/settings"
import { movementsQuery, quantityUnits, undoMovement } from "../../../db/repos/stock"

type Field = "quantity" | "unit_cost"
type Values = Record<string, Record<Field, string>>

const idOf = (line: string, field: Field) => fieldId(`receive-${line}-${field}`)

const isMore = (quantity: string, left: string) => {
  const units = quantityUnits(quantity)
  return units !== null && units > quantityUnits(left)!
}

function Form({
  document: order,
  lines,
  onClose,
}: {
  document: DocumentDetails
  lines: readonly OrderLine[]
  onClose: () => void
}) {
  const store = useStore()
  const business = useRead(organizationQuery)?.default_currency
  const [values, setValues] = useState<Values>(() =>
    Object.fromEntries(
      lines.map((line) => [
        line.line_id,
        { quantity: line.left === "0" ? "" : line.left, unit_cost: line.unit_cost ?? "" },
      ]),
    ),
  )
  const [note, setNote] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [problem, setProblem] = useState("")
  const busy = useRef(false)
  const foreign = business !== undefined && order.currency !== business

  const set = (line: string, field: Field, value: string) => {
    setValues((current) => ({ ...current, [line]: { ...current[line], [field]: value } }))
    setErrors((current) => ({ ...current, [idOf(line, field)]: "" }))
  }

  // Takes back the whole delivery, leaving out what has been undone since.
  const undo = (ids: string[]) =>
    store.write((db, actor) => {
      const open = movementsQuery({ document_id: order.id })
        .read(db)
        .filter((movement) => movement.can_undo && ids.includes(movement.id))
      for (const movement of open) undoMovement(db, movement.id, actor)
    })

  const receive = async () => {
    if (busy.current) return
    // A cleared quantity is a line that didn't come.
    const sent = lines.filter((line) => values[line.line_id].quantity.trim())
    if (!sent.length) {
      setProblem("Enter what arrived for at least one item.")
      findField(idOf(lines[0].line_id, "quantity"))?.focus()
      return
    }
    busy.current = true
    setProblem("")
    try {
      const ids = await store.write((db, actor) =>
        receiveOrder(
          db,
          {
            order_id: order.id,
            note,
            lines: sent.map(({ line_id }) => ({ line_id, ...values[line_id] })),
          },
          actor,
        ),
      )
      const came =
        sent.length > 3
          ? `${sent.length} items`
          : sent.map((line) => `${values[line.line_id].quantity} ${line.name}`).join(", ")
      undoToast(`Received ${came} on ${order.number}`, () => undo(ids))
      onClose()
    } catch (error) {
      busy.current = false
      const found: Record<string, string> = {}
      let other = "Couldn't receive it. Try again."
      if (error instanceof ValidationError) {
        for (const { field, message } of error.problems) {
          const at = /^lines\[(\d+)\]\.(quantity|unit_cost)$/.exec(field)
          if (at) {
            const id = idOf(sent[Number(at[1])].line_id, at[2] as Field)
            found[id] = `${at[2] === "quantity" ? "Quantity" : "Cost"} ${message}.`
          } else other = `The delivery ${message}.`
        }
      } else console.error(error)
      const first = Object.keys(found)[0]
      flushSync(() => {
        setErrors(found)
        setProblem(first ? "" : other)
      })
      if (first) findField(first)?.focus()
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        void receive()
      }}
    >
      {lines.map((line) => {
        const { quantity, unit_cost } = values[line.line_id]
        const unit = line.unit_label ? ` ${line.unit_label}` : ""
        return (
          <fieldset className="nx-receive-line" key={line.line_id}>
            <legend>{line.name}</legend>
            <p className="nx-muted">
              Ordered {line.ordered}
              {unit}, received {line.received}
            </p>
            <div className="nx-receive-fields">
              <DecimalInput
                label="Quantity"
                id={idOf(line.line_id, "quantity")}
                error={errors[idOf(line.line_id, "quantity")] || undefined}
                value={quantity}
                onValueChange={(value) => set(line.line_id, "quantity", value)}
              />
              <DecimalInput
                label="Cost of one"
                id={idOf(line.line_id, "unit_cost")}
                error={errors[idOf(line.line_id, "unit_cost")] || undefined}
                description={
                  foreign ? `In ${business}, your business's currency, not ${order.currency}.` : undefined
                }
                value={unit_cost}
                onValueChange={(value) => set(line.line_id, "unit_cost", value)}
              />
            </div>
            <p className="nx-receive-more" aria-live="polite">
              {isMore(quantity, line.left) &&
                (line.left === "0"
                  ? "More than was ordered."
                  : `More than the ${line.left} still to come.`)}
            </p>
          </fieldset>
        )
      })}
      <TextField
        label="Note"
        description="Such as a packing slip number."
        autoComplete="off"
        value={note}
        onValueChange={setNote}
      />
      <p className="nx-dialog-problem" role="alert">
        {problem}
      </p>
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button
          type="submit"
          data-variant="solid"
          data-agent-confirm={`Receives ${lines
            .filter((line) => values[line.line_id].quantity.trim())
            .map((line) => `${values[line.line_id].quantity.trim()} ${line.name}`)
            .join(", ")} into stock on ${order.number}`}
        >
          Receive
        </Button>
      </div>
    </form>
  )
}

export function ReceiveDialog({
  document,
  lines,
  open,
  onClose,
}: {
  document: DocumentDetails
  lines: readonly OrderLine[]
  open: boolean
  onClose: () => void
}) {
  // A new form each time it opens, and the same one while it closes.
  const [state, setState] = useState({ open, round: 0 })
  if (open !== state.open) setState({ open, round: state.round + Number(open) })
  const tracked = lines.filter((line) => line.tracked)

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogBackdrop />
      <DialogContent className="nx-receive-dialog">
        <DialogTitle>Receive {document.number}</DialogTitle>
        <DialogDescription>
          {tracked.length
            ? "Enter what arrived. Clear a quantity if none of it did."
            : "Nothing on this order is tracked in stock, so there's nothing to receive. Close the order when it's done."}
        </DialogDescription>
        {tracked.length ? (
          <Form key={state.round} document={document} lines={tracked} onClose={onClose} />
        ) : (
          <div className="nx-dialog-actions">
            <Button onClick={onClose}>Close</Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}
