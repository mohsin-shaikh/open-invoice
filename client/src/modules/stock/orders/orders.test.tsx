import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { renderRoutes } from "../../../core/test-utils"
import { getDocument, issueDocument, saveDraft } from "../../../db/repos/documents"
import { saveItem } from "../../../db/repos/items"
import { saveParty } from "../../../db/repos/parties"
import { setModule } from "../../../db/repos/settings"
import { stockItemQuery } from "../../../db/repos/stock"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

type Options = { currency?: string; due_date?: string; untracked?: boolean; path?: string }

/** Order "one", PO-0001: 10 widgets at 2.50 and 4 gadgets at 3, or one untracked line. */
async function open({ currency, due_date, untracked, path = "purchase-orders/one" }: Options = {}) {
  const view = await renderRoutes(routes, "none")
  const items = await act(() =>
    view.store.write((db) => {
      setModule(db, "stock", true)
      const supplier = saveParty(db, { name: "Initech", is_supplier: true, currency })
      const product = (name: string) =>
        saveItem(db, { type: "product", name, tracks_stock: true })
      const widget = product("Widget")
      const gadget = product("Gadget")
      const line = (id: string, item_id: string, quantity: string, unit_price: string) => ({
        id,
        item_id,
        quantity,
        unit_price,
      })
      saveDraft(db, {
        id: "one",
        type: "purchase_order",
        party_id: supplier,
        currency: currency ?? "USD",
        issue_date: "2020-01-01",
        due_date,
        lines: untracked
          ? [{ id: "l0", name: "Freight", quantity: "1", unit_price: "20" }]
          : [line("l1", widget, "10", "2.50"), line("l2", gadget, "4", "3")],
      })
      issueDocument(db, "one")
      return { widget, gadget }
    }),
  )
  await act(() => view.router.navigate(`/next/${path}`))
  const onHand = async (id: string) =>
    (await view.store.write((db) => stockItemQuery(id).read(db)))!.on_hand
  const state = async () => (await view.store.write((db) => getDocument(db, "one")!)).state
  return { ...view, ...items, onHand, state }
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const find = (name: string | RegExp) => screen.findByRole("button", { name })
const heading = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name })

async function receiving(view: Awaited<ReturnType<typeof open>>) {
  await view.user.click(await find("Receive…"))
  const dialog = await screen.findByRole("dialog", { name: "Receive PO-0001" })
  const line = (name: string) => within(within(dialog).getByRole("group", { name }))
  const field = (item: string, name: "Quantity" | "Cost of one") =>
    line(item).getByRole<HTMLInputElement>("textbox", { name })
  const type = async (item: string, name: "Quantity" | "Cost of one", value: string) => {
    await view.user.clear(field(item, name))
    if (value) await view.user.type(field(item, name), value)
  }
  const send = () => view.user.click(within(dialog).getByRole("button", { name: "Receive" }))
  return { dialog, line, field, type, send }
}

test("an order is received in two parts, more than ordered, and a delivery is taken back whole", async () => {
  const view = await open()
  await heading("Purchase order PO-0001")

  const first = await receiving(view)
  expect(first.field("Widget", "Quantity").value).toBe("10")
  expect(first.field("Widget", "Cost of one").value).toBe("2.5")
  await first.type("Widget", "Quantity", "6")
  await first.type("Gadget", "Quantity", "")
  await view.user.type(within(first.dialog).getByRole("textbox", { name: "Note" }), "PS-77")
  await first.send()

  expect(await screen.findByText("Received 6 Widget on PO-0001")).toBeTruthy()
  expect(await view.onHand(view.widget)).toBe("6")
  expect(await view.onHand(view.gadget)).toBe("0")
  expect(await view.state()).toBe("partly_received")
  expect(screen.getByText("PS-77")).toBeTruthy()
  await waitFor(() => expect(document.activeElement).toBe(button("Receive…")))

  const second = await receiving(view)
  expect(second.field("Widget", "Quantity").value).toBe("4")
  await second.type("Widget", "Quantity", "5")
  expect(second.line("Widget").getByText("More than the 4 still to come.")).toBeTruthy()
  await second.send()
  await screen.findByText("Received 5 Widget, 4 Gadget on PO-0001")
  expect(await view.onHand(view.widget)).toBe("11")
  expect(await view.state()).toBe("received")
  expect(screen.queryByRole("button", { name: "Close…" })).toBeNull()

  const said = screen.getByText("Received 5 Widget, 4 Gadget on PO-0001")
  const notice = said.closest<HTMLElement>('[data-slot="toast"]')!
  await view.user.click(within(notice).getByRole("button", { name: "Undo" }))
  await waitFor(async () => expect(await view.onHand(view.widget)).toBe("6"))
  expect(await view.onHand(view.gadget)).toBe("0")
})

test("voiding waits until every delivery is undone", async () => {
  const view = await open()
  const part = await receiving(view)
  await part.type("Widget", "Quantity", "2")
  await part.type("Gadget", "Quantity", "")
  await part.send()
  await screen.findByRole("button", { name: /^Undo delivery of 2 Widget/ })

  await view.user.click(button("Void…"))
  const refused = await screen.findByRole("alertdialog", { name: "PO-0001 can't be voided yet" })
  expect(within(refused).queryByRole("button", { name: "Void order" })).toBeNull()
  await view.user.click(within(refused).getByRole("button", { name: "See deliveries" }))
  const deliveries = screen.getByRole("heading", { name: "Deliveries" })
  await waitFor(() => expect(document.activeElement).toBe(deliveries))

  await view.user.click(button(/^Undo delivery of 2 Widget/))
  await screen.findByText("Undone")
  expect(document.activeElement).toBe(deliveries)
  expect(await view.onHand(view.widget)).toBe("0")

  await view.user.click(button("Void…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Void PO-0001?" })
  await view.user.click(within(dialog).getByRole("button", { name: "Void order" }))
  await waitFor(async () => expect(await view.state()).toBe("void"))
  expect(screen.queryByRole("button", { name: "Receive…" })).toBeNull()
})

test("an order closed short says what isn't coming", async () => {
  const view = await open()
  const part = await receiving(view)
  await part.type("Widget", "Quantity", "7")
  await part.type("Gadget", "Quantity", "")
  await part.send()
  await screen.findByText("Received 7 Widget on PO-0001")

  await view.user.click(button("Close…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Close PO-0001?" })
  expect(within(dialog).getAllByRole("listitem").map((item) => item.textContent)).toEqual([
    "3 Widget",
    "4 Gadget",
  ])
  await view.user.click(within(dialog).getByRole("button", { name: "Close order" }))
  await waitFor(async () => expect(await view.state()).toBe("closed"))
  expect(screen.queryByRole("button", { name: "Receive…" })).toBeNull()
  expect(screen.getByText(/Not coming 3/)).toBeTruthy()
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })),
  )
})

test("in another currency the cost starts empty, and errors land on their own line", async () => {
  const view = await open({ currency: "EUR" })
  const part = await receiving(view)
  expect(part.field("Widget", "Cost of one").value).toBe("")
  expect(part.line("Widget").getByText("In USD, your business's currency, not EUR.")).toBeTruthy()

  await part.type("Widget", "Quantity", "")
  await part.type("Gadget", "Quantity", "0")
  await part.send()
  await part.line("Gadget").findByText("Quantity must be more than zero.")
  expect(document.activeElement).toBe(part.field("Gadget", "Quantity"))
  expect(part.line("Widget").queryByText(/must be/)).toBeNull()

  await part.type("Gadget", "Quantity", "")
  await part.send()
  expect(within(part.dialog).getByRole("alert").textContent).toBe(
    "Enter what arrived for at least one item.",
  )

  await part.type("Gadget", "Quantity", "2")
  await part.type("Gadget", "Cost of one", "3.30")
  await part.send()
  await screen.findByText("Received 2 Gadget on PO-0001")
  expect(screen.getByRole("cell", { name: "$3.30" })).toBeTruthy()
})

test("an order with nothing tracked explains there's nothing to receive", async () => {
  const view = await open({ untracked: true })
  await view.user.click(await find("Receive…"))
  const dialog = await screen.findByRole("dialog", { name: "Receive PO-0001" })
  expect(within(dialog).getByText(/nothing to receive/)).toBeTruthy()
  expect(within(dialog).queryByRole("textbox")).toBeNull()
  await view.user.click(within(dialog).getByRole("button", { name: "Close" }))
  expect(screen.getByText("Nothing on this order is tracked in stock.")).toBeTruthy()
  expect(button("Close…")).toBeTruthy()
})

test("an order past its delivery date says it's late, in the list and on its page", async () => {
  const view = await open({ due_date: "2020-02-01", path: "purchase-orders" })
  const table = await screen.findByRole("table", { name: "Purchase orders" })
  expect(within(table).getByText("Late")).toBeTruthy()
  await view.user.click(within(table).getByRole("link", { name: "PO-0001" }))
  await heading("Purchase order PO-0001")
  expect(screen.getByText("Late")).toBeTruthy()
  expect(screen.getByText(/Late: was due/)).toBeTruthy()
})
