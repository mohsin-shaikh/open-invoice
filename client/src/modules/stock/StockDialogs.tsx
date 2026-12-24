import { Button } from "@ui-sdk/react/button"
import { Dialog, DialogBackdrop, DialogContent, DialogTitle, DialogTrigger } from "@ui-sdk/react/dialog"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState, type ReactNode } from "react"
import { DecimalInput, fieldId, problemAt, showProblems, TextField } from "../../core/fields"
import type { FormError } from "../../core/FormPage"
import { formatQuantity } from "../../core/items/stockFormat"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { adjustStock, countStock, stockItemQuery, type StockItem } from "../../db/repos/stock"
import { BAD_QUANTITY, difference, typedUnits } from "./quantity"

const withUnit = (value: string, item: StockItem) =>
  `${formatQuantity(value)} ${item.unit_label ?? ""}`.trim()

const focusError = (errors: FormError[]) =>
  document.getElementById(errors.find((error) => error.fieldId)?.fieldId ?? "")?.focus()

/** One write at a time, so a double click can't count or adjust twice. */
function useSave(labels: Record<string, string>) {
  const [errors, setErrors] = useState<FormError[]>([])
  const busy = useRef(false)
  const report = (found: FormError[]) => {
    setErrors(found)
    focusError(found)
  }
  const save = async (write: () => Promise<void>, failed?: (error: unknown) => Promise<boolean>) => {
    if (busy.current) return
    busy.current = true
    try {
      await write()
    } catch (error) {
      busy.current = false
      if (!(await failed?.(error))) report(showProblems(error, labels))
    }
  }
  return { errors, report, save }
}

function Problem({ errors }: { errors: FormError[] }) {
  return (
    <p className="nx-stock-problem" role="alert">
      {errors.map((error) => error.message).join(" ")}
    </p>
  )
}

function DialogForm({
  confirm,
  onSave,
  onClose,
  children,
}: {
  /** What an assistant's "Save" asks the person. */
  confirm: string
  onSave: () => void
  onClose: () => void
  children: ReactNode
}) {
  return (
    <form
      noValidate
      className="nx-stock-form"
      onSubmit={(event) => {
        event.preventDefault()
        onSave()
      }}
    >
      {children}
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" data-variant="solid" data-agent-confirm={confirm}>
          Save
        </Button>
      </div>
    </form>
  )
}

function CountForm({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const store = useStore()
  const [counted, setCounted] = useState("")
  // What was on hand when the count was typed, which the save checks against.
  const [seen, setSeen] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const expected = seen ?? item.on_hand
  const { errors, report, save } = useSave({ "counts[].counted": "What's there" })

  const submit = () => {
    if (typedUnits(counted) === null) {
      return report([{ message: BAD_QUANTITY, fieldId: fieldId("counts[0].counted") }])
    }
    void save(
      async () => {
        await store.write((db, actor) =>
          countStock(db, [{ item_id: item.id, counted, expected, note }], actor),
        )
        toast(`Counted ${withUnit(counted, item)} of ${item.name}`)
        onClose()
      },
      async (error) => {
        const changed =
          error instanceof ValidationError &&
          error.problems.some((problem) => problem.field === "counts[0].expected")
        if (!changed) return false
        const now = (await store.query(stockItemQuery(item.id)))?.on_hand
        if (now === undefined) return false
        setSeen(now)
        report([
          {
            message: `On hand is now ${withUnit(now, item)}. Check your count and save again.`,
            fieldId: fieldId("counts[0].counted"),
          },
        ])
        return true
      },
    )
  }

  const change = difference(counted, expected)
  return (
    <DialogForm
      confirm={`Sets the stock of ${item.name} to ${withUnit(counted.trim() || "0", item)}`}
      onSave={submit}
      onClose={onClose}
    >
      <p>Expected: {withUnit(expected, item)}</p>
      <DecimalInput
        label="What's there"
        id={fieldId("counts[0].counted")}
        value={counted}
        onValueChange={(value) => {
          setCounted(value)
          setSeen(value ? (seen ?? item.on_hand) : null)
        }}
      />
      <p className="nx-muted" aria-live="polite">
        {change && `Difference: ${change}`}
      </p>
      <TextField label="Note" autoComplete="off" value={note} onValueChange={setNote} />
      <Problem errors={errors} />
    </DialogForm>
  )
}

const ADJUST_LABELS = { quantity: "How many", note: "Why", unit_cost: "Cost of one" }

function AdjustForm({ item, onClose }: { item: StockItem; onClose: () => void }) {
  const store = useStore()
  const [direction, setDirection] = useState("add")
  const [quantity, setQuantity] = useState("")
  const [note, setNote] = useState("")
  const [cost, setCost] = useState("")
  const { errors, report, save } = useSave(ADJUST_LABELS)
  const adding = direction === "add"

  const submit = () => {
    const units = typedUnits(quantity)
    const problems: FormError[] = []
    if (!units) {
      problems.push({
        message: "How many must be a number above 0, with at most 6 decimals.",
        fieldId: fieldId("quantity"),
      })
    }
    if (!note.trim()) problems.push({ message: "Why is required.", fieldId: fieldId("note") })
    if (problems.length) return report(problems)
    void save(async () => {
      await store.write((db, actor) =>
        adjustStock(
          db,
          {
            item_id: item.id,
            quantity: `${adding ? "" : "-"}${quantity.trim()}`,
            note,
            unit_cost: adding ? cost : null,
          },
          actor,
        ),
      )
      toast(`Adjusted ${item.name}`)
      onClose()
    })
  }

  const elsewhere = errors.filter(
    (error) => !Object.keys(ADJUST_LABELS).some((path) => error.fieldId === fieldId(path)),
  )
  return (
    <DialogForm
      confirm={
        adding
          ? `Adds ${withUnit(quantity.trim() || "0", item)} of ${item.name} to stock`
          : `Takes ${withUnit(quantity.trim() || "0", item)} of ${item.name} out of stock`
      }
      onSave={submit}
      onClose={onClose}
    >
      <p>On hand: {withUnit(item.on_hand, item)}</p>
      <Field className="nx-choices">
        <FieldLabel>Change</FieldLabel>
        <RadioGroup
          value={direction}
          onValueChange={(value) => typeof value === "string" && setDirection(value)}
        >
          {[
            ["add", "Add"],
            ["take", "Take away"],
          ].map(([value, label]) => (
            <label className="nx-choice" key={value}>
              <Radio value={value}>
                <RadioIndicator />
              </Radio>
              {label}
            </label>
          ))}
        </RadioGroup>
      </Field>
      <DecimalInput
        label="How many"
        id={fieldId("quantity")}
        error={problemAt(errors, "quantity")}
        value={quantity}
        onValueChange={setQuantity}
      />
      <TextField
        label="Why"
        id={fieldId("note")}
        autoComplete="off"
        error={problemAt(errors, "note")}
        value={note}
        onValueChange={setNote}
      />
      {adding && (
        <DecimalInput
          label="Cost of one"
          id={fieldId("unit_cost")}
          description="Left empty, it comes in at the average cost."
          error={problemAt(errors, "unit_cost")}
          value={cost}
          onValueChange={setCost}
        />
      )}
      <Problem errors={elsewhere} />
    </DialogForm>
  )
}

function StockDialog({
  label,
  title,
  children,
}: {
  label: string
  title: string
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={(next) => setOpen(next)}>
      <DialogTrigger>{label}</DialogTrigger>
      <DialogBackdrop />
      <DialogContent className="nx-stock-dialog">
        <DialogTitle>{title}</DialogTitle>
        {children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  )
}

export function CountDialog({ item }: { item: StockItem }) {
  return (
    <StockDialog label="Count" title={`Count ${item.name}`}>
      {(close) => <CountForm item={item} onClose={close} />}
    </StockDialog>
  )
}

export function AdjustDialog({ item }: { item: StockItem }) {
  return (
    <StockDialog label="Adjust" title={`Adjust ${item.name}`}>
      {(close) => <AdjustForm item={item} onClose={close} />}
    </StockDialog>
  )
}
