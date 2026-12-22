import type { Database, SqlJsStatic } from "sql.js"
import { row } from "./query.ts"
import { APPLICATION_ID, createSchema, SCHEMA_VERSION } from "./schema.ts"

export type OpenProblem = "not_ours" | "old_app" | "older_version" | "newer_version"

const messages: Record<OpenProblem, string> = {
  not_ours: "This file isn't an Open Invoice database.",
  old_app: "This file was made by an older Open Invoice, which this version can't read.",
  older_version: "This file was made while this version was being built, and can't be read any more.",
  newer_version: "This file was made by a newer version of Open Invoice.",
}

export class DatabaseOpenError extends Error {
  readonly reason: OpenProblem
  constructor(reason: OpenProblem, options?: ErrorOptions) {
    super(messages[reason], options)
    this.name = "DatabaseOpenError"
    this.reason = reason
  }
}

export function createDatabase(SQL: SqlJsStatic): Database {
  const db = new SQL.Database()
  db.exec("PRAGMA foreign_keys = ON")
  createSchema(db)
  db.exec(`PRAGMA application_id = ${APPLICATION_ID}; PRAGMA user_version = ${SCHEMA_VERSION}`)
  return db
}

function problem(db: Database): OpenProblem | null {
  const applicationId = row(db, "PRAGMA application_id")?.application_id
  const version = Number(row(db, "PRAGMA user_version")?.user_version)
  if (applicationId === APPLICATION_ID) {
    if (version > SCHEMA_VERSION) return "newer_version"
    if (version < 1) return "not_ours"
    return version === SCHEMA_VERSION ? null : "older_version"
  }
  const old = row(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'invoices'")
  return old ? "old_app" : "not_ours"
}

/** Throws `DatabaseOpenError` for a file this version shouldn't touch. Only reads until it's accepted. */
export function openDatabase(SQL: SqlJsStatic, bytes: Uint8Array): Database {
  const db = new SQL.Database(bytes)
  let reason: OpenProblem | null
  try {
    reason = problem(db)
  } catch (error) {
    db.close()
    throw new DatabaseOpenError("not_ours", { cause: error })
  }
  if (reason) {
    db.close()
    throw new DatabaseOpenError(reason)
  }
  db.exec("PRAGMA foreign_keys = ON")
  return db
}

// sql.js reopens the database to export it, which switches foreign keys off.
export function exportDatabase(db: Database): Uint8Array {
  const bytes = db.export()
  db.exec("PRAGMA foreign_keys = ON")
  return bytes
}
