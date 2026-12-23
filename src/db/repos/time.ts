import { divideRounded, parseDecimal, pow10 } from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { insert, rows, transaction } from "../query.ts"
import type { Area, Query } from "../store.ts"
import { check, find, isDate, localDay, organizationId, text, upsert, type ProblemInput } from "./common.ts"
import { READS } from "./documents.ts"
import { rateProblem, running, runningId, stopTimer, TIME_SELECT, timeAmount, type TimeRow } from "./work.ts"

export { stopTimer }

const DAY = 24 * 60

export type TimeInput = {
  id?: string
  project_id: string
  entry_date: string
  minutes: number
  description: string | null
  /** Its own rate. Empty takes the project's. */
  hourly_rate: string | null
  is_billable: boolean
}

export type DeletedTime = Omit<TimeInput, "id"> & { started_at: string | null; ended_at: string | null }

export type TimeListItem = {
  id: string
  project_id: string
  project_name: string
  party_id: string
  party_name: string
  currency: string
  entry_date: string
  minutes: number
  description: string | null
  hourly_rate: string | null
  /** The rate used: the invoice line's once billed, else its own, else the project's. */
  rate: string | null
  /** As a line of its own would come to. Null without a rate. */
  amount: number | null
  is_billable: boolean
  /** Set on a timer's entry. It's running while `ended_at` is null. */
  started_at: string | null
  ended_at: string | null
  /** The invoice it's on, its number and its state. */
  document_id: string | null
  document_number: string | null
  document_state: string | null
}

export type TimeFilter = { projectId?: string; partyId?: string; from?: string; to?: string }

const PATTERNS = {
  clock: /^(\d*):([0-5]\d)$/,
  units: /^(?:(\d+(?:\.\d*)?|\.\d+)\s*h)?\s*(?:(\d+)\s*m?)?$/,
}

const fromHours = (value: string) => {
  const { units, scale } = parseDecimal(value, "minutes")
  return divideRounded(units * 60n, pow10(scale))
}

/** "1:30", "1.5" (hours), "90m" or "1h 30m" in minutes, or null. The range isn't checked. */
export function parseDuration(value: string): number | null {
  const typed = value.trim().toLowerCase()
  if (!typed || typed.length > 20) return null
  let minutes: bigint
  const clock = PATTERNS.clock.exec(typed)
  const units = PATTERNS.units.exec(typed)
  if (clock) minutes = BigInt(clock[1]) * 60n + BigInt(clock[2])
  else if (/^(\d+(\.\d*)?|\.\d+)$/.test(typed)) minutes = fromHours(typed)
  // Without an "h", the minutes need their "m": "90" alone is hours.
  else if (units && (units[1] !== undefined || typed.endsWith("m"))) {
    minutes = (units[1] ? fromHours(units[1]) : 0n) + BigInt(units[2] ?? 0)
  } else return null
  return minutes <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(minutes) : null
}

export const formatDuration = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`

/** The project new time would go on, or what's wrong with it. */
function projectProblem(db: Database, projectId: string) {
  const project = projectId ? find(db, "projects", projectId) : undefined
  if (!project) return "is required"
  return project.archived_at ? "is archived" : null
}

export function saveTime(db: Database, input: TimeInput, actor = "local") {
  return transaction(db, () => {
    const current = input.id ? find(db, "time_entries", input.id) : undefined
    const problems: ProblemInput[] = []
    const problem = (field: string, message: string) => problems.push({ field, message })
    const values = {
      project_id: input.project_id,
      entry_date: input.entry_date,
      minutes: input.minutes,
      description: text(input.description),
      hourly_rate: text(input.hourly_rate),
      is_billable: Number(input.is_billable),
    }
    const changed = (column: keyof typeof values) => !current || current[column] !== values[column]
    const timing = Boolean(current?.started_at) && current?.ended_at === null

    const wrong = projectProblem(db, input.project_id)
    if (wrong && (wrong !== "is archived" || changed("project_id"))) problem("project_id", wrong)
    if (!isDate(input.entry_date)) problem("entry_date", "must be a date")
    else if (timing && changed("entry_date")) problem("entry_date", "is the day the timer started")
    if (timing) {
      if (changed("minutes")) problem("minutes", "can't be typed while the timer is running")
    } else if (changed("minutes")) {
      // A stopped timer can be longer, and keeps that until the minutes are typed over.
      if (!Number.isInteger(input.minutes) || input.minutes < 1 || input.minutes > DAY) {
        problem("minutes", "must be from 1 minute to 24 hours")
      }
    }
    const invalid = changed("hourly_rate") && rateProblem(values.hourly_rate, "USD")
    if (invalid) problem("hourly_rate", invalid)
    if (current?.document_line_id) {
      for (const column of ["project_id", "entry_date", "minutes", "hourly_rate", "is_billable"] as const) {
        if (changed(column)) problem(column, "can't change while the entry is on an invoice")
      }
    }
    check(problems)
    return upsert(db, "time_entries", input.id, values, actor)
  })
}

function requireEntry(db: Database, id: string) {
  const found = find(db, "time_entries", id)
  if (!found) throw new Error(`No time entry ${id}`)
  return found
}

// A delete has no row to put the actor on, so its history keeps the last writer's.
export function deleteTime(db: Database, id: string, _actor = "local"): DeletedTime {
  return transaction(db, () => {
    const found = requireEntry(db, id)
    if (found.document_line_id) {
      check([{ field: "id", message: "is on an invoice: take it off there first" }])
    }
    db.run("DELETE FROM time_entries WHERE id = ?", [id])
    return {
      project_id: String(found.project_id),
      entry_date: String(found.entry_date),
      minutes: Number(found.minutes),
      description: found.description as string | null,
      hourly_rate: found.hourly_rate as string | null,
      is_billable: Boolean(found.is_billable),
      started_at: found.started_at as string | null,
      ended_at: found.ended_at as string | null,
    }
  })
}

/** The same values under a new ID, not on any invoice. */
export function restoreTime(db: Database, deleted: DeletedTime, actor = "local") {
  return transaction(db, () => {
    if (deleted.started_at && !deleted.ended_at && runningId(db)) {
      check([{ field: "started_at", message: "can't come back while another timer is running" }])
    }
    const values = { organization_id: organizationId(db), ...deleted }
    return insert(db, "time_entries", values, actor)
  })
}

export function startTimer(
  db: Database,
  input: { project_id: string; description?: string | null; is_billable?: boolean },
  now: Date,
  actor = "local"
) {
  return transaction(db, () => {
    const wrong = projectProblem(db, input.project_id)
    if (wrong) check([{ field: "project_id", message: wrong }])
    stopTimer(db, now, actor)
    const values = {
      organization_id: organizationId(db),
      project_id: input.project_id,
      description: text(input.description),
      entry_date: localDay(now),
      started_at: now.toISOString(),
      is_billable: input.is_billable ?? true,
    }
    return insert(db, "time_entries", values, actor)
  })
}

/** Deletes the running entry, if any. */
export function discardTimer(db: Database, _actor = "local") {
  transaction(db, () => {
    const id = runningId(db)
    if (id) deleteTime(db, id)
  })
}

function listTime(db: Database, where: string[], params: SqlValue[]): TimeListItem[] {
  return rows<TimeRow & { document_id: string | null; document_number: string | null; document_state: string | null }>(
    db,
    `SELECT e.*, d.id AS document_id, d.number AS document_number,
       (SELECT state FROM document_states s WHERE s.document_id = d.id) AS document_state
     FROM (${TIME_SELECT} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}) e
     LEFT JOIN document_lines dl ON dl.id = e.document_line_id
     LEFT JOIN documents d ON d.id = dl.document_id
     ORDER BY e.entry_date DESC, e.created_at DESC, e.id`,
    params
  ).map(({ document_line_id: _line, created_at: _created, ...entry }) => ({
    ...entry,
    is_billable: Boolean(entry.is_billable),
    amount: timeAmount(entry.minutes, entry.rate, entry.currency),
  }))
}

const areas: Area[] = [...READS, "work", "settings"]

export const timeQuery = ({ projectId, partyId, from, to }: TimeFilter = {}): Query<TimeListItem[]> => ({
  key: `time:${projectId ?? ""}:${partyId ?? ""}:${from ?? ""}:${to ?? ""}`,
  areas,
  daily: true,
  read: (db) => {
    const where: string[] = []
    const params: SqlValue[] = []
    for (const [condition, value] of [
      ["t.project_id = ?", projectId],
      ["pr.party_id = ?", partyId],
      ["t.entry_date >= ?", from],
      ["t.entry_date <= ?", to],
    ] as const) {
      if (!value) continue
      where.push(condition)
      params.push(value)
    }
    return listTime(db, where, params)
  },
})

export const runningTimerQuery: Query<TimeListItem | null> = {
  key: "runningTimer",
  areas: ["work", "parties", "settings"],
  read: (db) => listTime(db, [running("t")], [])[0] ?? null,
}
