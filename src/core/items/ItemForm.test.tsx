import { act, screen, waitFor } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { getItem, listItems, saveItem } from "../../db/repos/items"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const button = (name: string) => screen.getByRole("button", { name })
const all = (store: Awaited<ReturnType<typeof renderRoutes>>["store"]) =>
  store.write((db) => listItems(db))

test("a product keeps its decimals exactly, in more than one currency", async () => {
  const { user, store, router } = await renderRoutes(routes, "items/new")
  await screen.findByRole("textbox", { name: "Item name" })
  expect(screen.queryByRole("textbox", { name: "SKU" })).toBeNull()
  await user.click(screen.getByRole("radio", { name: "Product" }))
  expect(screen.queryByRole("textbox", { name: /stock|reorder/i })).toBeNull()
  await user.type(field("Item name"), "Screw")
  await user.type(field("Price (USD)"), "$1,234.50")
  await user.click(button("Add a price in another currency"))
  expect(document.activeElement).toBe(field("Price 2 amount"))
  await user.type(field("Price 2 amount"), "0.1250")
  await user.click(button("Add a price in another currency"))
  await user.click(button("Remove price 3"))
  expect(document.activeElement).toBe(button("Remove price 2"))
  await user.type(field("SKU"), "SC-1")
  await user.type(field("Cost"), "0.10")
  await user.click(button("Save"))

  await waitFor(() => expect(router.state.location.pathname).toBe("/next/items"))
  expect(await screen.findByText("Added Screw")).toBeTruthy()
  const screw = (await all(store)).find((item) => item.name === "Screw")!
  expect(screw).toMatchObject({ type: "product", sku: "SC-1", cost: "0.10", is_taxable: true })
  expect(screw.prices).toEqual([
    { currency: "EUR", unit_price: "0.1250" },
    { currency: "USD", unit_price: "1234.50" },
  ])
})

test("problems are tied to their fields and nothing is saved", async () => {
  const { user, store } = await renderRoutes(routes, "items/new")
  await user.type(await screen.findByRole("textbox", { name: "Price (USD)" }), "-5")
  await user.click(button("Save"))
  screen.getByRole("heading", { name: "2 problems to fix" })
  await user.click(screen.getByRole("link", { name: /^Price 1 must be a number/ }))
  expect(document.activeElement).toBe(field("Price (USD)"))
  expect(field("Price (USD)").getAttribute("aria-invalid")).toBe("true")
  expect(field("Item name").getAttribute("aria-invalid")).toBe("true")
  expect(await all(store)).toHaveLength(1)
})

test("editing a service keeps its price, and leaving unsaved changes asks", async () => {
  const { user, store, item, router } = await renderRoutes(routes, "items")
  await act(() => router.navigate(`/next/items/${item}/edit`))
  await screen.findByRole("heading", { name: "Edit Consulting" })
  expect(field("Price (USD)").value).toBe("120")
  await user.click(screen.getByRole("checkbox", { name: "Taxable" }))
  await user.click(button("Cancel"))
  await user.click(await screen.findByRole("button", { name: "Stay" }))
  await user.click(button("Save"))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/items"))
  expect(await store.write((db) => getItem(db, item))).toMatchObject({
    is_taxable: false,
    unit_label: "hour",
    prices: [{ currency: "USD", unit_price: "120" }],
  })
})

test("the list archives with an undo and restores", async () => {
  const { user, store } = await renderRoutes(routes, "items")
  await act(() =>
    store.write((db) => {
      saveItem(db, { type: "service", name: "Design" })
    }),
  )
  const archive = async () => {
    await user.click(await screen.findByRole("button", { name: "Actions for Design" }))
    await user.click(await screen.findByRole("menuitem", { name: "Archive" }))
    await waitFor(() => expect(screen.queryByRole("link", { name: "Design" })).toBeNull())
  }
  await archive()
  await user.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByRole("link", { name: "Design" })
  await archive()
  await user.click(screen.getByRole("radio", { name: "Archived" }))
  await user.click(button("Actions for Design"))
  await user.click(await screen.findByRole("menuitem", { name: "Restore" }))
  await user.click(screen.getByRole("radio", { name: "Active" }))
  await screen.findByRole("link", { name: "Design" })
})

test("an item that doesn't exist says so", async () => {
  await renderRoutes(routes, "items/nope/edit")
  await screen.findByRole("heading", { level: 1, name: "Item not found" })
})
