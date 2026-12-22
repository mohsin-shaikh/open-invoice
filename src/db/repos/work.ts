// What time entries and expenses share: the "work" an invoice line can bill. Kept apart from
// their repositories so documents and settings can use it without importing each other.
import { addDecimals, divideRounded, lineAmount, parseDecimal } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { row, rows, update } from "../query.ts"

export type WorkIds = { time: string[]; expenses: string[] }
export type WorkKind = keyof WorkIds

export const workKinds = [
  ["time", "time_entries"],
  ["expenses", "expenses"],
] as const

export const running = (alias: string) => `${alias}.started_at IS NOT NULL AND ${alias}.ended_at IS NULL`

/** Time entries with their project, client, currency and rate. Once billed, the rate is the line's. */
export const TIME_SELECT = `SELECT t.id, t.project_id, t.entry_date, t.minutes, t.description,
    t.hourly_rate, t.is_billable, t.started_at, t.ended_at, t.document_line_id, t.created_at,
    pr.name AS project_name, pr.party_id, c.name AS party_name,
    coalesce(pr.currency, c.currency, o.default_currency) AS currency,
    coalesce(l.unit_price, t.hourly_rate, pr.hourly_rate) AS rate
  FROM time_entries t
  JOIN projects pr ON pr.id = t.project_id
  JOIN parties c ON c.id = pr.party_id
  JOIN organizations o ON o.id = t.organization_id
  LEFT JOIN document_lines l ON l.id = t.document_line_id`

export type TimeRow = {
  id: string
  project_id: string
  entry_date: string
  minutes: number
  description: string | null
  hourly_rate: string | null
  is_billable: number
  started_at: string | null
  ended_at: string | null
  document_line_id: string | null
  created_at: string
  project_name: string
  party_id: string
  party_name: string
  currency: string
  rate: string | null
}

export type Work = {
  document_line_id: string | null
  client_id: string | null
  currency: string
  is_billable: number
  running: number
}

export function findWork(db: Database, kind: WorkKind, id: string) {
  return row<Work>(
    db,
    kind === "time"
      ? `SELECT t.document_line_id, pr.party_id AS client_id,
           coalesce(pr.currency, c.currency, o.default_currency) AS currency, t.is_billable,
           (${running("t")}) AS running
         FROM time_entries t JOIN projects pr ON pr.id = t.project_id
         JOIN parties c ON c.id = pr.party_id JOIN organizations o ON o.id = t.organization_id
         WHERE t.id = ?`
      : `SELECT document_line_id, client_id, currency, is_billable, 0 AS running
         FROM expenses WHERE id = ?`,
    [id]
  )
}

/** What each line of a document bills, for the lines that bill anything. */
export function linkedWork(db: Database, documentId: string) {
  const lines = new Map<string, WorkIds>()
  for (const [kind, table] of workKinds) {
    for (const { id, line } of rows<{ id: string; line: string }>(
      db,
      `SELECT w.id, w.document_line_id AS line FROM document_lines l
       JOIN ${table} w ON w.document_line_id = l.id WHERE l.document_id = ? ORDER BY w.id`,
      [documentId]
    )) {
      let work = lines.get(line)
      if (!work) lines.set(line, (work = { time: [], expenses: [] }))
      work[kind].push(id)
    }
  }
  return lines
}

export function freeWork(db: Database, lineId: string, actor: string) {
  for (const [, table] of workKinds) {
    const billed = rows<{ id: string }>(db, `SELECT id FROM ${table} WHERE document_line_id = ?`, [lineId])
    for (const { id } of billed) update(db, table, id, { document_line_id: null }, actor)
  }
}

/** Minutes as the hours a line shows, rounded once to 2 decimals. */
export function hours(minutes: number) {
  const hundredths = divideRounded(BigInt(minutes) * 100n, 60n)
  const fraction = String(hundredths % 100n).padStart(2, "0").replace(/0+$/, "")
  return `${hundredths / 100n}${fraction && `.${fraction}`}`
}

export const timeAmount = (minutes: number, rate: string | null, currency: string) =>
  rate === null ? null : lineAmount(hours(minutes), rate, currency)

export type TimeGroup = {
  project_id: string
  project_name: string
  rate: string | null
  minutes: number
  /** Zero without a rate. */
  amount: number
  entries: TimeRow[]
}

const zero = { units: 0n, scale: 0 }

// "100" and "100.00" are one rate.
function rateKey(rate: string | null) {
  if (rate === null) return ""
  let { units, scale } = addDecimals(parseDecimal(rate, "rate"), zero)
  for (; scale > 0 && units % 10n === 0n; scale--) units /= 10n
  return `${units}/${scale}`
}

/** One group per project and rate, as per-project lines are made, in the order given. */
export function groupTime(entries: readonly TimeRow[]): TimeGroup[] {
  const groups = new Map<string, TimeGroup>()
  for (const entry of entries) {
    const { project_id, project_name, rate } = entry
    const key = `${project_id} ${rateKey(rate)}`
    let group = groups.get(key)
    if (!group) {
      group = { project_id, project_name, rate, minutes: 0, amount: 0, entries: [] }
      groups.set(key, group)
    }
    group.minutes += entry.minutes
    group.entries.push(entry)
  }
  for (const group of groups.values()) {
    group.amount = timeAmount(group.minutes, group.rate, group.entries[0].currency) ?? 0
  }
  return [...groups.values()]
}

/** Refuses a rate that couldn't be multiplied out for a day's work. */
export function rateProblem(rate: string | null, currency: string) {
  if (rate === null) return null
  try {
    lineAmount("24", rate, currency)
    return null
  } catch {
    return "must be a number such as 120.00"
  }
}

export const runningId = (db: Database) =>
  row<{ id: string }>(db, `SELECT id FROM time_entries t WHERE ${running("t")}`)?.id

/** Stops the running timer, if any, to the nearest minute and at least one. */
export function stopTimer(db: Database, now: Date, actor = "local") {
  const id = runningId(db)
  if (!id) return null
  const { started_at } = row<{ started_at: string }>(db, "SELECT started_at FROM time_entries WHERE id = ?", [id])!
  // A clock moved back still counts as a minute.
  const minutes = Math.max(1, Math.round((now.getTime() - Date.parse(started_at)) / 60_000))
  update(db, "time_entries", id, { minutes, ended_at: now.toISOString() }, actor)
  return { id, minutes }
}
