import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { getItem, listItems, saveItem } from "../../db/repos/items"
import { setModule } from "../../db/repos/settings"
import { movementsQuery, stockItemQuery } from "../../db/repos/stock"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const button = (name: string) => screen.getByRole("button", { name })
const tracks = () => screen.queryByRole("checkbox", { name: "Keep track of stock" })

async function open(path: string, on = true) {
  const view = await renderRoutes(routes, "elsewhere")
  await view.store.write((db) => setModule(db, "stock", on))
  await act(() => view.router.navigate(`/next/${path}`))
  const find = (name: string) =>
    view.store.write((db) => listItems(db).find((item) => item.name === name)!)
  return { ...view, find }
}

test("turning tracking on saves what's on hand as a count, at the item's cost", async () => {
  const { user, store, router, find } = await open("items/new")
  await screen.findByRole("textbox", { name: "Item name" })
  expect(tracks()).toBeNull()
  await user.click(screen.getByRole("radio", { name: "Product" }))
  await user.type(field("Item name"), "Screw")
  await user.type(field("Cost"), "0.10")
  await user.click(tracks()!)
  await user.type(field("Reorder level"), "20")
  await user.type(field("On hand now"), "1,000")
  await user.dblClick(button("Save"))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/items"))

  const screw = await find("Screw")
  expect(screw).toMatchObject({ tracks_stock: true, reorder_level: "20" })
  const history = await store.query(movementsQuery({ item_id: screw.id }))
  expect(history.map(({ reason, quantity, unit_cost }) => [reason, quantity, unit_cost])).toEqual([
    ["count", "1000", "0.1"],
  ])
  // The list shows it, linked, and the form links there instead of asking again.
  const link = await screen.findByRole("link", { name: "1,000" })
  expect(link.getAttribute("href")).toBe(`/next/stock/${screw.id}`)
  await act(() => router.navigate(`/next/items/${screw.id}/edit`))
  await screen.findByRole("link", { name: "See stock and movements" })
  expect(screen.queryByRole("textbox", { name: "On hand now" })).toBeNull()

  await user.click(tracks()!)
  expect(screen.getByText(/^Saving stops tracking its stock/)).toBeTruthy()
  await user.click(button("Save"))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/items"))
  expect(await store.write((db) => getItem(db, screw.id))).toMatchObject({ tracks_stock: false })
  expect(await store.query(stockItemQuery(screw.id))).toBeNull()

  // On again, the count starts from what the history comes to.
  await act(() => router.navigate(`/next/items/${screw.id}/edit`))
  await user.click(await screen.findByRole("checkbox", { name: "Keep track of stock" }))
  await user.type(field("On hand now"), "7")
  await user.click(button("Save"))
  await waitFor(async () =>
    expect((await store.query(stockItemQuery(screw.id)))?.on_hand).toBe("7"),
  )
})

test("a bad quantity on hand saves nothing, and a service never shows tracking", async () => {
  const { user, find } = await open("items/new")
  await user.click(await screen.findByRole("radio", { name: "Product" }))
  await user.type(field("Item name"), "Nail")
  await user.click(tracks()!)
  await user.type(field("On hand now"), "1.1234567")
  await user.click(button("Save"))
  screen.getByRole("link", { name: /^On hand now must be a number/ })
  expect(await find("Nail")).toBeUndefined()
  await user.click(screen.getByRole("radio", { name: "Service" }))
  expect(tracks()).toBeNull()
})

test("with Stock off there's no tracking or on hand, and what was stored stays", async () => {
  const { user, store, router } = await open("items", false)
  const id = await store.write((db) =>
    saveItem(db, { type: "product", name: "Bolt", tracks_stock: true, reorder_level: "3" }),
  )
  const table = await screen.findByRole("table", { name: "Items" })
  await within(table).findByRole("cell", { name: "Bolt" })
  expect(within(table).queryByRole("columnheader", { name: "On hand" })).toBeNull()
  await act(() => router.navigate(`/next/items/${id}/edit`))
  await screen.findByRole("textbox", { name: "SKU" })
  expect(tracks()).toBeNull()
  await user.click(button("Save"))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/items"))
  expect(await store.write((db) => getItem(db, id))).toMatchObject({
    tracks_stock: true,
    reorder_level: "3",
  })
})
