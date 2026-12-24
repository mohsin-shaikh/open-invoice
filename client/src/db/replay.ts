import type { Database, SqlValue } from "sql.js"
import { columnNames, recordTables, rows, transaction } from "./query.ts"

export type Change = {
  seq: number
  table_name: string
  record_id: string
  operation: "insert" | "update" | "delete"
  revision: number
  actor: string
  data: string | null
  created_at: string
}

export function readChanges(db: Database, afterSeq = 0): Change[] {
  return rows<Change>(db, "SELECT * FROM changes WHERE seq > ? ORDER BY seq", [afterSeq])
}

// The values are read out of the JSON by SQLite, so large integers never pass through a float.
const fromData = (column: string) => `json_extract(?1, '$.${column}')`

function apply(db: Database, change: Change, columns: string[]) {
  const { table_name: table, record_id, operation, revision, actor, data, created_at } = change
  if (operation === "delete") {
    db.run(`DELETE FROM ${table} WHERE id = ? AND revision = ?`, [record_id, revision])
    return
  }
  const present = new Set(Object.keys(JSON.parse(data!)))
  for (const column of present) {
    if (!columns.includes(column)) throw new Error(`Change ${change.seq} has an unknown column: ${column}`)
  }
  // What the data leaves out because the change itself says it.
  const fromChange: Record<string, [sql: string, value: SqlValue]> = {
    revision: ["?2", revision],
    updated_by: ["?3", actor],
    updated_at: [`coalesce(${fromData("updated_at")}, ?4)`, created_at],
  }
  const value = (column: string) => fromChange[column]?.[0] ?? fromData(column)
  const params: SqlValue[] = [data, revision, actor, created_at]
  if (operation === "insert") {
    db.run(
      `INSERT INTO ${table} (${columns.map((column) => `"${column}"`).join(", ")})
       SELECT ${columns.map(value).join(", ")}`,
      params
    )
    return
  }
  const changed = columns.filter((column) => present.has(column) || column in fromChange)
  db.run(
    `UPDATE ${table} SET ${changed.map((column) => `"${column}" = ${value(column)}`).join(", ")}
     WHERE id = ?5 AND revision = ?2 - 1`,
    [...params, record_id]
  )
}

/**
 * Applies changes to an empty or earlier copy, in `seq` order and in one transaction. An update or
 * delete whose record isn't at the revision it was made from throws.
 */
export function replayChanges(db: Database, changes: Change[]) {
  const tables = new Map(recordTables(db).map((name) => [name, columnNames(db, name)]))
  transaction(db, () => {
    for (const change of [...changes].sort((a, b) => a.seq - b.seq)) {
      const columns = tables.get(change.table_name)
      if (!columns) {
        throw new Error(`Change ${change.seq} is for an unknown table: ${change.table_name}`)
      }
      apply(db, change, columns)
      if (change.operation !== "insert" && db.getRowsModified() === 0) {
        throw new Error(
          `Change ${change.seq} doesn't follow the stored ${change.table_name} ${change.record_id}`
        )
      }
    }
  })
}
