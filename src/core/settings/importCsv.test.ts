import { expect, test } from "vitest"
import { listItems } from "../../db/repos/items"
import { listParties } from "../../db/repos/parties"
import { books } from "../../db/repos/testing"
import { toCsv } from "../csv"
import { planImport, writeImport } from "./importCsv"

test("refuses a file that is missing a required header before any row is read", async () => {
  const { db } = await books()
  const plan = planImport(toCsv([["email"], ["ap@initech.test"]]), "parties", db)
  expect(plan).toEqual({ ok: false, reason: "The file is missing the name column." })
  expect(listParties(db).map((party) => party.name)).toEqual(["Globex"])
})

test("skips a client whose name already exists, ignoring case", async () => {
  const { db } = await books()
  const plan = planImport(
    toCsv([
      [" Name ", "Email"],
      ["globex", "new@globex.test"],
      ["Initech", "ap@initech.test"],
    ]),
    "parties",
    db,
  )
  expect(plan.ok).toBe(true)
  if (!plan.ok) return
  expect(plan.rows).toMatchObject([
    { name: "globex", action: "skip" },
    { name: "Initech", action: "add" },
  ])
})

test("marks a row with no name as an error", async () => {
  const { db } = await books()
  const plan = planImport(toCsv([["name"], [""], ["Initech"]]), "parties", db)
  expect(plan.ok).toBe(true)
  if (!plan.ok) return
  expect(plan.rows.map((row) => row.action)).toEqual(["error", "add"])
})

test("writes only the add rows", async () => {
  const { db } = await books()
  const plan = planImport(
    toCsv([
      ["name", "type", "price"],
      ["Consulting", "service", "10"],
      ["Hosting", "service", "40"],
      ["Broken", "widget", "1"],
    ]),
    "items",
    db,
  )
  expect(plan.ok).toBe(true)
  if (!plan.ok) return
  expect(plan.rows.map((row) => row.action)).toEqual(["skip", "add", "error"])
  writeImport(db, plan.rows, "local")
  expect(listItems(db).map((item) => item.name).sort()).toEqual(["Consulting", "Hosting"])
})

test("takes a tax ID, and refuses one written like a Social Security number", async () => {
  const { db } = await books()
  const plan = planImport(
    toCsv([
      ["name", "supplier", "tax_id"],
      ["Initech", "yes", " 98-7654321 "],
      ["Casey", "yes", "123-45-6789"],
      ["Umbrella", "yes", "123456789"],
    ]),
    "parties",
    db,
  )
  expect(plan.ok).toBe(true)
  if (!plan.ok) return
  expect(plan.rows).toMatchObject([
    { action: "add", party: { tax_id: "98-7654321" } },
    {
      action: "error",
      reason: "Tax ID looks like a Social Security number. The books aren't encrypted, so those aren't kept",
    },
    { action: "add", party: { tax_id: "123456789" } },
  ])
  writeImport(db, plan.rows, "local")
  expect(listParties(db).map((party) => [party.name, party.tax_id])).toEqual([
    ["Globex", null],
    ["Initech", "98-7654321"],
    ["Umbrella", "123456789"],
  ])
})
