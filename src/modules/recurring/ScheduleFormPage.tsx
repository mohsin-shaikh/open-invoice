import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useRef, useState } from "react"
import { flushSync } from "react-dom"
import { useLocation, useNavigate, useParams, useSearchParams } from "react-router"
import { DateField, SelectField, TextField, useLeaveGuard } from "../../core/fields"
import { FieldRow } from "../../core/FormPage"
import { DOCUMENT_FIELDS, namedProblem, type DraftProblem } from "../../core/invoices/draft"
import { DraftForm } from "../../core/invoices/DraftForm"
import { findField } from "../../core/invoices/findField"
import { useDraft } from "../../core/invoices/useDraft"
import { href } from "../../core/modules"
import { today, useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { useHeadingFocus } from "../../core/useHeadingFocus"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { getDocument, type DocumentDraft } from "../../db/repos/documents"
import { getParty } from "../../db/repos/parties"
import {
  FREQUENCIES,
  getSchedule,
  newSchedule,
  nextDate,
  occurrences,
  saveSchedule,
  scheduleDraft,
  scheduleFromInvoice,
  type Frequency,
  type ScheduleInput,
  type ScheduleRule,
  type ScheduleState,
} from "../../db/repos/schedules"
import type { Query } from "../../db/store"
import { useDueState } from "./dueDrafts"
import { listDates, scheduleName, UNITS } from "./schedule"

type Start = { input: ScheduleInput; title?: string; state?: ScheduleState } | null

const newStart = (key: string, client: string | null, invoice: string | null): Query<Start> => ({
  key: `schedule-new:${key}`,
  areas: [],
  read: (db) => {
    if (!invoice) return { input: newSchedule(db, { party_id: client, today: today() }) }
    if (getDocument(db, invoice)?.type !== "invoice") return null
    return { input: scheduleFromInvoice(db, invoice, today()) }
  },
})

const editStart = (key: string, id: string): Query<Start> => ({
  key: `schedule-edit:${id}:${key}`,
  areas: [],
  read: (db) => {
    const found = getSchedule(db, id)
    return found && { input: found, title: scheduleName(found), state: found.state }
  },
})

type Coming = { dates: string[]; due_date: string | null; clientArchived: boolean }

/** What saving would leave: its dates from the next on, and when the first one's invoice is due. */
const comingQuery = (
  rule: ScheduleRule & { id?: string },
  input: ScheduleInput,
): Query<Coming> => ({
  key: `schedule-coming:${JSON.stringify([rule, input.party_id, input.terms_days])}`,
  areas: ["parties", "settings"],
  daily: true,
  read: (db) => {
    const next = nextDate(db, rule, today())
    return {
      dates: next ? occurrences(rule, { from: next, count: 600 }) : [],
      due_date: next ? (scheduleDraft(db, { ...input, lines: [] }, next).due_date ?? null) : null,
      clientArchived: Boolean(input.party_id && getParty(db, input.party_id)?.archived_at),
    }
  },
})

/** Keeps the last answer while the next is read, so it doesn't blink as a date is typed. */
function useKept<T>(query: Query<T>) {
  const data = useRead(query)
  const [kept, setKept] = useState(data)
  if (data !== undefined && data !== kept) setKept(data)
  return data ?? kept
}

const OWN_FIELDS: Record<string, string> = {
  interval_count: "The number to repeat every",
  frequency: "The period",
  start_date: "The start date",
  end_date: "The end date",
  terms_days: "Payment terms",
}

const ownId = (field: string) => `f-${field}`

function named(lines: DocumentDraft["lines"], problem: { field: string; message: string }) {
  const { field, message } = problem
  if (field === "party_id") {
    return { path: field, fieldId: DOCUMENT_FIELDS.party_id.id, message: "Choose a client." }
  }
  const label = OWN_FIELDS[field]
  if (label) return { path: field, fieldId: ownId(field), message: `${label} ${message}.` }
  return namedProblem(lines, problem)
}

/** Whether a problem is written beside its field, rather than by the Save button. */
const besideField = ({ path, fieldId }: DraftProblem) =>
  path === "party_id" || path in OWN_FIELDS || fieldId.startsWith("f-line-") || fieldId === "f-discount"

function focusFirst(problems: readonly DraftProblem[]) {
  const fields = problems.flatMap((problem) => findField(problem.fieldId) ?? [])
  fields.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
  fields[0]?.focus()
}

const written = <T extends { value: string }>(discount: T | null | undefined) =>
  discount?.value.trim() ? discount : null

const wholeDays = (text: string) =>
  /^\d+$/.test(text.trim()) && Number(text) <= 3650 ? Number(text) : null

type FormProps = { initial: ScheduleInput; title?: string; state?: ScheduleState }

function ScheduleForm({ initial, title, state }: FormProps) {
  const store = useStore()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const heading = useHeadingFocus()
  const due = useDueState()
  const editing = Boolean(initial.id)

  const form = useDraft({
    type: "invoice",
    party_id: initial.party_id,
    currency: initial.currency,
    po_number: initial.po_number,
    discount: initial.discount,
    is_exempt: initial.is_exempt,
    notes: initial.notes,
    terms: initial.terms,
    lines: initial.lines,
  })
  const { draft, latest, set } = form
  const [startDraft] = useState(() => JSON.stringify(draft))
  const [start] = useState(() => ({
    name: initial.name,
    every: String(initial.interval_count),
    frequency: initial.frequency,
    start_date: initial.start_date,
    end_date: initial.end_date ?? "",
    terms_days: initial.terms_days === null ? "" : String(initial.terms_days),
  }))
  const [own, setOwn] = useState(start)
  const [partly, setPartly] = useState({ start_date: false, end_date: false })
  const [problems, setProblems] = useState<DraftProblem[]>([])
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)

  const change = <K extends keyof typeof own>(key: K, value: (typeof own)[K]) =>
    setOwn((current) => ({ ...current, [key]: value }))

  const dirty =
    JSON.stringify(own) !== JSON.stringify(start) ||
    JSON.stringify(draft) !== startDraft ||
    partly.start_date ||
    partly.end_date
  const guard = useLeaveGuard(dirty, own.name.trim() || "this recurring invoice")

  const inputOf = (lines: DocumentDraft): ScheduleInput => ({
    id: initial.id,
    name: own.name.trim(),
    party_id: lines.party_id ?? null,
    frequency: own.frequency,
    interval_count: Number(own.every.trim()),
    start_date: own.start_date,
    end_date: own.end_date || null,
    currency: lines.currency!,
    terms_days: own.terms_days.trim() ? Number(own.terms_days.trim()) : null,
    po_number: lines.po_number ?? null,
    discount: written(lines.discount),
    is_exempt: lines.is_exempt ?? false,
    notes: lines.notes ?? null,
    terms: lines.terms ?? null,
    lines: lines.lines.map((line) => ({ ...line, discount: written(line.discount) })),
  })

  const current = inputOf(draft)
  const coming = useKept(
    comingQuery(
      {
        id: initial.id,
        frequency: current.frequency,
        interval_count: current.interval_count,
        start_date: current.start_date,
        end_date: current.end_date,
      },
      // Terms that can't be read yet show the client's.
      { ...current, terms_days: wholeDays(own.terms_days) },
    ),
  )

  const now = today()
  const yearAgo = `${Number(now.slice(0, 4)) - 1}${now.slice(4)}`
  const tooOld =
    own.start_date !== "" &&
    own.start_date < yearAgo &&
    !(editing && own.start_date === initial.start_date)
  const stopped = state === "paused" || state === "archived"
  const dates = tooOld ? [] : (coming?.dates ?? [])
  const atOnce = stopped || coming?.clientArchived ? [] : dates.filter((date) => date <= now)
  const later = dates.filter((date) => !atOnce.includes(date)).slice(0, 3)

  const report = (found: DraftProblem[]) => {
    flushSync(() => setProblems(found))
    focusFirst(found)
  }

  const save = async () => {
    if (busy.current) return
    const unfinished = (["start_date", "end_date"] as const)
      .filter((key) => partly[key])
      .map((key) => ({
        path: key,
        fieldId: ownId(key),
        message: `${OWN_FIELDS[key]} is only partly typed.`,
      }))
    const typed = [...unfinished, ...form.typing]
    if (typed.length) return report(typed)
    busy.current = true
    setSaving(true)
    const input = inputOf(latest())
    try {
      due.state.forget()
      const saved = await store.write((db, actor) => {
        // Left empty, it's named after its client.
        const name = input.name || (getParty(db, input.party_id ?? "")?.name ?? "")
        return { name, id: saveSchedule(db, { ...input, name }, today(), actor) }
      })
      guard.allow()
      toast(`Saved ${saved.name}`)
      void navigate(href(`recurring/${saved.id}`))
    } catch (error) {
      busy.current = false
      setSaving(false)
      if (error instanceof ValidationError) {
        report(error.problems.map((problem) => named(latest().lines, problem)))
      } else {
        console.error(error)
        report([{ path: "", fieldId: "", message: "Couldn't save. Try again." }])
      }
    }
  }

  const problem = (path: string) => problems.find((found) => found.path === path)?.message
  const elsewhere = problems.filter((found) => !besideField(found))

  const cancel = () => {
    const client = params.get("client")
    const invoice = params.get("invoice")
    const back = initial.id
      ? `recurring/${initial.id}`
      : invoice
        ? `invoices/${invoice}`
        : client
          ? `clients/${client}`
          : "recurring"
    void navigate(href(back))
  }

  const fields = (
    <>
      {!draft.party_id && problem("party_id") && (
        <p className="nx-field-problem" role="alert">
          {problem("party_id")}
        </p>
      )}
      <TextField
        label="Name"
        id={ownId("name")}
        autoComplete="off"
        description="Left empty, it takes the client's name."
        value={own.name}
        onValueChange={(name) => change("name", name)}
      />
      <FieldRow>
        <TextField
          label="Repeat every"
          id={ownId("interval_count")}
          error={problem("interval_count")}
          inputMode="numeric"
          autoComplete="off"
          value={own.every}
          onValueChange={(every) => change("every", every)}
        />
        <SelectField
          label="Period"
          id={ownId("frequency")}
          error={problem("frequency")}
          value={own.frequency}
          options={FREQUENCIES.map((value) => ({
            value,
            label: own.every.trim() === "1" ? UNITS[value] : `${UNITS[value]}s`,
          }))}
          onValueChange={(value) => change("frequency", value as Frequency)}
        />
      </FieldRow>
      <FieldRow>
        {(["start_date", "end_date"] as const).map((key) => (
          <DateField
            key={key}
            label={key === "start_date" ? "Start date" : "End date"}
            description={key === "end_date" ? "Optional. This date is included." : undefined}
            id={ownId(key)}
            error={problem(key)}
            value={own[key]}
            onValueChange={(value) => change(key, value)}
            onIncompleteChange={(incomplete) =>
              setPartly((current) => ({ ...current, [key]: incomplete }))
            }
          />
        ))}
      </FieldRow>
      <TextField
        label="Payment terms (days)"
        id={ownId("terms_days")}
        error={problem("terms_days")}
        inputMode="numeric"
        autoComplete="off"
        description="Left empty, the client's terms."
        value={own.terms_days}
        onValueChange={(value) => change("terms_days", value)}
      />
      <div className="nx-coming" aria-live="polite">
        {tooOld && <p>The start date can't be more than a year back.</p>}
        {atOnce.length > 0 && (
          <p>
            <strong>
              Saving creates {atOnce.length === 1 ? "1 draft" : `${atOnce.length} drafts`} right
              away
            </strong>
            ,{" "}
            {atOnce.length <= 12
              ? `for ${listDates(atOnce)}.`
              : `one for every date from ${listDates([atOnce[0]])} to ${listDates([atOnce.at(-1)!])}.`}
          </p>
        )}
        {later.length > 0 && (
          <p>
            {atOnce.length ? "Then" : "Next dates"}: {listDates(later)}.
          </p>
        )}
        {coming && !tooOld && !dates.length && editing && own.start_date && <p>No dates left.</p>}
        {stopped && (
          <p>
            It's {state}, so nothing is created until you{" "}
            {state === "paused" ? "resume" : "restore"} it. Dates that pass are skipped.
          </p>
        )}
        {coming?.clientArchived && !stopped && (
          <p>Its client is archived, so nothing is created until they're unarchived.</p>
        )}
      </div>
      {editing && <p className="nx-muted">Changes affect only drafts created from now on.</p>}
    </>
  )

  return (
    <div className="nx-page nx-editor-page">
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          {title ? `Edit ${title}` : "New recurring invoice"}
        </h1>
      </div>
      <DraftForm
        // The dates only the preview needs: what the next invoice would carry.
        form={{
          ...form,
          draft: {
            ...draft,
            issue_date: dates[0] ?? (own.start_date || null),
            due_date: coming?.due_date ?? null,
          },
        }}
        label="Recurring invoice"
        problems={[...form.typing, ...problems]}
        dates={fields}
        reference={
          <TextField
            label="PO number"
            autoComplete="off"
            value={draft.po_number ?? ""}
            onValueChange={(po_number) => set({ po_number })}
          />
        }
        onSubmit={() => void save()}
      >
        {elsewhere.length > 0 && (
          <div className="nx-field-problem" role="alert">
            {elsewhere.map((found) => (
              <p key={found.message}>{found.message}</p>
            ))}
          </div>
        )}
        <div className="nx-savebar">
          <Button onClick={cancel}>Cancel</Button>
          <Button type="submit" data-variant="solid" disabled={saving}>
            Save
          </Button>
        </div>
      </DraftForm>
      {guard.dialog}
    </div>
  )
}

function Loaded({ query, missing }: { query: Query<Start>; missing: "Invoice" | "Schedule" }) {
  // What the form opened with; later changes elsewhere don't reload it.
  const [initialQuery] = useState(query)
  const start = useRead(initialQuery)
  if (start === undefined) return null
  if (!start) {
    return missing === "Invoice" ? (
      <RecordNotFound title="Invoice not found" list="Invoices" path="invoices" />
    ) : (
      <RecordNotFound title="Recurring invoice not found" list="Recurring" path="recurring" />
    )
  }
  return <ScheduleForm initial={start.input} title={start.title} state={start.state} />
}

export function NewSchedulePage() {
  const [params] = useSearchParams()
  const { key } = useLocation()
  const query = newStart(key, params.get("client"), params.get("invoice"))
  return <Loaded key={key} query={query} missing="Invoice" />
}

export function EditSchedulePage() {
  const { id = "" } = useParams()
  const { key } = useLocation()
  return <Loaded key={`${id} ${key}`} query={editStart(key, id)} missing="Schedule" />
}
