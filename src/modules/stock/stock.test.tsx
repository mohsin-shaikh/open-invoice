import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import type { Database } from "sql.js"
import { afterEach, expect, test, vi } from "vitest"
import { renderRoutes } from "../../core/test-utils"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { saveItem, type ItemInput } from "../../db/repos/items"
import { setModule } from "../../db/repos/settings"
import { adjustStock, countStock, movementsQuery, stockQuery } from "../../db/repos/stock"
import { stock } from "."

vi.mock("../../core/invoices/csv", async (original) => ({
  ...(await original<typeof import("../../core/invoices/csv")>()),
  download: vi.fn(),
}))

afterEach(() => {
  toast.dismiss()
})

const product = (db: Database, name: string, values: Partial<ItemInput> = {}) =>
  saveItem(db, { type: "product", name, tracks_stock: true, ...values })

const count = (db: Database, item_id: string, counted: string, expected = "0") =>
  countStock(db, [{ item_id, counted, expected }])

function sell(db: Database, client: string, item_id: string, quantity: string) {
  const id = saveDraft(db, {
    type: "invoice",
    party_id: client,
    issue_date: "2026-12-22",
    lines: [{ id: crypto.randomUUID(), item_id, name: "Sold", quantity, unit_price: "5" }],
  })
  issueDocument(db, id)
  return id
}

async function open(path: string) {
  const view = await renderRoutes(stock.routes, "elsewhere")
  const ids = await view.store.write((db) => {
    setModule(db, "stock", true)
    const widget = product(db, "Widget", {
      sku: "W-1",
      barcode: "0012345678905",
      cost: "2.50",
      unit_label: "box",
      reorder_level: "5",
    })
    const gadget = product(db, "Gadget", { sku: "G-1" })
    count(db, widget, "4")
    return { widget, gadget }
  })
  const go = (to: string) =>
    act(() => view.router.navigate(`/next/${to.replace(":widget", ids.widget)}`))
  await go(path)
  const onHand = async (id = ids.widget) =>
    (await view.store.query(stockQuery())).find((item) => item.id === id)!.on_hand
  return { ...view, ...ids, go, onHand }
}

const rows = (name: string) =>
  within(screen.getByRole("table", { name })).getAllByRole("row").slice(1)
const box = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const button = (name: string | RegExp) => screen.getByRole("button", { name })

test("the list says what's low, below zero and unknown, and filters and searches", async () => {
  const { user, store, gadget } = await open("stock")
  await screen.findByRole("table", { name: "Stock" })
  await act(() =>
    store.write((db) => {
      adjustStock(db, { item_id: gadget, quantity: "-2", note: "Lost" })
    }),
  )
  await screen.findByText("Below zero", { selector: ".nx-badge" })
  const [first, second] = rows("Stock")
  expect(first.textContent).toContain("Gadget")
  expect(first.textContent).toContain("Unknown")
  expect(second.textContent).toMatch(/Widget.*To reorder.*4 box.*\$2\.50.*\$10\.00/)
  expect(screen.getByText(/Total value shown/).textContent).toBe("Total value shown: $10.00")
  expect(screen.getByRole("link", { name: "Order what's low" }).getAttribute("href")).toMatch(
    /purchase-orders\/new\?items=/,
  )

  await user.click(screen.getByRole("radio", { name: "Below zero" }))
  expect(rows("Stock")).toHaveLength(1)
  await user.click(screen.getByRole("radio", { name: "All" }))
  await user.type(screen.getByRole("searchbox", { name: "Search stock" }), "0012345")
  expect(rows("Stock")).toHaveLength(1)
  await user.click(button("Export CSV"))
  expect(await screen.findByText("Exported 1 item")).toBeTruthy()
})

test("a count refused after a sale says what's on hand, keeps what was typed, then saves", async () => {
  const { user, store, client, widget, onHand } = await open("stock/:widget")
  await user.click(await screen.findByRole("button", { name: "Count" }))
  await user.type(box("What's there"), "6")
  expect(screen.getByText("Difference: +2")).toBeTruthy()
  await act(() => store.write((db) => void sell(db, client, widget, "1")))
  await user.click(button("Save"))
  expect(await screen.findByText("On hand is now 3 box. Check your count and save again.")).toBeTruthy()
  expect(box("What's there").value).toBe("6")
  expect(screen.getByText("Expected: 3 box")).toBeTruthy()
  expect(await onHand()).toBe("3")
  await user.click(button("Save"))
  await waitFor(async () => expect(await onHand()).toBe("6"))
  await waitFor(() => expect(document.activeElement).toBe(button("Count")))
})

test("adjusting needs a reason, shows in the history, and can be taken back once", async () => {
  const { user, store, client, widget, onHand } = await open("stock/:widget")
  await user.click(await screen.findByRole("button", { name: "Adjust" }))
  await user.click(screen.getByRole("radio", { name: "Take away" }))
  expect(screen.queryByRole("textbox", { name: "Cost of one" })).toBeNull()
  await user.type(box("How many"), "1.5")
  await user.click(button("Save"))
  expect(box("Why").getAttribute("aria-invalid")).toBe("true")
  expect(document.activeElement).toBe(box("Why"))
  await user.type(box("Why"), "Damaged")
  await user.dblClick(button("Save"))
  await waitFor(async () => expect(await onHand()).toBe("2.5"))

  const invoice = await store.write((db) => sell(db, client, widget, "1"))
  const sale = await screen.findByRole("link", { name: "INV-0001" })
  expect(sale.getAttribute("href")).toBe(`/next/invoices/${invoice}`)
  const adjusted = rows("Movements")[1]
  expect(adjusted.textContent).toMatch(/Adjusted.*-1\.5.*2\.5.*\$2\.50.*Damaged/)
  // A sale is taken back by voiding its document, not here.
  expect(within(rows("Movements")[0]).queryByRole("button")).toBeNull()

  await user.click(within(adjusted).getByRole("button", { name: /^Undo adjusted -1\.5/ }))
  await waitFor(async () => expect(await onHand()).toBe("3"))
  await screen.findByText("Taken back")
  expect(rows("Movements")[0].textContent).toContain("Undo")
  await waitFor(() => expect(document.activeElement?.textContent).toContain("Taken back"))
  expect(screen.queryByRole("button", { name: /^Undo adjusted/ })).toBeNull()
})

test("scanning goes to the item's count, and an unknown code is said and stays selected", async () => {
  const { user } = await open("stock/count")
  const scan = await screen.findByRole<HTMLInputElement>("textbox", { name: "Scan or type a code" })
  await user.type(screen.getByRole("searchbox", { name: "Search items" }), "gad")
  expect(screen.queryByRole("textbox", { name: "Counted, Widget" })).toBeNull()
  await user.type(scan, "0012345678905{Enter}")
  expect(document.activeElement).toBe(box("Counted, Widget"))
  await user.keyboard("7{Enter}")
  expect(document.activeElement).toBe(scan)
  expect(screen.getByText("Difference: +3")).toBeTruthy()

  // Nothing awaited between the code and Enter.
  fireEvent.input(scan, { target: { value: "g-1" } })
  fireEvent.keyDown(scan, { key: "Enter" })
  expect(document.activeElement).toBe(box("Counted, Gadget"))

  await user.type(scan, "nope{Enter}")
  expect(screen.getByText("No tracked item has the barcode or SKU “nope”.").getAttribute("role")).toBe("alert")
  expect(document.activeElement).toBe(scan)
  expect([scan.selectionStart, scan.selectionEnd]).toEqual([0, 4])
})

test("an item scanned straight after typing a count is gone to, and the count stays", async () => {
  const { user } = await open("stock/count")
  await screen.findByRole("list", { name: "Items to count" })
  await user.type(box("Counted, Gadget"), "120012345678905{Enter}")
  expect(box("Counted, Gadget").value).toBe("12")
  expect(document.activeElement).toBe(box("Counted, Widget"))
  // The same item scanned again leaves it to be counted.
  await user.keyboard("0012345678905{Enter}")
  expect(box("Counted, Widget").value).toBe("")
  expect(document.activeElement).toBe(box("Counted, Widget"))
})

test("saving counts only what's filled, all or none, and shows what was refused", async () => {
  const { user, store, client, widget, gadget, onHand, router } = await open("stock/count")
  await user.click(await screen.findByRole("button", { name: "Save count" }))
  screen.getByRole("heading", { name: "1 problem to fix" })
  await user.type(box("Counted, Gadget"), "3")
  await user.type(box("Counted, Widget"), "9")
  await act(() => store.write((db) => void sell(db, client, widget, "1")))
  await user.click(button("Save count"))
  const link = await screen.findByRole("link", { name: /^Widget: On hand is now 3\./ })
  expect(await onHand(gadget)).toBe("0")
  expect(box("Counted, Widget").value).toBe("9")
  expect(screen.getByText("Difference: +6")).toBeTruthy()
  await user.click(link)
  expect(document.activeElement).toBe(box("Counted, Widget"))

  await user.click(button("Cancel"))
  await user.click(await screen.findByRole("button", { name: "Stay" }))
  await user.dblClick(button("Save count"))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/stock"))
  expect([await onHand(), await onHand(gadget)]).toEqual(["9", "3"])
  const history = await store.query(movementsQuery({ item_id: gadget }))
  expect(history).toHaveLength(1)
  expect(await screen.findByText("Counted 2 items")).toBeTruthy()
})

test("two thousand items are counted a page at a time, keeping what's typed", async () => {
  const { user, store, go } = await open("elsewhere")
  await store.write((db) => {
    for (let i = 1; i <= 2000; i++) product(db, `Part ${i}`, { sku: `P${i}` })
  })
  await go("stock/count")
  const scan = await screen.findByRole("textbox", { name: "Scan or type a code" })
  const list = screen.getByRole("list", { name: "Items to count" })
  expect(within(list).getAllByRole("listitem")).toHaveLength(50)
  await user.type(scan, "P1500{Enter}")
  expect(document.activeElement).toBe(box("Counted, Part 1500"))
  await user.keyboard("2{Enter}")
  await user.type(scan, "P3{Enter}")
  await user.type(scan, "P1500{Enter}")
  expect(box("Counted, Part 1500").value).toBe("2")
  // Turning the page doesn't submit the form.
  await user.click(screen.getByRole("button", { name: "Next" }))
  expect(screen.queryByRole("heading", { name: /to fix/ })).toBeNull()
  expect(screen.getByText("1 item filled in.")).toBeTruthy()
}, 20_000)
