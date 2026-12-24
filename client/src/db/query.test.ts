import { expect, test } from "vitest"
import { insert, row, rows, transaction, update } from "./query.ts"
import { add, newDatabase } from "./testing.ts"

test("transaction returns, nests and rolls back", async () => {
  const db = await newDatabase()
  const names = () => rows(db, "SELECT name FROM parties").map((r) => r.name)
  const id = transaction(db, () => add(db, "parties", { name: "a", is_client: true }))
  expect(() =>
    transaction(db, () => {
      transaction(db, () => update(db, "parties", id, { name: "b" }))
      throw new Error("no")
    })
  ).toThrow("no")
  expect(names()).toEqual(["a"])
})

test("insert and update set the actor, revision and time", async () => {
  const db = await newDatabase()
  const id = insert(db, "organizations", { name: "Two" }, "sam")
  db.exec(`UPDATE organizations SET updated_at = '2000', revision = revision + 1 WHERE id = '${id}'`)
  update(db, "organizations", id, { name: "Three", revision: 40 }, "kim")
  const saved = row(db, "SELECT * FROM organizations WHERE id = ?", [id])!
  expect(saved).toMatchObject({ name: "Three", revision: 3, updated_by: "kim" })
  expect(String(saved.updated_at) > "2001").toBe(true)
  expect(() => update(db, "organizations", "nobody", { name: "x" })).toThrow(/No row/)
  expect(() => insert(db, "organizations", { "name) --": "x" })).toThrow(/Not a column/)
})
