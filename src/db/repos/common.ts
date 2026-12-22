import type { Database, SqlValue } from "sql.js"
import { insert, row, rows, update, type Row, type Values } from "../query.ts"

export type Problem = { field: string; message: string; level: "error" | "warning" }

/** A problem with no `level` is an error. */
export type ProblemInput = Omit<Problem, "level"> & { level?: Problem["level"] }

/** Lists everything wrong, with fields named as in the input, such as `lines[0].quantity`. */
export class ValidationError extends Error {
  readonly problems: Problem[]
  constructor(problems: ProblemInput[]) {
    super(problems.map(({ field, message }) => `${field} ${message}`).join("; "))
    this.name = "ValidationError"
    this.problems = problems.map((problem) => ({ level: "error", ...problem }))
  }
}

export function isDate(value: string) {
  const time = Date.parse(`${value}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(time) &&
    new Date(time).toISOString().startsWith(value)
}

/** An ISO date some days later, worked out in UTC so no clock change can move it. */
export const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

/** The computer's own day, as an ISO date. */
export function localDay(at: Date) {
  const two = (n: number) => String(n).padStart(2, "0")
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`
}

/** Trimmed, or null if there's nothing left. */
export const text = (value: string | null | undefined) => value?.trim() || null

export function check(problems: ProblemInput[]) {
  if (problems.length) throw new ValidationError(problems)
}

export function groupBy<T>(values: T[], key: (value: T) => string) {
  const groups = new Map<string, T[]>()
  for (const value of values) {
    const group = groups.get(key(value))
    if (group) group.push(value)
    else groups.set(key(value), [value])
  }
  return groups
}

export function organizationId(db: Database) {
  return String(row(db, "SELECT id FROM organizations")!.id)
}

export const find = (db: Database, table: string, id: string) =>
  row(db, `SELECT * FROM ${table} WHERE id = ?`, [id])

const stored = (value: Values[string]): SqlValue | undefined =>
  typeof value === "boolean" ? Number(value) : value

/** Updates the row only if something differs, so saving unchanged data leaves no history. */
export function updateChanged(
  db: Database,
  table: string,
  current: Row,
  values: Values,
  actor: string
) {
  const differs = Object.entries(values).some(
    ([column, value]) => value !== undefined && stored(value) !== current[column]
  )
  if (differs) update(db, table, String(current.id), values, actor)
}

/** Updates the row with this id, or inserts it (with that id, if one is given). */
export function upsert(
  db: Database,
  table: string,
  id: string | undefined,
  values: Values,
  actor: string
) {
  const current = id ? find(db, table, id) : undefined
  if (current) updateChanged(db, table, current, values, actor)
  else return insert(db, table, { organization_id: organizationId(db), ...values, id }, actor)
  return String(current.id)
}

type Children = {
  table: string
  parent: string
  parentId: string
  values: Values[]
  actor: string
  /** The column that says which stored row a value is. */
  key?: string
  beforeDelete?: (id: string) => void
}

/** Makes a record's child rows match `values`, writing only what differs. Returns their ids. */
export function syncChildren(db: Database, children: Children) {
  const { table, parent, parentId, values, actor, key = "id", beforeDelete } = children
  const current = rows(db, `SELECT * FROM ${table} WHERE ${parent} = ?`, [parentId])
  const byKey = new Map(current.map((found) => [found[key], found]))
  const wanted = new Set(values.map((value) => value[key]))
  // Removed rows go first, so their unique values are free again.
  for (const found of current) {
    if (wanted.has(found[key] as string)) continue
    beforeDelete?.(String(found.id))
    db.run(`DELETE FROM ${table} WHERE id = ?`, [found.id])
  }
  return values.map((value) => {
    const found = byKey.get(value[key] as SqlValue)
    if (!found) {
      const fields = { organization_id: organizationId(db), ...value, [parent]: parentId }
      return insert(db, table, fields, actor)
    }
    updateChanged(db, table, found, { ...value, id: undefined }, actor)
    return String(found.id)
  })
}

export function setArchived(
  db: Database,
  table: string,
  id: string,
  archived: boolean,
  actor: string
) {
  const current = find(db, table, id)
  if (!current) throw new Error(`No row ${id} in ${table}`)
  if (Boolean(current.archived_at) === archived) return
  update(db, table, id, { archived_at: archived ? new Date().toISOString() : null }, actor)
}

export function omit<T extends object, K extends string>(value: T, ...keys: K[]) {
  const rest = { ...value } as Record<string, unknown>
  for (const key of keys) delete rest[key]
  return rest as Omit<T, K>
}

/** The record without the bookkeeping columns, and with its 0/1 `flags` as booleans. */
export function record<T>(found: Row, flags: readonly string[] = []) {
  const fields: Record<string, unknown> = omit(
    found,
    "organization_id",
    "revision",
    "created_at",
    "updated_at",
    "updated_by"
  )
  for (const flag of flags) fields[flag] = Boolean(fields[flag])
  return fields as T
}
