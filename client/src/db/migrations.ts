import type { Database } from "sql.js"
import { rows, transaction } from "./query.ts"
import { createIndexesTriggersAndViews } from "./schema.ts"

/** The oldest version that can be upgraded. Versions before it were development builds. */
export const FIRST_VERSION = 7

export type Migration = { to: number; up(db: Database): void }

// Steps are frozen history: each writes its own literal SQL and never imports the current table
// definitions, which go on changing after it.
export const migrations: readonly Migration[] = []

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
