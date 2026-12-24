import type { CountryPack } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { toast } from "@ui-sdk/react/toast"
import { useState, type ReactNode } from "react"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import {
  saveTaxGroup,
  saveTaxRate,
  type Jurisdiction,
  type TaxGroup,
  type TaxRate,
} from "../../db/repos/taxes"
import {
  DecimalInput,
  fieldId,
  problemAt,
  SelectField,
  showProblems,
  TextField,
  useLeaveGuard,
} from "../fields"
import type { FormError } from "../FormPage"
import { combinedRate } from "./rates"

const labels = { name: "Name", rate: "Rate", rate_ids: "Rates" }

type DialogFormProps = {
  title: string
  dirty: boolean
  errors: FormError[]
  onSubmit: () => void
  onClose: () => void
  children: ReactNode
}

function DialogForm({ title, dirty, errors, onSubmit, onClose, children }: DialogFormProps) {
  const guard = useLeaveGuard(dirty, "this tax")
  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogBackdrop />
        <DialogContent>
          <DialogTitle>{title}</DialogTitle>
          <form
            className="nx-dialog-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault()
              onSubmit()
            }}
          >
            {children}
            <p className="nx-problem" role="alert">
              {errors.filter((error) => !error.fieldId).map((error) => error.message)}
            </p>
            <div className="nx-dialog-actions">
              <Button onClick={onClose}>Cancel</Button>
              <Button type="submit" data-variant="solid">
                Save
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      {guard.dialog}
    </>
  )
}

type RateFormProps = { rate?: TaxRate; levels: CountryPack["tax_levels"]; onClose: () => void }

export function RateForm({ rate, levels, onClose }: RateFormProps) {
  const store = useStore()
  const initial = {
    name: rate?.name ?? "",
    rate: rate?.rate ?? "",
    jurisdiction: rate?.jurisdiction ?? (levels[0].value as Jurisdiction),
    charge: !rate,
  }
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FormError[]>([])
  const set = (changes: Partial<typeof initial>) => setValues({ ...values, ...changes })

  const save = async () => {
    const { charge, ...fields } = values
    const name = fields.name.trim()
    try {
      await store.write((db, actor) => {
        const id = saveTaxRate(db, { ...fields, name, id: rate?.id }, actor)
        if (charge) saveTaxGroup(db, { name, rate_ids: [id] }, actor)
      })
      toast(`Saved ${name}`)
      onClose()
    } catch (error) {
      setErrors(showProblems(error, labels))
    }
  }

  return (
    <DialogForm
      title={rate ? `Edit rate ${rate.name}` : "New rate"}
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      errors={errors}
      onSubmit={() => void save()}
      onClose={onClose}
    >
      <TextField
        label="Rate name"
        id={fieldId("name")}
        error={problemAt(errors, "name")}
        autoComplete="off"
        value={values.name}
        onValueChange={(name) => set({ name })}
      />
      <DecimalInput
        label="Percent"
        id={fieldId("rate")}
        error={problemAt(errors, "rate")}
        value={values.rate}
        onValueChange={(next) => set({ rate: next.replace(/\s*%$/, "") })}
      />
      <SelectField
        label="Jurisdiction"
        value={values.jurisdiction}
        options={levels}
        onValueChange={(next) => set({ jurisdiction: next as Jurisdiction })}
      />
      {!rate && (
        <Field className="nx-check">
          <Checkbox
            checked={values.charge}
            onCheckedChange={(checked) => set({ charge: checked === true })}
          >
            <CheckboxIndicator />
          </Checkbox>
          <FieldLabel>Also add it as a tax to charge</FieldLabel>
        </Field>
      )}
    </DialogForm>
  )
}

type GroupFormProps = { group?: TaxGroup; rates: readonly TaxRate[]; onClose: () => void }

export function GroupForm({ group, rates, onClose }: GroupFormProps) {
  const store = useStore()
  const initial = { name: group?.name ?? "", ids: group?.rates.map(({ id }) => id) ?? [] }
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FormError[]>([])
  // Archived rates stay only in the groups that already charge them.
  const choices = rates.filter((rate) => !rate.archived_at || initial.ids.includes(rate.id))
  const chosen = values.ids.flatMap((id) => rates.find((rate) => rate.id === id) ?? [])
  const missing = problemAt(errors, "rate_ids")

  const save = async () => {
    const name = values.name.trim()
    try {
      if (!values.ids.length) {
        throw new ValidationError([
          ...(name ? [] : [{ field: "name", message: "is required" }]),
          { field: "rate_ids", message: "need at least one" },
        ])
      }
      await store.write((db, actor) =>
        saveTaxGroup(db, { id: group?.id, name, rate_ids: values.ids }, actor),
      )
      toast(`Saved ${name}`)
      onClose()
    } catch (error) {
      setErrors(showProblems(error, labels))
    }
  }

  return (
    <DialogForm
      title={group ? `Edit tax ${group.name}` : "New tax"}
      dirty={JSON.stringify(values) !== JSON.stringify(initial)}
      errors={errors}
      onSubmit={() => void save()}
      onClose={onClose}
    >
      <TextField
        label="Tax name"
        id={fieldId("name")}
        error={problemAt(errors, "name")}
        autoComplete="off"
        value={values.name}
        onValueChange={(name) => setValues({ ...values, name })}
      />
      <fieldset
        className="nx-fieldset nx-rate-choices"
        id={fieldId("rate_ids")}
        aria-describedby={missing ? "nx-rates-problem" : undefined}
      >
        <legend>Rates</legend>
        {choices.length === 0 && <p className="nx-muted">Add a rate first.</p>}
        {choices.map((rate) => (
          <label data-slot="label" className="nx-option" key={rate.id}>
            <Checkbox
              checked={values.ids.includes(rate.id)}
              onCheckedChange={(checked) =>
                setValues({
                  ...values,
                  ids:
                    checked === true
                      ? [...values.ids, rate.id]
                      : values.ids.filter((id) => id !== rate.id),
                })
              }
            >
              <CheckboxIndicator />
            </Checkbox>
            {rate.name} ({rate.rate}%){rate.archived_at && ", archived"}
          </label>
        ))}
        {missing && (
          <p className="nx-problem" id="nx-rates-problem">
            {missing}
          </p>
        )}
      </fieldset>
      <p aria-live="polite">
        Combined rate: <strong>{combinedRate(chosen.map(({ rate }) => rate))}%</strong>
      </p>
    </DialogForm>
  )
}
