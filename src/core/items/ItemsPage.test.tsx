import { act, screen, within } from "@testing-library/react"
import { expect, test } from "vitest"
import { saveItem } from "../../db/repos/items"
import { renderWithStore } from "../test-utils"
import { ItemsPage } from "./ItemsPage"

const cells = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))

test("items show each price exactly", async () => {
  const { store } = await renderWithStore(<ItemsPage />)
  await screen.findByRole("table", { name: "Items" })
  await act(() =>
    store.write((db) => {
      saveItem(db, {
        type: "product",
        name: "Screw",
        prices: [{ currency: "USD", unit_price: "0.125" }],
      })
    }),
  )
  await screen.findByRole("cell", { name: "Screw" })
  expect(cells()).toEqual([
    ["Consulting", "Service", "hour", "$120.00", ""],
    ["Screw", "Product", "–", "$0.125", ""],
  ])
})
