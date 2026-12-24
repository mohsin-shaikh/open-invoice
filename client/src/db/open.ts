import type { Database, SqlJsStatic } from "sql.js"
import { FIRST_VERSION, migrate, migrations } from "./migrations.ts"
import { row } from "./query.ts"
import { APPLICATION_ID, createSchema, SCHEMA_VERSION } from "./schema.ts"

export type OpenProblem =
  | "not_ours"
  | "old_app"
  | "older_version"
  | "newer_version"
  | "upgrade_failed"

const messages: Record<OpenProblem, string> = {
  not_ours: "This file isn't an Open Invoice database.",
  old_app: "This file was made by an older Open Invoice, which this version can't read.",
  older_version: "This file was made while this version was being built, and can't be read any more.",
  newer_version: "This file was made by a newer version of Open Invoice.",
  upgrade_failed:
    "This file couldn't be updated for this version of Open Invoice. It hasn't been changed.",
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

const userVersion = (db: Database) => Number(row(db, "PRAGMA user_version")?.user_version)

/** The version in a database file's header. */
export const versionIn = (bytes: Uint8Array) =>
  new DataView(bytes.buffer, bytes.byteOffset).getUint32(60)

function problem(db: Database, latest: number): OpenProblem | null {
  const applicationId = row(db, "PRAGMA application_id")?.application_id
  if (applicationId === APPLICATION_ID) {
    const version = userVersion(db)
    if (version > latest) return "newer_version"
    if (version < 1) return "not_ours"
    return version < FIRST_VERSION ? "older_version" : null
  }
  const old = row(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'invoices'")
  return old ? "old_app" : "not_ours"
}

/**
 * Throws `DatabaseOpenError` for a file this version shouldn't touch. An older one is upgraded in
 * memory only, and `bytes` are never changed. Tests pass their own `steps`.
 */
export function openDatabase(SQL: SqlJsStatic, bytes: Uint8Array, steps = migrations): Database {
  const latest = steps.at(-1)?.to ?? SCHEMA_VERSION
  const db = new SQL.Database(bytes)
  let reason: OpenProblem | null
  try {
    reason = problem(db, latest)
  } catch (error) {
    db.close()
    throw new DatabaseOpenError("not_ours", { cause: error })
  }
  if (reason) {
    db.close()
    throw new DatabaseOpenError(reason)
  }
  try {
    const version = userVersion(db)
    if (version < latest) migrate(db, version, steps)
  } catch (error) {
    db.close()
    throw new DatabaseOpenError("upgrade_failed", { cause: error })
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
