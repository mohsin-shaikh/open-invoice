import { act, screen, waitFor } from "@testing-library/react"
import { expect, test } from "vitest"
import { getSetting } from "../../db/repos/settings"
import { renderWithStore, testModules } from "../test-utils"
import { SettingsPage } from "./SettingsPage"

test("a module switch is saved through the store", async () => {
  const { store, user } = await renderWithStore(<SettingsPage modules={testModules} />)
  const stock = await screen.findByRole("switch", { name: "Stock" })
  const saved = () =>
    store.query({ key: "modules", areas: [], read: (db) => getSetting(db, "modules") })

  await user.click(stock)
  await waitFor(() => expect(stock.getAttribute("aria-checked")).toBe("true"))
  expect(await saved()).toEqual(["stock"])
  await user.click(stock)
  await waitFor(() => expect(stock.getAttribute("aria-checked")).toBe("false"))
  expect(await saved()).toEqual([])
})

test("two switches flipped in the same tick are both saved", async () => {
  const { store } = await renderWithStore(<SettingsPage modules={testModules} />)
  const stock = await screen.findByRole("switch", { name: "Stock" })
  const quotes = screen.getByRole("switch", { name: "Quotes" })

  act(() => {
    stock.click()
    quotes.click()
  })
  await waitFor(() => expect(quotes.getAttribute("aria-checked")).toBe("true"))
  expect(stock.getAttribute("aria-checked")).toBe("true")
  expect(
    await store.query({ key: "modules", areas: [], read: (db) => getSetting(db, "modules") }),
  ).toEqual(["quotes", "stock"])
})
