import { expect, test } from "vitest"
import { createDatabase, DatabaseOpenError, exportDatabase, openDatabase } from "./open.ts"
import { FIRST_VERSION } from "./migrations.ts"
import { row } from "./query.ts"
import { APPLICATION_ID, SCHEMA_VERSION } from "./schema.ts"
import { add, loadSql, newDatabase } from "./testing.ts"

test("foreign keys stay on through create, export and open", async () => {
  const SQL = await loadSql()
  const db = await newDatabase()
  const on = (database: typeof db) => row(database, "PRAGMA foreign_keys")!.foreign_keys
  expect(on(db)).toBe(1)
  const bytes = exportDatabase(db)
  expect(on(db)).toBe(1)
  expect(() => add(db, "contacts", { party_id: "nobody", name: "x" })).toThrow(/FOREIGN KEY/)

  const reopened = openDatabase(SQL, bytes)
  expect(on(reopened)).toBe(1)
  expect(row(reopened, "SELECT name FROM organizations")).toEqual({ name: "Acme" })
})

test("refuses files it shouldn't touch", async () => {
  const SQL = await loadSql()
  const file = (sql: string) => {
    const db = new SQL.Database()
    db.exec(sql)
    return db.export()
  }
  const newer = createDatabase(SQL)
  newer.exec(`PRAGMA user_version = ${SCHEMA_VERSION + 1}`)
  const older = createDatabase(SQL)
  older.exec(`PRAGMA user_version = ${FIRST_VERSION - 1}`)

  const cases: [Uint8Array, string][] = [
    [file("CREATE TABLE notes (id TEXT)"), "not_ours"],
    [file(""), "not_ours"],
    [new Uint8Array(), "not_ours"],
    [new TextEncoder().encode("not a database ".repeat(100)), "not_ours"],
    [file("CREATE TABLE invoices (id TEXT)"), "old_app"],
    [newer.export(), "newer_version"],
    [older.export(), "older_version"],
    [file(`PRAGMA application_id = ${APPLICATION_ID}`), "not_ours"],
  ]
  for (const [bytes, reason] of cases) {
    const before = bytes.slice()
    let thrown: unknown
    try {
      openDatabase(SQL, bytes)
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(DatabaseOpenError)
    expect((thrown as DatabaseOpenError).reason).toBe(reason)
    expect(bytes).toEqual(before)
  }
})
