import type { Database, SqlValue } from "sql.js"

export type Row = Record<string, SqlValue>
export type Values = Record<string, SqlValue | boolean | undefined>

export function rows<T = Row>(db: Database, sql: string, params: SqlValue[] = []): T[] {
  const statement = db.prepare(sql)
  const result: T[] = []
  try {
    statement.bind(params)
    while (statement.step()) result.push(statement.getAsObject() as T)
  } finally {
    statement.free()
  }
  return result
}

export function row<T = Row>(db: Database, sql: string, params: SqlValue[] = []): T | undefined {
  return rows<T>(db, sql, params)[0]
}

// A savepoint, so transactions can nest. `run` must be synchronous.
export function transaction<T>(db: Database, run: () => T): T {
  db.exec("SAVEPOINT tx")
  try {
    const result = run()
    db.exec("RELEASE tx")
    return result
  } catch (error) {
    db.exec("ROLLBACK TO tx; RELEASE tx")
    throw error
  }
}

// Tables with ids, revisions and history: all but `changes` and `inbox`.
export function recordTables(db: Database) {
  return rows<{ name: string }>(
    db,
    `SELECT name FROM sqlite_master WHERE type = 'table'
     AND name NOT IN ('changes', 'inbox') AND name NOT LIKE 'sqlite_%' ORDER BY name`
  ).map(({ name }) => name)
}

export function columnNames(db: Database, table: string) {
  return rows<{ name: string }>(db, "SELECT name FROM pragma_table_info(?)", [table]).map(
    ({ name }) => name
  )
}

/** The time as SQL, the same for everything one statement writes, its history included. */
export const now = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"

// Names can't be bound as parameters, so anything that isn't a plain identifier is refused.
function identifier(name: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`Not a column or table name: ${name}`)
  return `"${name}"`
}

function entries(values: Values) {
  return Object.entries(values)
    .filter(([, value]) => value !== undefined)
    .map(([column, value]) => [column, typeof value === "boolean" ? Number(value) : value!] as const)
}

/** Inserts a row, making up its id if there is none, and returns the id. */
export function insert(db: Database, table: string, values: Values, actor = "local") {
  const id = typeof values.id === "string" ? values.id : crypto.randomUUID()
  const fields = entries({ updated_by: actor, ...values, id })
  db.run(
    `INSERT INTO ${identifier(table)} (${fields.map(([column]) => identifier(column)).join(", ")})
     VALUES (${fields.map(() => "?").join(", ")})`,
    fields.map(([, value]) => value)
  )
  return id
}

/** Updates one row, adding 1 to its revision. Throws if there's no such row. */
export function update(db: Database, table: string, id: string, values: Values, actor = "local") {
  const fields = entries({
    ...values,
    id: undefined,
    revision: undefined,
    updated_at: undefined,
    updated_by: actor,
  })
  db.run(
    `UPDATE ${identifier(table)}
     SET ${fields.map(([column]) => `${identifier(column)} = ?`).join(", ")},
       updated_at = ${now}, revision = revision + 1
     WHERE id = ?`,
    [...fields.map(([, value]) => value), id]
  )
  if (db.getRowsModified() === 0) throw new Error(`No row ${id} in ${table}`)
}
