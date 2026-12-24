import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { FIRST_VERSION, migrate, migrations, type Migration } from "./migrations.ts"
import { createDatabase, DatabaseOpenError, openDatabase } from "./open.ts"
import { row, rows, update } from "./query.ts"
import { SCHEMA_VERSION } from "./schema.ts"
import { balance, loadSql, v7File } from "./testing.ts"

const tokens = (sql: string) => sql.match(/'(?:[^']|'')*'|"[^"]*"|\w+|\S/g)!

// The definitions between a table's outer brackets, in any order: ADD COLUMN puts a column last.
function definitions(sql: string) {
  const [, , name, ...rest] = tokens(sql)
  const parts: string[][] = [[]]
  let depth = 0
  let end = 0
  for (; end < rest.length; end++) {
    const token = rest[end]
    if (token === ")" && --depth === 0) break
    if (token === "," && depth === 1) parts.push([])
    else if (depth > 0) parts.at(-1)!.push(token)
    if (token === "(") depth++
  }
  return [name.replaceAll('"', ""), ...parts.map((part) => part.join(" ")).sort(), ...rest.slice(end + 1)]
}

function schema(db: Database) {
  const made = rows<{ type: string; name: string; sql: string }>(
    db,
    `SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'`
  )
  return Object.fromEntries(
    made.map(({ type, name, sql }) => [
      `${type} ${name}`,
      // A trigger lists its table's columns in their order, so only its words are compared.
      type === "table" ? definitions(sql) : type === "trigger" ? tokens(sql).sort() : tokens(sql),
    ])
  )
}

const version = (db: Database) => row(db, "PRAGMA user_version")!.user_version
const tables = (db: Database) =>
  Object.fromEntries(
    rows<{ name: string }>(db, "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").map(
      ({ name }) => [name, rows(db, `SELECT * FROM ${name}`)]
    )
  )

const v7 = async () => openDatabase(await loadSql(), await v7File())
// The app's own steps and then made-up ones, so these tests keep working as real steps are added.
const then = (...fakes: ((db: Database) => void | string)[]): Migration[] => [
  ...migrations,
  ...fakes.map((up, i) => ({
    to: SCHEMA_VERSION + 1 + i,
    up: (db: Database) => {
      const sql = up(db)
      if (sql) db.exec(sql)
    },
  })),
]

test("there is a step for every version after the first", () => {
  expect(migrations.map(({ to }) => to)).toEqual(
    Array.from({ length: SCHEMA_VERSION - FIRST_VERSION }, (_, i) => FIRST_VERSION + 1 + i)
  )
})

test("a version 7 file opens with its data and the schema of a new one", async () => {
  const db = await v7()
  expect(schema(db), "Add a step in migrations.ts and raise SCHEMA_VERSION (docs/architecture.md)").toEqual(
    schema(createDatabase(await loadSql()))
  )
  expect(version(db)).toBe(SCHEMA_VERSION)
  expect(rows(db, "SELECT name FROM organizations")).toEqual([{ name: "Acme" }])
  expect(rows(db, "SELECT name, email FROM parties")).toEqual([{ name: "Globex", email: "ap@globex.test" }])
  expect(balance(db, "invoice")).toEqual({ total: 7875, paid: 5000, credited: 0, balance: 2875 })
  expect(rows(db, "SELECT quantity FROM stock_on_hand")).toEqual([{ quantity: "7" }])
  expect(rows(db, "SELECT amount, description FROM expenses")).toEqual([{ amount: 4200, description: "Paper" }])
  for (const table of ["document_lines", "events", "changes"]) {
    expect(rows(db, `SELECT * FROM ${table}`)).not.toEqual([])
  }
  expect(rows(db, "PRAGMA foreign_key_check")).toEqual([])
})

test("steps after the file's version run in order", async () => {
  const ran: string[] = []
  const steps = then(
    () => void ran.push("first"),
    () => void ran.push("second")
  )
  const db = openDatabase(await loadSql(), await v7File(), steps)
  expect(ran).toEqual(["first", "second"])
  expect(version(db)).toBe(SCHEMA_VERSION + 2)
  migrate(db, SCHEMA_VERSION + 1, steps)
  expect(ran).toEqual(["first", "second", "second"])
})

test("a step can add a column, and the history then records it", async () => {
  const bytes = await v7File()
  const before = bytes.slice()
  const db = openDatabase(await loadSql(), bytes, then(() => "ALTER TABLE parties ADD COLUMN test_only TEXT"))
  expect(bytes).toEqual(before)
  const { id } = row<{ id: string }>(db, "SELECT id FROM parties")!
  update(db, "parties", id, { test_only: "Glo" })
  expect(row(db, "SELECT data FROM changes ORDER BY seq DESC")!.data).toContain('"test_only":"Glo"')
})

test("a step can rebuild a table that others point to", async () => {
  const rebuild = (db: Database, table: string) => {
    const { sql } = row<{ sql: string }>(db, "SELECT sql FROM sqlite_master WHERE name = ?", [table])!
    db.exec(sql.replace(`CREATE TABLE ${table}`, `CREATE TABLE new_${table}`))
    db.exec(`INSERT INTO new_${table} SELECT * FROM ${table}; DROP TABLE ${table};
      ALTER TABLE new_${table} RENAME TO ${table}`)
  }
  const old = await v7()
  const steps = then((next) => {
    rebuild(next, "parties")
    rebuild(next, "documents")
  })
  const db = openDatabase(await loadSql(), await v7File(), steps)
  expect(tables(db)).toEqual(tables(old))
  expect(schema(db)).toEqual(schema(old))
  expect(row(db, "PRAGMA foreign_keys")!.foreign_keys).toBe(1)
  expect(() => db.run("DELETE FROM parties")).toThrow(/FOREIGN KEY/)
})

test("a step can change protected rows, and they are protected again afterwards", async () => {
  const steps = then(() => "UPDATE documents SET notes = 'moved'; UPDATE payments SET method = 'moved'")
  const db = openDatabase(await loadSql(), await v7File(), steps)
  expect(row(db, "SELECT notes FROM documents")).toEqual({ notes: "moved" })
  expect(row(db, "SELECT method FROM payments")).toEqual({ method: "moved" })
  expect(() => update(db, "documents", "invoice", { notes: "again" })).toThrow("issued document can't change")
  expect(() => db.run("DELETE FROM payments")).toThrow("only ever added")
  expect(() => db.run("UPDATE parties SET name = 'x'")).toThrow("add 1 to revision")
})

test.each([
  ["a step throws", "UPDATE parties SET name = 'x'; SELECT * FROM missing", /no such table/],
  ["rows are left pointing to nothing", "DELETE FROM parties", /point to nothing/],
])("when %s, nothing changes", async (_, sql, message) => {
  const steps = then(
    () => "UPDATE organizations SET name = 'x'",
    () => sql
  )
  const db = await v7()
  const before = { schema: schema(db), tables: tables(db) }
  expect(() => migrate(db, SCHEMA_VERSION, steps)).toThrow(message)
  expect({ schema: schema(db), tables: tables(db) }).toEqual(before)
  expect(version(db)).toBe(SCHEMA_VERSION)

  const bytes = await v7File()
  const original = bytes.slice()
  let thrown: unknown
  try {
    openDatabase(await loadSql(), bytes, steps)
  } catch (error) {
    thrown = error
  }
  expect(thrown).toBeInstanceOf(DatabaseOpenError)
  expect((thrown as DatabaseOpenError).reason).toBe("upgrade_failed")
  expect(String((thrown as DatabaseOpenError).cause)).toMatch(message)
  expect(bytes).toEqual(original)
})

test.each([
  [FIRST_VERSION - 1, "older_version"],
  [SCHEMA_VERSION + 2, "newer_version"],
])("version %i is still refused", async (at, reason) => {
  const db = await v7()
  db.exec(`PRAGMA user_version = ${at}`)
  const bytes = db.export()
  const SQL = await loadSql()
  expect(() => openDatabase(SQL, bytes, then(() => {}))).toThrow(
    expect.objectContaining({ reason })
  )
})
