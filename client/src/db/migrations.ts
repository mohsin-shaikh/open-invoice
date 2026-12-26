import type { Database } from "sql.js"
import { rows, transaction } from "./query.ts"
import { createIndexesTriggersAndViews } from "./schema.ts"

/** The oldest version that can be upgraded. Versions before it were development builds. */
export const FIRST_VERSION = 7

export type Migration = { to: number; up(db: Database): void }

// Steps are frozen history: each writes its own literal SQL and never imports the current table
// definitions, which go on changing after it.
export const migrations: readonly Migration[] = [
  // Cloud A: what was sent, and the server's events. Version 7's inbox was never written to.
  {
    to: 8,
    up: (db) =>
      db.exec(`
        DROP TABLE inbox;
        CREATE TABLE inbox (
          business_id TEXT NOT NULL,
          number INTEGER NOT NULL CHECK (number >= 1),
          type TEXT NOT NULL,
          document_id TEXT NOT NULL,
          data TEXT NOT NULL CHECK (json_valid(data)),
          created_at TEXT NOT NULL,
          received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          applied_at TEXT,
          PRIMARY KEY (business_id, number)
        ) STRICT, WITHOUT ROWID;
        CREATE TABLE cloud_documents (
          id TEXT NOT NULL PRIMARY KEY,
          organization_id TEXT NOT NULL REFERENCES organizations (id),
          business_id TEXT NOT NULL,
          document_id TEXT NOT NULL REFERENCES documents (id),
          client_email TEXT NOT NULL,
          payment_link TEXT,
          url TEXT,
          sent_at TEXT NOT NULL,
          told_settled INTEGER CHECK (told_settled >= 0),
          told_void INTEGER NOT NULL DEFAULT 0 CHECK (told_void IN (0, 1)),
          gone_at TEXT,
          revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
          created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
          updated_by TEXT NOT NULL DEFAULT 'local',
          UNIQUE (organization_id, business_id, document_id)
        ) STRICT, WITHOUT ROWID;
      `),
  },
]

// Made again from current code after the steps, so no trigger stands in a step's way.
function dropIndexesTriggersAndViews(db: Database) {
  for (const type of ["trigger", "view", "index"]) {
    const made = rows<{ name: string }>(
      db,
      "SELECT name FROM sqlite_master WHERE type = ? AND sql IS NOT NULL",
      [type]
    )
    for (const { name } of made) db.exec(`DROP ${type.toUpperCase()} "${name}"`)
  }
}

/** Runs the steps after `from`, all or none. Leaves foreign keys off. */
export function migrate(db: Database, from: number, steps = migrations) {
  const pending = steps.filter((step) => step.to > from)
  if (!pending.length) return
  // Lets a step rebuild a table that others point to. It does nothing inside a transaction.
  db.exec("PRAGMA foreign_keys = OFF")
  transaction(db, () => {
    dropIndexesTriggersAndViews(db)
    for (const step of pending) step.up(db)
    createIndexesTriggersAndViews(db)
    if (rows(db, "PRAGMA foreign_key_check").length) {
      throw new Error("The upgrade left rows that point to nothing")
    }
    db.exec(`PRAGMA user_version = ${pending.at(-1)!.to}`)
  })
}
