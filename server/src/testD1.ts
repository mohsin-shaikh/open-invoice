// A D1 database for tests: Miniflare's, the same engine Cloudflare runs, with every migration applied.

import type { D1Database } from "@cloudflare/workers-types"
import { readdir, readFile } from "node:fs/promises"
import { convertV4MiniflareOptions, Miniflare } from "miniflare"
import { unstable_splitSqlQuery as splitSql } from "wrangler"

const migrations = new URL("../migrations/", import.meta.url)

// One per test file: starting it is the slow part.
export async function testD1(): Promise<{ db: D1Database; close(): Promise<void> }> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: "export default {}",
      d1Databases: { DB: "test" },
    }),
  )
  const db = (await mf.getD1Database("DB")) as unknown as D1Database
  const files = (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()
  for (const file of files) {
    // Wrangler's own splitting, so a semicolon in a string or a trigger is read as it is when deployed.
    const statements = splitSql(await readFile(new URL(file, migrations), "utf8"))
    if (statements.length > 0) await db.batch(statements.map((statement) => db.prepare(statement)))
  }
  return { db, close: () => mf.dispose() }
}
