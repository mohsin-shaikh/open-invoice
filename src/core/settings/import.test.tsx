import { fireEvent, screen, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { afterEach, expect, test } from "vitest"
import { listItems } from "../../db/repos/items"
import { listParties } from "../../db/repos/parties"
import type { Store } from "../../db/store"
import type { Database } from "sql.js"
import { fakeStorage } from "../../next/fakeStorage"
import { toCsv } from "../csv"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => Reflect.deleteProperty(navigator, "storage"))

const open = async () => {
  fakeStorage()
  return renderRoutes(routes, "settings/import")
}

const read = <T,>(store: Store, run: (db: Database) => T) =>
  store.query({ key: "test", areas: [], read: run })

const csvFile = (rows: string[][]) => new File([toCsv(rows)], "import.csv", { type: "text/csv" })

const choose = (file: File) => {
  fireEvent.change(document.querySelector('input[type="file"]')!, { target: { files: [file] } })
}

test("refuses a file that is missing a required header", async () => {
  const { store } = await open()
  await screen.findByRole("button", { name: "Choose CSV" })
  choose(csvFile([["email"], ["ap@initech.test"]]))
  expect(await screen.findByText("The file is missing the name column.")).toBeTruthy()
  expect(screen.queryByRole("table", { name: "Import preview" })).toBeNull()
  expect((await read(store, listParties)).map((party) => party.name)).toEqual(["Globex"])
})

test("shows skip for an existing name and writes nothing until Import", async () => {
  const { user, store } = await open()
  await screen.findByRole("button", { name: "Choose CSV" })
  choose(
    csvFile([
      ["name", "email"],
      ["Globex", "new@globex.test"],
      ["Initech", "ap@initech.test"],
    ]),
  )
  const table = await screen.findByRole("table", { name: "Import preview" })
  expect(within(table).getByText("Skip")).toBeTruthy()
  expect(within(table).getByText("Add")).toBeTruthy()
  expect((await read(store, listParties)).map((party) => party.name)).toEqual(["Globex"])

  await user.click(screen.getByRole("button", { name: "Import" }))
  await screen.findAllByText("Import finished")
  const parties = await read(store, listParties)
  expect(parties.map((party) => party.name).sort()).toEqual(["Globex", "Initech"])
  expect(parties.find((party) => party.name === "Globex")?.email).toBe("ap@globex.test")
})

test("shows a row error and does not write that row", async () => {
  const { user, store } = await open()
  await screen.findByRole("radio", { name: "Items" })
  await user.click(screen.getByRole("radio", { name: "Items" }))
  choose(
    csvFile([
      ["name", "type"],
      ["Broken", "widget"],
      ["Hosting", "service"],
    ]),
  )
  const table = await screen.findByRole("table", { name: "Import preview" })
  expect(within(table).getByText("Error")).toBeTruthy()
  expect(within(table).getByText("Type must be service or product")).toBeTruthy()
  expect((await read(store, listItems)).map((item) => item.name)).toEqual(["Consulting"])

  await user.click(screen.getByRole("button", { name: "Import" }))
  await screen.findAllByText("Import finished")
  expect((await read(store, listItems)).map((item) => item.name).sort()).toEqual([
    "Consulting",
    "Hosting",
  ])
})

test("an agent can find the import controls", async () => {
  await open()
  await screen.findByRole("button", { name: "Choose CSV" })
  const agent = createAgent()
  const labels = agent
    .snapshot()
    .filter((entry) => !entry.offPage && entry.component !== "more" && entry.component !== "closed")
    .map((entry) => entry.label)
  for (const label of ["What is in this file", "Choose CSV", "Import"]) {
    expect(labels).toContain(label)
  }
})
