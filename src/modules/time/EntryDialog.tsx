import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from "@ui-sdk/react/dialog"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { Link } from "react-router"
import {
  DateField,
  DecimalInput,
  fieldId,
  problemAt,
  showProblems,
  TextAreaField,
} from "../../core/fields"
import type { FormError } from "../../core/FormPage"
import { findField } from "../../core/invoices/findField"
import { href } from "../../core/modules"
import { useStore } from "../../db/hooks"
import { formatDuration, parseDuration, saveTime, type TimeListItem } from "../../db/repos/time"
import { inputOf } from "./actions"
import { DurationField, ProjectPicker } from "./fields"
import { BAD_DURATION, invoiceName, isRunning } from "./shared"

const LABELS = {
  project_id: "Project",
  entry_date: "Date",
  minutes: "Duration",
  hourly_rate: "Rate",
}

const FIELDS = ["entry_date", "project_id", "minutes", "hourly_rate"]

function EntryForm({ entry, onClose }: { entry: TimeListItem; onClose: () => void }) {
  const store = useStore()
  const running = isRunning(entry)
  const billed = Boolean(entry.document_id)
  const [values, setValues] = useState(() => ({
    ...inputOf(entry),
    duration: running ? "" : formatDuration(entry.minutes),
    note: entry.description ?? "",
    rate: entry.hourly_rate ?? "",
  }))
  const [errors, setErrors] = useState<FormError[]>([])
  const busy = useRef(false)
  const set = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }))

  const report = (found: FormError[]) => {
    setErrors(found)
    const first = FIELDS.find((path) => problemAt(found, path))
    if (first) findField(`edit-${first}`)?.focus()
  }

  const save = async () => {
    if (busy.current) return
    // Untouched, it stays as it is, however long a timer left it.
    const minutes = running || billed ? entry.minutes : parseDuration(values.duration)
    if (minutes === null) {
      return report([{ message: BAD_DURATION, fieldId: fieldId("minutes") }])
    }
    busy.current = true
    const { duration: _duration, note, rate, ...input } = values
    try {
      await store.write((db, actor) =>
        saveTime(db, { ...input, minutes, description: note, hourly_rate: rate }, actor),
      )
      toast("Saved the entry")
      onClose()
    } catch (error) {
      busy.current = false
      report(showProblems(error, LABELS))
    }
  }

  const other = errors.find((error) => !FIELDS.some((path) => error.fieldId === fieldId(path)))

  return (
    <form
      noValidate
      className="nx-time-form"
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      {billed && (
        <p>
          This is on <Link to={href(`invoices/${entry.document_id}`)}>{invoiceName(entry)}</Link>, so
          its project, date, duration, rate and billable are locked. Take it off the invoice to
          change them.
        </p>
      )}
      {running && <p>The timer is running. Stop it to change the date or duration.</p>}
      <DateField
        label="Date"
        id="edit-entry_date"
        disabled={billed || running}
        error={problemAt(errors, "entry_date")}
        value={values.entry_date}
        onValueChange={(entry_date) => set({ entry_date })}
      />
      <ProjectPicker
        id="edit-project_id"
        disabled={billed}
        error={problemAt(errors, "project_id")}
        value={values.project_id}
        onValueChange={(project_id) => set({ project_id })}
      />
      {!running && (
        <DurationField
          id="edit-minutes"
          disabled={billed}
          error={problemAt(errors, "minutes")}
          value={values.duration}
          onValueChange={(duration) => set({ duration })}
        />
      )}
      <TextAreaField
        label="Note"
        rows={2}
        value={values.note}
        onValueChange={(note) => set({ note })}
      />
      <DecimalInput
        label={`Rate (${entry.currency} an hour)`}
        id="edit-hourly_rate"
        disabled={billed}
        description="Left empty, the project's rate."
        error={problemAt(errors, "hourly_rate")}
        value={values.rate}
        onValueChange={(rate) => set({ rate })}
      />
      <Field className="nx-check">
        <Checkbox
          disabled={billed}
          checked={values.is_billable}
          onCheckedChange={(checked) => set({ is_billable: checked === true })}
        >
          <CheckboxIndicator />
        </Checkbox>
        <FieldLabel>Billable</FieldLabel>
      </Field>
      {other && (
        <p className="nx-time-problem" role="alert">
          {other.message}
        </p>
      )}
      <div className="nx-dialog-actions">
        <Button onClick={onClose}>Cancel</Button>
        <Button type="submit" data-variant="solid">
          Save
        </Button>
      </div>
    </form>
  )
}

export function EntryDialog({ entry, onClose }: { entry: TimeListItem | null; onClose: () => void }) {
  // Kept while the dialog closes.
  const [shown, setShown] = useState(entry)
  if (entry && entry !== shown) setShown(entry)

  return (
    <Dialog open={Boolean(entry)} onOpenChange={(open) => !open && onClose()}>
      <DialogBackdrop />
      <DialogContent
        className="nx-time-dialog"
        // A changed date moves the entry, so what opened this may be a new element.
        finalFocus={() =>
          document.querySelector<HTMLElement>(`[data-entry="${shown?.id}"] button`) ??
          document.querySelector<HTMLElement>("h1")
        }
      >
        <DialogTitle>Edit time</DialogTitle>
        {shown && <EntryForm key={shown.id} entry={shown} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}
