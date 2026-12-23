import { act, screen, within } from "@testing-library/react"
import { expect, test } from "vitest"
import { archiveParty, saveParty } from "../../db/repos/parties"
import { renderWithStore } from "../test-utils"
import { ClientsPage } from "./ClientsPage"

const cells = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))

test("clients leaves out suppliers and archived ones", async () => {
  const { store } = await renderWithStore(<ClientsPage />)
  await screen.findByRole("table", { name: "Clients" })
  await act(() =>
    store.write((db) => {
      saveParty(db, { name: "Paper Co", is_supplier: true })
      archiveParty(db, saveParty(db, { name: "Gone", is_client: true }))
      saveParty(db, { name: "Initech", is_client: true })
    }),
  )
  await screen.findByRole("cell", { name: "Initech" })
  expect(cells().map((row) => row[0])).toEqual(["Globex", "Initech"])
})
