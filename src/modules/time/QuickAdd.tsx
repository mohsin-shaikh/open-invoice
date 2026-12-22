import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldLabel } from "@ui-sdk/react/field"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { DateField, fieldId, problemAt, showProblems, TextField } from "../../core/fields"
import { FieldRow, type FormError } from "../../core/FormPage"
import { findField } from "../../core/invoices/findField"
import { today } from "../../core/read"
import { useStore } from "../../db/hooks"
import { formatDuration, parseDuration, saveTime } from "../../db/repos/time"
import { DurationField, ProjectPicker } from "./fields"
import { BAD_DURATION } from "./shared"

const LABELS = { project_id: "Project", entry_date: "Date", minutes: "Duration" }

export function QuickAdd({ project }: { project: string | null }) {
  const store = useStore()
  // Null follows today's date.
  const [date, setDate] = useState<string | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [duration, setDuration] = useState("")
  const [note, setNote] = useState("")
  const [billable, setBillable] = useState(true)
  const [errors, setErrors] = useState<FormError[]>([])
  const busy = useRef(false)
  const project_id = chosen ?? project

  const report = (found: FormError[]) => {
    setErrors(found)
    const first = Object.keys(LABELS).find((path) => problemAt(found, path))
    if (first) findField(`quick-${first}`)?.focus()
  }

  const add = async () => {
    if (busy.current) return
    const minutes = parseDuration(duration)
    if (minutes === null) return report([{ message: BAD_DURATION, fieldId: fieldId("minutes") }])
    busy.current = true
    try {
      await store.write((db, actor) =>
        saveTime(
          db,
          {
            project_id: project_id ?? "",
            entry_date: date ?? today(),
            minutes,
            description: note,
            hourly_rate: null,
            is_billable: billable,
          },
          actor,
        ),
      )
      toast(`Added ${formatDuration(minutes)}`)
      // Both stay for the next one.
      setChosen(project_id)
      setDuration("")
      setNote("")
      setErrors([])
      findField("quick-minutes")?.focus()
    } catch (error) {
      report(showProblems(error, LABELS))
    }
    busy.current = false
  }

  return (
    <form
      noValidate
      className="nx-section"
      aria-label="Add time"
      onSubmit={(event) => {
        event.preventDefault()
        void add()
      }}
    >
      <FieldRow>
        <DateField
          label="Date"
          id="quick-entry_date"
          error={problemAt(errors, "entry_date")}
          value={date ?? today()}
          onValueChange={setDate}
        />
        <ProjectPicker
          id="quick-project_id"
          error={problemAt(errors, "project_id")}
          value={project_id}
          onValueChange={setChosen}
        />
        <DurationField
          id="quick-minutes"
          error={problemAt(errors, "minutes")}
          value={duration}
          onValueChange={(value) => {
            setDuration(value)
            setErrors([])
          }}
        />
      </FieldRow>
      <TextField label="Note" autoComplete="off" value={note} onValueChange={setNote} />
      <div className="nx-quick-end">
        <Field className="nx-check">
          <Checkbox checked={billable} onCheckedChange={(checked) => setBillable(checked === true)}>
            <CheckboxIndicator />
          </Checkbox>
          <FieldLabel>Billable</FieldLabel>
        </Field>
        {/* A double click's second would take the focus back and submit the cleared form. */}
        <Button
          type="submit"
          onMouseDown={(event) => event.detail > 1 && event.preventDefault()}
          onClick={(event) => event.detail > 1 && event.preventDefault()}
        >
          Add time
        </Button>
      </div>
    </form>
  )
}
