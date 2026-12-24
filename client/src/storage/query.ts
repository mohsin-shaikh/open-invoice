import type { Database, SqlValue } from "sql.js"

export function rows(db: Database, sql: string, params: SqlValue[] = []) {
  const statement = db.prepare(sql, params)
  const result: Record<string, SqlValue>[] = []
  try {
    while (statement.step()) result.push(statement.getAsObject())
  } finally {
    statement.free()
  }
  return result
}

export function transaction(db: Database, run: () => void) {
  db.exec("BEGIN")
  try {
    run()
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

export const text = (value: SqlValue) => (value == null ? "" : String(value))
export const numberOrNull = (value: SqlValue) => (value == null ? null : Number(value))

// Decimals such as unit prices and quantities are kept as text, so SQLite never rounds them.
export const decimal = (value: SqlValue) => (value == null ? null : String(value))

// The app holds a tax rate as a fraction (0.18), the database as a percentage ("18").
export const toPercent = (fraction: number | null) =>
  fraction == null ? null : String(Number((fraction * 100).toPrecision(15)))
export const fromPercent = (percent: SqlValue) =>
  percent == null ? null : Number((Number(percent) / 100).toPrecision(15))
