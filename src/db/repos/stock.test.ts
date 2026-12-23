import { describe, expect, test } from "vitest"
import { row, rows } from "../query.ts"
import { readChanges } from "../replay.ts"
import { ValidationError } from "./common.ts"
import {
  checkIssue,
  closePurchaseOrder,
  copyDocument,
  draftOf,
  getDocument,
  issueDocument,
  newCreditNote,
  newInvoice,
  saveDraft,
  StatusError,
  voidDocument,
  type DocumentDraft,
} from "./documents.ts"
import { findByCode, saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { newPurchaseOrder, orderLinesQuery, receiveOrder } from "./purchases.ts"
import { quoteInvoice } from "./quotes.ts"
import { newQuote } from "./quotes.ts"
import { setModule, updateOrganization } from "./settings.ts"
import {
  adjustStock,
  countStock,
  movementsQuery,
  stockItemQuery,
  stockQuery,
  undoMovement,
} from "./stock.ts"
import { books } from "./testing.ts"

const today = "2026-12-22"

async function setup() {
  const base = await books()
  const { db } = base
  setModule(db, "stock", true)
  const supplier = saveParty(db, { name: "Initech", is_supplier: true })
  const product = (name: string, values: Parameters<typeof saveItem>[1] = {}) =>
    saveItem(db, { type: "product", name, tracks_stock: true, ...values })
  return { ...base, supplier, product }
}
type Set = Awaited<ReturnType<typeof setup>>

const line = (item_id: string, quantity: string, unit_price = "10") => ({
  id: crypto.randomUUID(),
  item_id,
  quantity,
  unit_price,
})

/** A draft invoice taking each item's quantity. */
function draft({ db, client }: Set, ...lines: ReturnType<typeof line>[]) {
  return saveDraft(db, { ...newInvoice(db, { party_id: client, today }), lines })
}

function sell(set: Set, item: string, quantity: string) {
  const id = draft(set, line(item, quantity))
  issueDocument(set.db, id)
  return id
}

function order({ db, supplier }: Set, item: string, quantity: string, unit_price: string) {
  const id = saveDraft(db, {
    ...newPurchaseOrder(db, { party_id: supplier, today }),
    lines: [line(item, quantity, unit_price)],
  })
  issueDocument(db, id)
  return { id, line: orderLinesQuery(id).read(db)[0].line_id }
}

/** Orders and receives at once; returns the movement. */
function deliver(set: Set, item: string, quantity: string, unit_cost: string | null) {
  const found = order(set, item, quantity, unit_cost ?? "1")
  const [movement] = receiveOrder(set.db, {
    order_id: found.id,
    lines: [{ line_id: found.line, quantity, unit_cost }],
  })
  return movement
}

const stock = ({ db }: Set, item: string) => {
  const { on_hand, average_cost, value } = stockItemQuery(item).read(db)!
  return { on_hand, average_cost, value }
}

const unitCosts = ({ db }: Set, item: string) =>
  movementsQuery({ item_id: item })
    .read(db)
    .map((m) => [m.reason, m.quantity, m.unit_cost])
    .reverse()

const count = ({ db }: Set, item_id: string, counted: string, unit_cost?: string) =>
  countStock(db, [{ item_id, counted, expected: stockItemQuery(item_id).read(db)!.on_hand, unit_cost }])[0]

function fields(run: () => unknown) {
  try {
    run()
  } catch (error) {
    if (error instanceof ValidationError) return error.problems.map((problem) => problem.field)
    throw error
  }
  return []
}

/** Refused with these fields, and nothing written. */
function refused({ db }: Set, run: () => unknown, ...expected: string[]) {
  const before = readChanges(db).length
  expect(fields(run)).toEqual(expected)
  expect(readChanges(db).length).toBe(before)
}

describe("average cost", () => {
  test("goods coming in are averaged, and goods going out leave it", async () => {
    const set = await setup()
    const mug = set.product("Mug", { cost: "4" })
    expect(stock(set, mug)).toEqual({ on_hand: "0", average_cost: "4", value: 0 })
    // 10 at the item's own cost.
    count(set, mug, "10")
    // (10 × 4 + 30 × 6) / 40 = 220 / 40 = 5.5
    deliver(set, mug, "30", "6")
    expect(stock(set, mug)).toEqual({ on_hand: "40", average_cost: "5.5", value: 22000 })
    sell(set, mug, "15")
    expect(stock(set, mug)).toEqual({ on_hand: "25", average_cost: "5.5", value: 13750 })
    // (25 × 5.5 + 3 × 1) / 28 = 140.5 / 28 = 5.0178571428…, so 5.017857; × 28 = 140.499996.
    deliver(set, mug, "3", "1")
    expect(stock(set, mug)).toEqual({ on_hand: "28", average_cost: "5.017857", value: 14050 })
    // Without a cost they come in at the average, which stays.
    deliver(set, mug, "2", null)
    expect(stock(set, mug)).toMatchObject({ on_hand: "30", average_cost: "5.017857" })
    expect(unitCosts(set, mug)).toEqual([
      ["count", "10", "4"],
      ["receipt", "30", "6"],
      ["sale", "-15", "5.5"],
      ["receipt", "3", "1"],
      ["receipt", "2", "5.017857"],
    ])
  })

  test("with nothing or less on hand, it becomes the incoming cost", async () => {
    const set = await setup()
    const mug = set.product("Mug", { cost: "4" })
    deliver(set, mug, "2", "7")
    expect(stock(set, mug)).toEqual({ on_hand: "2", average_cost: "7", value: 1400 })
    sell(set, mug, "5")
    expect(stock(set, mug)).toEqual({ on_hand: "-3", average_cost: "7", value: 0 })
    deliver(set, mug, "8", "9")
    expect(stock(set, mug)).toEqual({ on_hand: "5", average_cost: "9", value: 4500 })
  })

  test("is unknown, never zero, until something says what it cost", async () => {
    const set = await setup()
    const mug = set.product("Mug")
    count(set, mug, "5")
    sell(set, mug, "1")
    expect(stock(set, mug)).toEqual({ on_hand: "4", average_cost: null, value: null })
    expect(unitCosts(set, mug)).toEqual([["count", "5", null], ["sale", "-1", null]])
    // There is nothing to average the 4 with, so the cost that is known stands.
    deliver(set, mug, "1", "3")
    expect(stock(set, mug)).toEqual({ on_hand: "5", average_cost: "3", value: 1500 })
    // Nothing on hand is worth nothing, known or not.
    expect(stock(set, set.product("Cap"))).toEqual({ on_hand: "0", average_cost: null, value: 0 })
  })

  test("a delivery taken back takes its value out too", async () => {
    const set = await setup()
    const mug = set.product("Mug")
    count(set, mug, "10", "4")
    const delivery = deliver(set, mug, "10", "8")
    expect(stock(set, mug)).toMatchObject({ average_cost: "6" })
    // (20 × 6 − 10 × 8) / 10 = 4
    undoMovement(set.db, delivery)
    expect(stock(set, mug)).toEqual({ on_hand: "10", average_cost: "4", value: 4000 })
    expect(unitCosts(set, mug).at(-1)).toEqual(["void", "-10", "8"])
  })

  test("and never leaves the average below zero, or changes it with nothing left", async () => {
    const set = await setup()
    const mug = set.product("Mug")
    count(set, mug, "10", "1")
    // (10 + 1000) / 20 = 50.5
    const dear = deliver(set, mug, "10", "100")
    sell(set, mug, "5")
    // 15 × 50.5 − 10 × 100 is below zero.
    undoMovement(set.db, dear)
    expect(stock(set, mug)).toEqual({ on_hand: "5", average_cost: "0", value: 0 })

    const cap = set.product("Cap")
    const only = deliver(set, cap, "3", "2")
    sell(set, cap, "1")
    undoMovement(set.db, only)
    expect(stock(set, cap)).toEqual({ on_hand: "-1", average_cost: "2", value: 0 })
  })

  test("returns come in at what they were sold at, and voids at their movement's cost", async () => {
    const set = await setup()
    const mug = set.product("Mug")
    count(set, mug, "10", "2")
    const invoice = sell(set, mug, "4")
    deliver(set, mug, "6", "5")
    // (6 × 2 + 6 × 5) / 12 = 3.5
    const note = saveDraft(set.db, newCreditNote(set.db, { document_id: invoice, today }))
    issueDocument(set.db, note, "local", { restock: true })
    // (12 × 3.5 + 4 × 2) / 16 = 3.125
    expect(stock(set, mug)).toEqual({ on_hand: "16", average_cost: "3.125", value: 5000 })
    // Going back out leaves it alone.
    voidDocument(set.db, note)
    expect(stock(set, mug)).toMatchObject({ on_hand: "12", average_cost: "3.125" })
    voidDocument(set.db, invoice)
    // (12 × 3.125 + 4 × 2) / 16 = 2.84375
    expect(stock(set, mug)).toMatchObject({ on_hand: "16", average_cost: "2.84375" })
  })

  test("is rounded half up to 6 decimals, and the value once, in the business's currency", async () => {
    const set = await setup()
    updateOrganization(set.db, { default_currency: "JPY" })
    const mug = set.product("Mug", { cost: "1.0000005" })
    count(set, mug, "3")
    expect(stock(set, mug)).toEqual({ on_hand: "3", average_cost: "1.000001", value: 3 })
  })
})

test("issuing takes tracked lines out, drafts and quotes nothing, and voiding puts it back", async () => {
  const set = await setup()
  const { db } = set
  const mug = set.product("Mug")
  const service = saveItem(db, { type: "service", name: "Advice", tracks_stock: true })
  const id = draft(set, line(mug, "2.50"), line(service, "1"), line(mug, "0"), line(mug, "1"))
  const quote = saveDraft(db, { ...newQuote(db, { party_id: set.client, today }), lines: [line(mug, "9")] })
  issueDocument(db, quote)
  expect(rows(db, "SELECT * FROM stock_movements")).toEqual([])
  issueDocument(db, id)
  expect(stock(set, mug).on_hand).toBe("-3.5")
  expect(rows(db, "SELECT quantity, sort_order FROM stock_movements ORDER BY sort_order")).toEqual([
    { quantity: "-2.5", sort_order: 0 },
    { quantity: "-1", sort_order: 1 },
  ])
  voidDocument(db, id)
  expect(stock(set, mug).on_hand).toBe("0")
})

test("the module being off changes what is said, not what moves", async () => {
  const set = await setup()
  const mug = set.product("Mug")
  setModule(set.db, "stock", false)
  const id = draft(set, line(mug, "2"))
  expect(checkIssue(set.db, id)).toEqual([])
  issueDocument(set.db, id)
  expect(stock(set, mug).on_hand).toBe("-2")
})

test("an invoice issued before its item was tracked puts nothing back", async () => {
  const set = await setup()
  const mug = saveItem(set.db, { type: "product", name: "Mug" })
  const id = sell(set, mug, "3")
  saveItem(set.db, { id: mug, tracks_stock: true })
  voidDocument(set.db, id)
  expect(stock(set, mug).on_hand).toBe("0")
})

test("selling more than is on hand warns, adding up the lines, and still issues", async () => {
  const set = await setup()
  const mug = set.product("Mug")
  count(set, mug, "3")
  const id = draft(set, line(mug, "2"), line(mug, "2"), line(mug, "1"))
  expect(checkIssue(set.db, id)).toEqual([
    { field: "lines[1].quantity", message: "is more than the 3 of Mug on hand", level: "warning" },
  ])
  issueDocument(set.db, id)
  expect(stock(set, mug).on_hand).toBe("-2")
})

test("a tracked quantity has at most 9 whole digits and 6 decimals, checked when issuing", async () => {
  const set = await setup()
  const mug = set.product("Mug")
  for (const quantity of ["1.0000001", "1000000000"]) {
    const id = draft(set, line(mug, quantity, "0"))
    refused(set, () => issueDocument(set.db, id), "lines[0].quantity")
  }
  issueDocument(set.db, draft(set, line(mug, "1.50000000", "0")))
  expect(stock(set, mug).on_hand).toBe("-1.5")
})

test("counting takes all or none, and refuses what has changed since it was shown", async () => {
  const set = await setup()
  const { db } = set
  const [mug, cap] = [set.product("Mug"), set.product("Cap")]
  const counts = [
    { item_id: mug, counted: "5", expected: "0" },
    { item_id: cap, counted: "7", expected: "0" },
  ]
  sell(set, cap, "1")
  refused(set, () => countStock(db, counts), "counts[1].expected")
  expect(() => countStock(db, counts)).toThrow("on hand is now -1")
  counts[1].expected = "-1"
  expect(countStock(db, counts)).toHaveLength(2)
  expect(stock(set, cap).on_hand).toBe("7")
  // What matches is still a count, of nothing.
  countStock(db, [{ item_id: mug, counted: "5", expected: "5.00", note: "shelf" }])
  expect(movementsQuery({ item_id: mug }).read(db)[0]).toMatchObject({ quantity: "0", note: "shelf" })

  const service = saveItem(db, { type: "service", name: "Advice" })
  refused(
    set,
    () =>
      countStock(db, [
        { item_id: service, counted: "1", expected: "0" },
        { item_id: mug, counted: "-1", expected: "5" },
        { item_id: mug, counted: "1", expected: "5", unit_cost: "x" },
      ]),
    "counts[0].item_id",
    "counts[1].counted",
    "counts[2].item_id",
    "counts[2].unit_cost"
  )
  refused(set, () => countStock(db, []), "counts")
})

test("adjusting needs an amount and a note", async () => {
  const set = await setup()
  const { db } = set
  const mug = set.product("Mug")
  refused(set, () => adjustStock(db, { item_id: mug, quantity: "0", note: " " }), "quantity", "note")
  refused(set, () => adjustStock(db, { item_id: "x", quantity: "a", note: "n", unit_cost: "-1" }), "item_id", "quantity", "unit_cost")
  adjustStock(db, { item_id: mug, quantity: "-0.25", note: "Broken" })
  expect(stock(set, mug).on_hand).toBe("-0.25")
})

test("counts, adjustments and deliveries can be undone once; sales and returns can't", async () => {
  const set = await setup()
  const { db } = set
  const mug = set.product("Mug")
  const counted = count(set, mug, "5")
  const adjusted = adjustStock(db, { item_id: mug, quantity: "1", note: "Found" })
  const invoice = sell(set, mug, "2")
  const [sale] = movementsQuery({ document_id: invoice }).read(db)
  expect(sale).toMatchObject({ reason: "sale", can_undo: false, reversed: false, on_hand: "4" })
  expect(sale.document).toEqual({ id: invoice, type: "invoice", number: "INV-0001" })
  refused(set, () => undoMovement(db, sale.id), "id")
  const undo = undoMovement(db, counted)
  refused(set, () => undoMovement(db, counted), "id")
  refused(set, () => undoMovement(db, undo), "id")
  undoMovement(db, adjusted)
  expect(stock(set, mug).on_hand).toBe("-2")
  expect(movementsQuery({ item_id: mug }).read(db).map((m) => [m.reason, m.on_hand, m.reversed, m.can_undo])).toEqual([
    ["void", "-2", false, false],
    ["void", "-1", false, false],
    ["sale", "4", false, false],
    ["adjustment", "6", true, false],
    ["count", "5", true, false],
  ])
})

describe("credit notes and stock", () => {
  test("goods go back only if asked, and a voided note takes them out", async () => {
    const set = await setup()
    const mug = set.product("Mug")
    count(set, mug, "10")
    const invoice = sell(set, mug, "4")
    const damaged = saveDraft(set.db, newCreditNote(set.db, { document_id: invoice, today }))
    issueDocument(set.db, damaged)
    expect(stock(set, mug).on_hand).toBe("6")
    voidDocument(set.db, damaged)

    const part = newCreditNote(set.db, { document_id: invoice, today })
    part.lines[0].quantity = "3"
    const note = saveDraft(set.db, part)
    issueDocument(set.db, note, "local", { restock: true })
    expect(stock(set, mug).on_hand).toBe("9")
    refused(set, () => voidDocument(set.db, invoice), "credit_notes")
    voidDocument(set.db, note)
    expect(stock(set, mug).on_hand).toBe("6")
    voidDocument(set.db, invoice)
    expect(stock(set, mug).on_hand).toBe("10")
    expect(movementsQuery({ document_id: note }).read(set.db).map((m) => [m.reason, m.quantity])).toEqual([
      ["void", "-3"],
      ["return", "3"],
    ])
  })
})

test("an invoice for part of a quote moves no stock", async () => {
  const set = await setup()
  const mug = set.product("Mug")
  const quote = saveDraft(set.db, { ...newQuote(set.db, { party_id: set.client, today }), lines: [line(mug, "4")] })
  issueDocument(set.db, quote)
  const part = quoteInvoice(set.db, quote, { type: "percent", value: "50" }, today)
  issueDocument(set.db, saveDraft(set.db, part))
  expect(stock(set, mug).on_hand).toBe("0")
})

describe("purchase orders", () => {
  test("start from the item's cost in the business's currency, with no tax, notes or quantities", async () => {
    const set = await setup()
    const { db, supplier } = set
    const mug = set.product("Mug", { cost: "4.25", unit_label: "each" })
    const made = newPurchaseOrder(db, { party_id: supplier, item_ids: [mug], today })
    expect(made).toMatchObject({ type: "purchase_order", party_id: supplier, currency: "USD", issue_date: today })
    expect(made.notes).toBeUndefined()
    expect(made.lines).toMatchObject([{ item_id: mug, name: "Mug", unit_price: "4.25", quantity: null, tax_group_id: null }])
    saveParty(db, { id: supplier, currency: "EUR" })
    expect(newPurchaseOrder(db, { party_id: supplier, item_ids: [mug], today }).lines[0].unit_price).toBeNull()
    expect(newPurchaseOrder(db, { today }).lines).toHaveLength(1)
  })

  test("go to a supplier, and take no stock until received", async () => {
    const set = await setup()
    const mug = set.product("Mug")
    const id = saveDraft(set.db, { ...newPurchaseOrder(set.db, { party_id: set.client, today }), lines: [line(mug, "1")] })
    refused(set, () => issueDocument(set.db, id), "party_id")
    order(set, mug, "5", "2")
    expect(stockItemQuery(mug).read(set.db)).toMatchObject({ on_hand: "0", on_order: "5" })
    expect(rows(set.db, "SELECT * FROM stock_movements")).toEqual([])
    expect(rows(set.db, "SELECT * FROM expenses")).toEqual([])
  })

  test("take any part of any tracked line, more than ordered too, and say where they stand", async () => {
    const set = await setup()
    const { db, supplier } = set
    const [mug, cap] = [set.product("Mug"), set.product("Cap")]
    const made: DocumentDraft = {
      ...newPurchaseOrder(db, { party_id: supplier, today }),
      discount: { type: "percent", value: "10" },
      lines: [
        { ...line(mug, "3", "10"), discount: { type: "fixed", value: "3" } },
        line(cap, "2", "5"),
        { id: crypto.randomUUID(), name: "Freight", quantity: "1", unit_price: "7" },
      ],
    }
    const id = saveDraft(db, made)
    expect(orderLinesQuery(id).read(db).map((l) => l.unit_cost)).toEqual([null, null])
    issueDocument(db, id)
    const [first, second] = orderLinesQuery(id).read(db)
    // (30 − 3) less 10% is 24.30, over 3.
    expect(first).toMatchObject({ ordered: "3", received: "0", left: "3", unit_cost: "8.1", tracked: true })
    expect(second.unit_cost).toBe("4.5")

    const state = () => getDocument(db, id)!.state
    const receive = (line_id: string, quantity: string) =>
      receiveOrder(db, { order_id: id, lines: [{ line_id, quantity, unit_cost: "8" }], note: "Box 1" })
    expect(state()).toBe("ordered")
    receive(first.line_id, "1")
    expect(state()).toBe("partly_received")
    expect(stockItemQuery(mug).read(db)).toMatchObject({ on_hand: "1", on_order: "2" })
    receive(first.line_id, "4")
    expect(orderLinesQuery(id).read(db)[0]).toMatchObject({ received: "5", left: "0" })
    expect(stockItemQuery(mug).read(db)!.on_order).toBe("0")
    receive(second.line_id, "2")
    expect(state()).toBe("received")
    expect(movementsQuery({ document_id: id }).read(db).map((m) => [m.item_name, m.quantity, m.note, m.can_undo])).toEqual(
      expect.arrayContaining([["Cap", "2", "Box 1", true], ["Mug", "4", "Box 1", true]])
    )

    const freight = String(row(db, "SELECT id FROM document_lines WHERE name = 'Freight'")!.id)
    refused(
      set,
      () =>
        receiveOrder(db, {
          order_id: id,
          lines: [
            { line_id: freight, quantity: "1", unit_cost: null },
            { line_id: first.line_id, quantity: "0", unit_cost: "x" },
            { line_id: first.line_id, quantity: "1", unit_cost: null },
          ],
        }),
      "lines[0].line_id",
      "lines[1].quantity",
      "lines[1].unit_cost",
      "lines[2].line_id"
    )
    refused(set, () => receiveOrder(db, { order_id: id, lines: [] }), "lines")
  })

  test("are copied without the date to deliver by", async () => {
    const { db, supplier } = await setup()
    const draft = { ...newPurchaseOrder(db, { party_id: supplier, today }), due_date: "2026-12-30" }
    const copy = copyDocument(db, saveDraft(db, draft), today)
    expect(getDocument(db, copy)!.due_date).toBeNull()
  })

  test("in another currency start without a cost", async () => {
    const set = await setup()
    saveParty(set.db, { id: set.supplier, currency: "EUR" })
    const found = order(set, set.product("Mug"), "2", "5")
    expect(orderLinesQuery(found.id).read(set.db)[0].unit_cost).toBeNull()
  })

  test("can be closed short, and voided only once nothing is left received", async () => {
    const set = await setup()
    const { db } = set
    const mug = set.product("Mug")
    const found = order(set, mug, "5", "2")
    const [movement] = receiveOrder(db, { order_id: found.id, lines: [{ line_id: found.line, quantity: "1", unit_cost: null }] })
    refused(set, () => voidDocument(db, found.id), "received")
    undoMovement(db, movement)
    voidDocument(db, found.id)
    refused(set, () => receiveOrder(db, { order_id: found.id, lines: [] }), "order_id", "lines")

    const short = order(set, mug, "5", "2")
    closePurchaseOrder(db, short.id)
    expect(getDocument(db, short.id)!.state).toBe("closed")
    expect(stockItemQuery(mug).read(db)!.on_order).toBe("0")
    expect(() => voidDocument(db, short.id)).toThrow(StatusError)
  })
})

test("the list has tracked items, low at or below the reorder level", async () => {
  const set = await setup()
  const { db } = set
  const mug = set.product("mug", { reorder_level: "2", sku: "M-1", barcode: "400" })
  const cap = set.product("Cap", { reorder_level: "0" })
  const old = set.product("Old")
  set.product("Plain")
  saveItem(db, { type: "service", name: "Advice", tracks_stock: true })
  db.run("UPDATE items SET archived_at = 'x', revision = revision + 1 WHERE id = ?", [old])
  count(set, mug, "2")
  count(set, cap, "1")
  expect(stockQuery().read(db).map((i) => [i.name, i.on_hand, i.is_low])).toEqual([
    ["Cap", "1", false],
    ["mug", "2", true],
    ["Plain", "0", false],
  ])
  expect(stockQuery({ includeArchived: true }).read(db)).toHaveLength(4)
  expect(stockItemQuery(old).read(db)!.name).toBe("Old")
  expect(stockItemQuery("nothing").read(db)).toBeNull()

  expect(findByCode(db, " 400 ")!.id).toBe(mug)
  expect(findByCode(db, "m-1")!.id).toBe(mug)
  expect(findByCode(db, "40")).toBeNull()
  expect(findByCode(db, "")).toBeNull()
  // A barcode wins over another item's SKU.
  const other = set.product("Zed", { barcode: "M-1" })
  expect(findByCode(db, "M-1")!.id).toBe(other)
  expect(draftOf(getDocument(db, sell(set, mug, "1"))!).lines).toHaveLength(1)
})
