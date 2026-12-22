import type { Discount } from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { row, rows, transaction, update, type Row } from "../query.ts"
import type { Query } from "../store.ts"
import {
  addDays,
  check,
  find,
  isDate,
  setArchived,
  syncChildren,
  upsert,
  ValidationError,
  type ProblemInput,
} from "./common.ts"
import {
  addEvent,
  blankDraft,
  draftOf,
  draftTotal,
  getDocument,
  lineLabels,
  listDocuments,
  malformed,
  newLines,
  READS,
  saveDraft,
  termsDays,
  type DocumentDraft,
  type DocumentListItem,
  type DraftLine,
  type LineKind,
} from "./documents.ts"
import { getSetting } from "./settings.ts"

export const FREQUENCIES = ["weekly", "monthly", "quarterly", "yearly"] as const
export type Frequency = (typeof FREQUENCIES)[number]

export type ScheduleRule = {
  frequency: Frequency
  interval_count: number
  start_date: string
  end_date?: string | null
}

/** The whole schedule: anything left empty is cleared. */
export type ScheduleInput = {
  id?: string
  name: string
  party_id: string | null
  frequency: Frequency
  interval_count: number
  start_date: string
  end_date: string | null
  currency: string
  /** Null uses the client's terms, else the business's. */
  terms_days: number | null
  po_number: string | null
  discount: Discount | null
  is_exempt: boolean
  notes: string | null
  terms: string | null
  lines: DraftLine[]
}

export type ScheduleState = "active" | "paused" | "ended" | "archived"

export type ScheduleListItem = {
  id: string
  name: string
  party_id: string
  party_name: string
  frequency: Frequency
  interval_count: number
  start_date: string
  end_date: string | null
  currency: string
  /** Under today's taxes. Null if the lines can't be added up. */
  total: number | null
  state: ScheduleState
  next_date: string | null
  /** The last date a draft was created for, whether or not the draft still exists. */
  last_date: string | null
  paused_at: string | null
  archived_at: string | null
}

export type ScheduleDetails = ScheduleListItem & ScheduleInput & { invoices: DocumentListItem[] }

export type DueDrafts = {
  created: { document_id: string; schedule_id: string; date: string }[]
  failed: { schedule_id: string; message: string }[]
}

const MONTHS = { monthly: 1, quarterly: 3, yearly: 12 }
const MAX_INTERVAL = 99
const MAX_TERMS_DAYS = 3650

/** The same day some months later, or that month's last day if it has no such day. */
function addMonths(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number)
  const result = new Date(Date.UTC(year, month + months, 0))
  result.setUTCDate(Math.min(day, result.getUTCDate()))
  return result.toISOString().slice(0, 10)
}

const usableInterval = (n: number) => Number.isInteger(n) && n >= 1 && n <= MAX_INTERVAL

/** Up to `count` of a rule's dates from `from` on. Nothing for a rule that can't be read. */
export function occurrences(rule: ScheduleRule, { from, count }: { from: string; count: number }) {
  const { frequency, interval_count, start_date, end_date } = rule
  const dates: string[] = []
  if (!isDate(start_date) || !isDate(from) || !usableInterval(interval_count)) return dates
  if (!FREQUENCIES.includes(frequency)) return dates
  // Always counted from the start, so the 31st comes back after a shorter month.
  const nth = (n: number) =>
    frequency === "weekly"
      ? addDays(start_date, 7 * interval_count * n)
      : addMonths(start_date, MONTHS[frequency] * interval_count * n)
  // No period is longer than this, so this many of them can't pass `from`.
  const longest = interval_count * (frequency === "weekly" ? 7 : 31 * MONTHS[frequency])
  const days = (Date.parse(from) - Date.parse(start_date)) / 86_400_000
  for (let n = Math.max(0, Math.floor(days / longest)); dates.length < count; n++) {
    const date = nth(n)
    if (!isDate(date) || (end_date && date > end_date)) break
    if (date >= from) dates.push(date)
  }
  return dates
}

const dateFrom = (rule: ScheduleRule, from: string) =>
  occurrences(rule, { from, count: 1 })[0] ?? null

// Read from history, which outlives the drafts: deleting one must not free its date.
const CREATED = `SELECT json_extract(data, '$.schedule_id') AS id,
  max(json_extract(data, '$.date')) AS date FROM events WHERE type = 'created_by_schedule'`

const lastDate = (db: Database, id: string) =>
  row<{ date: string | null }>(db, `${CREATED} AND json_extract(data, '$.schedule_id') = ?`, [id])!
    .date

/** The `next_date` that saving this would leave. */
export function nextDate(
  db: Database,
  input: ScheduleRule & { id?: string },
  today: string
): string | null {
  const current = input.id ? find(db, "schedules", input.id) : undefined
  if (!current) return dateFrom(input, input.start_date)
  const unchanged =
    current.frequency === input.frequency &&
    current.interval_count === input.interval_count &&
    current.start_date === input.start_date &&
    current.end_date === (input.end_date || null)
  if (unchanged) return current.next_date as string | null
  // An edit makes nothing up: only dates that were already waiting can be before today.
  const waiting = current.next_date as string | null
  let from = waiting && waiting < today ? waiting : today
  const last = lastDate(db, String(current.id))
  if (last && last >= from) from = addDays(last, 1)
  return dateFrom(input, from)
}

/** A new monthly schedule with one empty line and the client's defaults. Not saved. */
export function newSchedule(
  db: Database,
  { party_id = null, today }: { party_id?: string | null; today: string }
): ScheduleInput {
  return {
    name: "",
    ...blankDraft(db, party_id),
    frequency: "monthly",
    interval_count: 1,
    start_date: today,
    end_date: null,
    terms_days: null,
    po_number: null,
    discount: null,
    notes: getSetting(db, "notes") || null,
    terms: getSetting(db, "terms") || null,
  }
}

/** A monthly schedule like this invoice, starting the month after it and after today. Not saved. */
export function scheduleFromInvoice(
  db: Database,
  invoice_id: string,
  today: string
): ScheduleInput {
  const invoice = getDocument(db, invoice_id)
  if (!invoice) throw new Error(`No document ${invoice_id}`)
  if (invoice.type !== "invoice") {
    throw new ValidationError([{ field: "invoice_id", message: "isn't an invoice" }])
  }
  const draft = draftOf(invoice)
  const issued = invoice.issue_date ?? today
  const later = issued > today ? issued : today
  const rule = { frequency: "monthly", interval_count: 1, start_date: issued } as const
  return {
    name: "",
    party_id: invoice.party_id,
    frequency: "monthly",
    interval_count: 1,
    start_date: dateFrom(rule, addMonths(`${later.slice(0, 8)}01`, 1))!,
    end_date: null,
    currency: invoice.currency,
    terms_days: null,
    po_number: invoice.po_number,
    discount: draft.discount ?? null,
    is_exempt: invoice.is_exempt,
    notes: invoice.notes,
    terms: invoice.terms,
    lines: newLines(draft.lines),
  }
}

/** The invoice a schedule would create for a date. Not saved. */
export function scheduleDraft(db: Database, input: ScheduleInput, date: string): DocumentDraft {
  const { party_id, currency, po_number, discount, is_exempt, notes, terms, lines } = input
  return {
    type: "invoice",
    party_id,
    issue_date: date,
    due_date: addDays(date, input.terms_days ?? termsDays(db, party_id)),
    currency,
    po_number,
    discount,
    is_exempt,
    notes,
    terms,
    lines: newLines(lines),
  }
}

function scheduleProblems(
  db: Database,
  input: ScheduleInput,
  current: Row | undefined,
  today: string
) {
  const { currency, discount, lines, start_date, end_date, terms_days } = input
  const problems: ProblemInput[] = malformed({ type: "invoice", currency, discount, lines })
  const problem = (field: string, message: string) => problems.push({ field, message })

  const party = input.party_id ? find(db, "parties", input.party_id) : undefined
  if (!party?.is_client) problem("party_id", "is required")
  if (!FREQUENCIES.includes(input.frequency)) {
    problem("frequency", "must be weekly, monthly, quarterly or yearly")
  }
  if (!usableInterval(input.interval_count)) {
    problem("interval_count", `must be a whole number from 1 to ${MAX_INTERVAL}`)
  }
  if (!isDate(start_date)) {
    problem("start_date", "must be a date")
  } else if (start_date !== current?.start_date && start_date < addMonths(today, -12)) {
    // A schedule that has simply run for years can still be edited.
    problem("start_date", "can't be more than a year back")
  }
  if (end_date && !isDate(end_date)) problem("end_date", "must be a date")
  else if (end_date && end_date < start_date) problem("end_date", "is before the start date")
  if (
    terms_days !== null &&
    !(Number.isInteger(terms_days) && terms_days >= 0 && terms_days <= MAX_TERMS_DAYS)
  ) {
    problem("terms_days", `must be a whole number from 0 to ${MAX_TERMS_DAYS}`)
  }
  if (!lines.length) problem("lines", "needs at least one line")
  lines.forEach((line, i) => {
    if (!lineLabels(db, line).name.trim()) problem(`lines[${i}].name`, "is required")
    if (!line.quantity?.trim()) problem(`lines[${i}].quantity`, "is required")
    if (!line.unit_price?.trim()) problem(`lines[${i}].unit_price`, "is required")
  })
  return problems
}

export function saveSchedule(
  db: Database,
  input: ScheduleInput,
  today: string,
  actor = "local"
) {
  return transaction(db, () => {
    if (!isDate(today)) check([{ field: "today", message: "must be a date" }])
    const current = input.id ? find(db, "schedules", input.id) : undefined
    check(scheduleProblems(db, input, current, today))
    // Refuses amounts too large to add up.
    draftTotal(db, scheduleDraft(db, input, input.start_date))

    const values = {
      party_id: input.party_id,
      name: input.name.trim(),
      frequency: input.frequency,
      interval_count: input.interval_count,
      start_date: input.start_date,
      next_date: nextDate(db, input, today),
      end_date: input.end_date || null,
      currency: input.currency,
      terms_days: input.terms_days,
      po_number: input.po_number?.trim() || null,
      discount_type: input.discount?.type ?? null,
      discount_value: input.discount?.value.trim() || null,
      is_exempt: input.is_exempt,
      notes: input.notes || null,
      terms: input.terms || null,
    }
    const id = upsert(db, "schedules", input.id, values, actor)
    syncChildren(db, {
      table: "schedule_lines",
      parent: "schedule_id",
      parentId: id,
      actor,
      values: input.lines.map((line, sort_order) => ({
        id: line.id,
        sort_order,
        kind: line.kind ?? "item",
        item_id: line.item_id || null,
        name: line.name ?? "",
        description: line.description || null,
        quantity: line.quantity?.trim() || null,
        unit_label: line.unit_label || null,
        unit_price: line.unit_price?.trim() || null,
        discount_type: line.discount?.type ?? null,
        discount_value: line.discount?.value.trim() || null,
        tax_group_id: line.tax_group_id || null,
      })),
    })
    return id
  })
}

function requireSchedule(db: Database, id: string) {
  const found = find(db, "schedules", id)
  if (!found) throw new Error(`No schedule ${id}`)
  return found
}

const ruleOf = (schedule: Row) => schedule as unknown as ScheduleRule

export function pauseSchedule(db: Database, id: string, actor = "local") {
  transaction(db, () => {
    if (requireSchedule(db, id).paused_at) return
    update(db, "schedules", id, { paused_at: new Date().toISOString() }, actor)
  })
}

function localDay(timestamp: unknown) {
  const at = new Date(String(timestamp))
  const two = (n: number) => String(n).padStart(2, "0")
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}

/** Its next date from today on: the ones that passed while it was stopped are skipped. */
function dateAfterStop(schedule: Row, stoppedAt: unknown, today: string) {
  if (!isDate(today)) check([{ field: "today", message: "must be a date" }])
  const waiting = schedule.next_date as string | null
  // Nothing passed if it was stopped today, so undoing that keeps what was already waiting.
  if (localDay(stoppedAt) === today) return waiting
  return waiting && dateFrom(ruleOf(schedule), waiting > today ? waiting : today)
}

/** Skips the dates that passed while it was paused. */
export function resumeSchedule(db: Database, id: string, today: string, actor = "local") {
  transaction(db, () => {
    const current = requireSchedule(db, id)
    const next_date = dateAfterStop(current, current.paused_at, today)
    if (current.paused_at) update(db, "schedules", id, { paused_at: null, next_date }, actor)
  })
}

/** Restoring one skips the dates that passed while it was archived. */
export function archiveSchedule(
  db: Database,
  id: string,
  archived: boolean,
  today: string,
  actor = "local"
) {
  transaction(db, () => {
    const current = requireSchedule(db, id)
    const next_date = dateAfterStop(current, current.archived_at, today)
    if (!archived && current.archived_at) update(db, "schedules", id, { next_date }, actor)
    setArchived(db, "schedules", id, archived, actor)
  })
}

const toLine = (found: Row): DraftLine => ({
  id: String(found.id),
  kind: found.kind as LineKind,
  item_id: found.item_id as string | null,
  name: String(found.name),
  description: found.description as string | null,
  quantity: found.quantity as string | null,
  unit_label: found.unit_label as string | null,
  unit_price: found.unit_price as string | null,
  discount: toDiscount(found),
  tax_group_id: found.tax_group_id as string | null,
})

const toDiscount = (found: Row): Discount | null =>
  found.discount_type
    ? { type: found.discount_type as Discount["type"], value: String(found.discount_value ?? "") }
    : null

/** A stored schedule in the shape that saves it. */
function inputOf(db: Database, found: Row): ScheduleInput {
  const lines = rows(
    db,
    "SELECT * FROM schedule_lines WHERE schedule_id = ? ORDER BY sort_order, id",
    [found.id]
  )
  return {
    id: String(found.id),
    name: String(found.name),
    party_id: String(found.party_id),
    frequency: found.frequency as Frequency,
    interval_count: Number(found.interval_count),
    start_date: String(found.start_date),
    end_date: found.end_date as string | null,
    currency: String(found.currency),
    terms_days: found.terms_days as number | null,
    po_number: found.po_number as string | null,
    discount: toDiscount(found),
    is_exempt: Boolean(found.is_exempt),
    notes: found.notes as string | null,
    terms: found.terms as string | null,
    lines: lines.map(toLine),
  }
}

function totalOf(db: Database, input: ScheduleInput) {
  try {
    return draftTotal(db, scheduleDraft(db, input, input.start_date))
  } catch (error) {
    // Bad data mustn't take the list down, where its failure is shown.
    console.error(error)
    return null
  }
}

const stateOf = (found: Row): ScheduleState =>
  found.archived_at ? "archived" : found.paused_at ? "paused" : found.next_date ? "active" : "ended"

function listItem(
  db: Database,
  found: Row,
  input: ScheduleInput,
  last_date: string | null
): ScheduleListItem {
  const { id, name, frequency, interval_count, start_date, end_date, currency } = input
  return {
    id: id!,
    name,
    party_id: input.party_id!,
    party_name: String(found.party_name),
    frequency,
    interval_count,
    start_date,
    end_date,
    currency,
    total: totalOf(db, input),
    state: stateOf(found),
    next_date: found.next_date as string | null,
    last_date,
    paused_at: found.paused_at as string | null,
    archived_at: found.archived_at as string | null,
  }
}

const selectSchedules = (db: Database, where: string, params: SqlValue[]) =>
  rows(
    db,
    `SELECT s.*, p.name AS party_name FROM schedules s JOIN parties p ON p.id = s.party_id
     WHERE ${where}
     ORDER BY s.next_date IS NULL, s.next_date, s.name COLLATE NOCASE, p.name COLLATE NOCASE, s.id`,
    params
  )

/** Every schedule, archived ones too, the next due first. */
export function listSchedules(db: Database, { partyId }: { partyId?: string } = {}) {
  const found = partyId
    ? selectSchedules(db, "s.party_id = ?", [partyId])
    : selectSchedules(db, "1", [])
  const last = new Map(
    rows<{ id: string; date: string }>(db, `${CREATED} GROUP BY 1`).map((r) => [r.id, r.date])
  )
  return found.map((schedule) =>
    listItem(db, schedule, inputOf(db, schedule), last.get(String(schedule.id)) ?? null)
  )
}

export function getSchedule(db: Database, id: string): ScheduleDetails | null {
  const [found] = selectSchedules(db, "s.id = ?", [id])
  if (!found) return null
  const input = inputOf(db, found)
  return {
    ...input,
    ...listItem(db, found, input, lastDate(db, id)),
    invoices: listDocuments(db, { scheduleId: id }),
  }
}

const enabled = (db: Database) => getSetting(db, "modules").includes("recurring")

const DUE = `FROM schedules s JOIN parties p ON p.id = s.party_id
  WHERE s.next_date <= ? AND s.paused_at IS NULL AND s.archived_at IS NULL AND p.archived_at IS NULL`

/** The schedules `createDueDrafts` would run. */
export const dueSchedules = (db: Database, today: string) =>
  enabled(db)
    ? rows<{ id: string }>(db, `SELECT s.id ${DUE} ORDER BY s.next_date, s.id`, [today]).map(
        ({ id }) => id
      )
    : []

export const hasDue = (db: Database, today: string) => dueSchedules(db, today).length > 0

/** A draft for every date of one schedule that has come, moving it past them. */
function runSchedule(db: Database, id: string, today: string, actor: string) {
  const found = requireSchedule(db, id)
  const input = inputOf(db, found)
  let date = found.next_date as string | null
  if (!isDate(input.start_date) || !isDate(date!) || !usableInterval(input.interval_count)) {
    throw new Error("The schedule's dates can't be read")
  }
  const created: DueDrafts["created"] = []
  while (date && date <= today && !(input.end_date && date > input.end_date)) {
    const draft = { ...scheduleDraft(db, input, date), schedule_id: id, schedule_date: date }
    const document_id = saveDraft(db, draft, actor)
    const data = { schedule_id: id, date, name: input.name }
    addEvent(db, find(db, "documents", document_id)!, "created_by_schedule", data, actor)
    created.push({ document_id, schedule_id: id, date })
    // Always later than the last, so this ends.
    date = dateFrom(input, addDays(date, 1))
  }
  if (date && input.end_date && date > input.end_date) date = null
  update(db, "schedules", id, { next_date: date }, actor)
  return created
}

/**
 * Creates the drafts that are due. A schedule that fails gets none of its own and keeps its
 * `next_date`, so it's tried again; the others are unaffected.
 */
export function createDueDrafts(db: Database, today: string, actor = "local"): DueDrafts {
  if (!isDate(today)) check([{ field: "today", message: "must be a date" }])
  const result: DueDrafts = { created: [], failed: [] }
  transaction(db, () => {
    for (const id of dueSchedules(db, today)) {
      try {
        result.created.push(...transaction(db, () => runSchedule(db, id, today, actor)))
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        result.failed.push({ schedule_id: id, message })
      }
    }
  })
  return result
}

export const schedulesQuery = ({ partyId }: { partyId?: string } = {}): Query<
  ScheduleListItem[]
> => ({
  key: `schedules:${partyId ?? ""}`,
  areas: ["schedules", "parties", "taxes", "events", "settings"],
  read: (db) => listSchedules(db, { partyId }),
})

export const scheduleQuery = (id: string): Query<ScheduleDetails | null> => ({
  key: `schedule:${id}`,
  areas: [...READS, "schedules", "taxes", "events", "settings"],
  daily: true,
  read: (db) => getSchedule(db, id),
})
