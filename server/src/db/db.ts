// Calls to D1. Every one goes through `safely`, so what D1 says never leaves this folder.

// D1's messages can quote a value, so only the kind of failure is kept.
const CATEGORIES = [
  ["unique", /UNIQUE constraint failed/i],
  ["foreign_key", /FOREIGN KEY constraint failed/i],
  ["check", /CHECK constraint failed/i],
  ["not_null", /NOT NULL constraint failed/i],
  ["type", /D1_TYPE_ERROR|SQLITE_MISMATCH|cannot store \w+ value/i],
  ["too_large", /SQLITE_TOOBIG|too big/i],
] as const

export type DbErrorCategory = (typeof CATEGORIES)[number][0] | "unknown"

export class DbError extends Error {
  category: DbErrorCategory

  constructor(cause: unknown) {
    const said = cause instanceof Error ? cause.message : ""
    const category = CATEGORIES.find(([, pattern]) => pattern.test(said))?.[0] ?? "unknown"
    super(`Database error (${category}).`)
    this.name = "DbError"
    this.category = category
  }
}

// Takes a function, since prepare and bind can throw before there's a promise, the value in the message.
export async function safely<T>(run: () => Promise<T>) {
  try {
    return await run()
  } catch (cause) {
    throw new DbError(cause)
  }
}
