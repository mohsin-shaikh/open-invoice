import { waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { today } from "../../core/read"
import { getDocument, issueDocument, saveDraft } from "../../db/repos/documents"
import { itemsQuery, saveItem } from "../../db/repos/items"
import { saveParty } from "../../db/repos/parties"
import { newPurchaseOrder, orderLinesQuery } from "../../db/repos/purchases"
import { setModule } from "../../db/repos/settings"
import { countStock, stockItemQuery } from "../../db/repos/stock"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { answer, ask, call, leave } from "../../test/online"

afterEach(leave)

/** Stock on, a tracked Widget with 10 on hand, and an issued order for 4 Widgets and 6 Bolts. */
async function seed({ stock = true, issued = true } = {}) {
  await seedBooks()
  return changeBooks((db) => {
    setModule(db, "stock", true)
    const widget = saveItem(db, { name: "Widget", type: "product", tracks_stock: true })
    const bolt = saveItem(db, { name: "Bolt", type: "product", tracks_stock: true })
    countStock(db, [{ item_id: widget, counted: "10", expected: "0" }])
    const supplier = saveParty(db, { name: "Paper Co", is_supplier: true })
    const line = (item_id: string, name: string, quantity: string) => ({ id: crypto.randomUUID(), item_id, name, quantity, unit_price: "2" })
    const order = saveDraft(db, {
      ...newPurchaseOrder(db, { party_id: supplier, today: today() }),
      id: crypto.randomUUID(),
      lines: [line(widget, "Widget", "4"), line(bolt, "Bolt", "6")],
    }) as unknown as string
    if (issued) issueDocument(db, order)
    if (!stock) setModule(db, "stock", false)
    return { widget, bolt, order, number: getDocument(db, order)!.number }
  })
}

const items = () => readBooks((db) => itemsQuery({ includeArchived: true }).read(db))
const item = async (name: string) => (await items()).find((found) => found.name === name)!
const onHand = (id: string) => readBooks((db) => stockItemQuery(id).read(db)!.on_hand)
const received = (order: string) =>
  readBooks((db) => orderLinesQuery(order).read(db).map((line) => [line.name, line.received]))

const done = async (result: ReturnType<typeof ask>) => {
  const run = await result
  expect(run.status, run.message).toBe("done")
}
const allowed = async (words: RegExp, result: ReturnType<typeof ask>) => {
  expect(await answer("Allow")).toMatch(words)
  await done(result)
}
const refused = async (words: RegExp, result: ReturnType<typeof ask>) => {
  expect(await answer("Don't allow")).toMatch(words)
  expect((await result).status).toBe("failed")
}

describe("add_item", () => {
  test("adds a service with a price and unit", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    await done(ask("add design", call("add_item", { name: "Design", price: 120.5, unit: "hour" })))
    await waitFor(async () => expect(await items()).toHaveLength(1))
    expect(await item("Design")).toMatchObject({ type: "service", unit_label: "hour", prices: [{ unit_price: "120.5" }] })
  })

  test("adds a tracked product with a starting count, after asking", async () => {
    await seed()
    await renderBooks("/invoices")
    await allowed(
      /Sets the stock of Screw to 25/,
      ask("add screws", call("add_item", { name: "Screw", sku: "S-1", cost: 1, on_hand: 25, reorder_level: 5 })),
    )
    await waitFor(async () => expect(await item("Screw")).toBeDefined())
    const screw = await item("Screw")
    expect(screw).toMatchObject({ type: "product", sku: "S-1", cost: "1", tracks_stock: true, reorder_level: "5" })
    expect(await onHand(screw.id)).toBe("25")
  })

  test("refused, adds nothing", async () => {
    await seed()
    await renderBooks("/invoices")
    await refused(/Sets the stock/, ask("add screws", call("add_item", { name: "Screw", on_hand: 25 })))
    expect(await items()).toHaveLength(2)
  })

  test("tracking with Stock off says so", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const result = await ask("add screws", call("add_item", { name: "Screw", on_hand: 2 }))
    expect(result).toMatchObject({ status: "said", done: [] })
    expect(result.message).toContain("Stock is switched off")
    expect(await items()).toHaveLength(0)
  })
})

describe("update_item", () => {
  test("changes the price and name", async () => {
    await seed()
    await renderBooks("/invoices")
    await done(ask("rename widget", call("update_item", { item: "widget", new_name: "Gadget", price: 9.99 })))
    await waitFor(async () => expect(await item("Gadget")).toBeDefined())
    expect((await item("Gadget")).prices).toMatchObject([{ unit_price: "9.99" }])
  })

  test("a missing item, or two, changes nothing", async () => {
    await seedBooks()
    await changeBooks((db) => {
      saveItem(db, { name: "Blue widget", type: "service" })
      saveItem(db, { name: "Red widget", type: "service" })
    })
    await renderBooks("/invoices")
    const none = await ask("update gizmo", call("update_item", { item: "gizmo", price: 1 }))
    expect(none.message).toBe("I couldn't find an item for “gizmo”.")
    const two = await ask("update widget", call("update_item", { item: "widget", price: 1 }))
    expect(two.message).toContain("More than one item matches “widget”")
    expect((await items()).every((found) => found.prices.length === 0)).toBe(true)
  })

  test("giving up stock tracking asks, and refusing keeps it", async () => {
    await seed()
    await renderBooks("/invoices")
    await refused(/Stops keeping track of the stock of Widget/, ask("untrack", call("update_item", { item: "widget", track_stock: false })))
    expect((await item("Widget")).tracks_stock).toBe(true)
  })

  test("a service has no SKU", async () => {
    await seedBooks()
    await changeBooks((db) => saveItem(db, { name: "Design", type: "service" }))
    await renderBooks("/invoices")
    const result = await ask("sku", call("update_item", { item: "Design", sku: "D1" }))
    expect(result.status).toBe("failed")
    expect(result.message).toContain("only products have that")
    expect((await item("Design")).sku).toBeNull()
  })
})

describe("archive_item", () => {
  test("archives and restores, and says when there's nothing to do", async () => {
    await seed()
    await renderBooks("/invoices")
    await done(ask("archive widget", call("archive_item", { item: "widget" })))
    await waitFor(async () => expect((await item("Widget")).archived_at).not.toBeNull())
    const again = await ask("archive widget", call("archive_item", { item: "widget" }))
    expect(again.message).toContain("Widget is already archived")
    await done(ask("restore widget", call("archive_item", { item: "widget", restore: true })))
    await waitFor(async () => expect((await item("Widget")).archived_at).toBeNull())
  })

  test("a missing item", async () => {
    await seed()
    await renderBooks("/invoices")
    const result = await ask("archive gizmo", call("archive_item", { item: "gizmo" }))
    expect(result.message).toBe("I couldn't find an item for “gizmo”.")
  })
})

describe("adjust_stock", () => {
  test.each([
    [{ action: "add", quantity: 3, note: "found" }, /Adds 3 of Widget/, "13"],
    [{ action: "remove", quantity: 2.5, note: "damaged" }, /Takes 2.5 of Widget out/, "7.5"],
    [{ action: "count", quantity: 7 }, /Sets the stock of Widget to 7/, "7"],
  ])("%o", async (args, words, expected) => {
    const { widget } = await seed()
    await renderBooks("/invoices")
    await allowed(words, ask("stock", call("adjust_stock", { item: "widget", ...args })))
    await waitFor(async () => expect(await onHand(widget)).toBe(expected))
  })

  test("refused, changes nothing", async () => {
    const { widget } = await seed()
    await renderBooks("/invoices")
    await refused(/Takes 2 of Widget/, ask("stock", call("adjust_stock", { item: "widget", action: "remove", quantity: 2, note: "lost" })))
    expect(await onHand(widget)).toBe("10")
  })

  test("adding without a reason, a missing item, and Stock off", async () => {
    const { widget } = await seed()
    await renderBooks("/invoices")
    const bare = await ask("add 3 widgets", call("adjust_stock", { item: "widget", action: "add", quantity: 3 }))
    expect(bare.message).toContain("say why")
    const none = await ask("count", call("adjust_stock", { item: "gizmo", action: "count", quantity: 3 }))
    expect(none.message).toBe("I couldn't find a tracked item called “gizmo”.")
    expect(await onHand(widget)).toBe("10")
  })

  test("Stock off", async () => {
    await seed({ stock: false })
    await renderBooks("/invoices")
    const result = await ask("count", call("adjust_stock", { item: "widget", action: "count", quantity: 3 }))
    expect(result).toMatchObject({ status: "said", done: [] })
    expect(result.message).toContain("Stock is switched off")
  })

  test("two items match", async () => {
    await seed()
    await changeBooks((db) => {
      saveItem(db, { name: "Big gear", type: "product", tracks_stock: true })
      saveItem(db, { name: "Small gear", type: "product", tracks_stock: true })
    })
    await renderBooks("/invoices")
    const result = await ask("count gear", call("adjust_stock", { item: "gear", action: "count", quantity: 3 }))
    expect(result.message).toContain("More than one tracked item matches “gear”")
  })
})

describe("receive_order", () => {
  test("receives everything left, by number", async () => {
    const { order, number } = await seed()
    await renderBooks("/invoices")
    await allowed(/Receives 4 Widget, 6 Bolt into stock/, ask("receive", call("receive_order", { number })))
    await waitFor(async () => expect(await received(order)).toEqual([["Widget", "4"], ["Bolt", "6"]]))
  })

  test("receives part of one line, by supplier", async () => {
    const { order, widget } = await seed()
    await renderBooks("/invoices")
    await allowed(/Receives 2 Widget into stock/, ask("receive", call("receive_order", { supplier: "paper", item: "widget", quantity: 2 })))
    await waitFor(async () => expect(await onHand(widget)).toBe("12"))
    expect(await received(order)).toEqual([["Widget", "2"], ["Bolt", "0"]])
  })

  test("refused, receives nothing", async () => {
    const { order, number } = await seed()
    await renderBooks("/invoices")
    await refused(/Receives/, ask("receive", call("receive_order", { number })))
    expect(await received(order)).toEqual([["Widget", "0"], ["Bolt", "0"]])
  })

  test("an order already received", async () => {
    const { number } = await seed()
    await renderBooks("/invoices")
    await allowed(/Receives/, ask("receive", call("receive_order", { number })))
    const again = await ask("receive", call("receive_order", { number }))
    expect(again.message).toContain("It has nothing left to come.")
  })

  test("a draft can't be received", async () => {
    await seed({ issued: false })
    await renderBooks("/invoices")
    const result = await ask("receive", call("receive_order", { supplier: "Paper Co" }))
    expect(result.message).toContain("I couldn't find a purchase order")
  })

  test("a missing order, two of them, and Stock off", async () => {
    await seed()
    await changeBooks((db) => {
      const supplier = saveParty(db, { name: "Paper Mill", is_supplier: true })
      const order = saveDraft(db, {
        ...newPurchaseOrder(db, { party_id: supplier, today: today() }),
        id: crypto.randomUUID(),
        lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "1" }],
      }) as unknown as string
      issueDocument(db, order)
    })
    await renderBooks("/invoices")
    const none = await ask("receive", call("receive_order", { number: "PO-0099" }))
    expect(none.message).toBe("I couldn't find a purchase order for “PO-0099”.")
    const two = await ask("receive", call("receive_order", { supplier: "paper" }))
    expect(two.message).toContain("More than one purchase order matches “paper”")
  })

  test("Stock off", async () => {
    await seed({ stock: false })
    await renderBooks("/invoices")
    const result = await ask("receive", call("receive_order", { number: "1" }))
    expect(result).toMatchObject({ status: "said", done: [] })
    expect(result.message).toContain("Stock is switched off")
  })
})
