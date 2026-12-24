import { expect, test } from "vitest"
import { issueDocument, saveDraft } from "../db/repos/documents"
import { saveItem } from "../db/repos/items"
import { saveParty } from "../db/repos/parties"
import { issueReceipt } from "../db/repos/sales"
import { archiveSchedule, newSchedule, saveSchedule } from "../db/repos/schedules"
import { setModule } from "../db/repos/settings"
import { books } from "../db/repos/testing"
import { findRecords } from "./findRecords"

test("finds quotes and schedules only while their modules are on", async () => {
  const { db, client } = await books()
  const line = { id: "l", name: "Work", quantity: "1", unit_price: "10" }
  saveDraft(db, {
    id: "q",
    type: "quote",
    party_id: client,
    issue_date: "2026-01-01",
    lines: [line],
  })
  issueDocument(db, "q")
  saveDraft(db, { id: "d", type: "quote", party_id: client, lines: [] })
  const input = newSchedule(db, { party_id: client, today: "2026-01-01" })
  const id = saveSchedule(
    db,
    { ...input, name: "Globex retainer", lines: [{ ...input.lines[0], ...line, id: "s" }] },
    "2026-01-01",
  )
  const paths = (text: string) => findRecords(text).read(db).map((found) => found.path)

  expect(paths("globex")).toEqual([`clients/${client}`])
  setModule(db, "quotes", true)
  setModule(db, "recurring", true)
  expect(paths("globex")).toEqual([`clients/${client}`, "quotes/q", `recurring/${id}`])
  expect(paths("QUO-0001")).toEqual(["quotes/q"])
  expect(findRecords("retain").read(db)).toEqual([
    { id: `schedule:${id}`, label: "Globex retainer", hint: "Recurring invoice", path: `recurring/${id}` },
  ])
  archiveSchedule(db, id, true, "2026-01-02")
  expect(paths("retain")).toEqual([])
})

test("finds Stock's documents and items while it's on, and suppliers", async () => {
  const { db } = await books()
  const supplier = saveParty(db, { name: "Widget Supply", is_supplier: true })
  const item = saveItem(db, { type: "product", name: "Widget", sku: "W-9", tracks_stock: true })
  const line = { name: "Widget", quantity: "1", unit_price: "1234.50" }
  saveDraft(db, { id: "r", type: "sales_receipt", issue_date: "2026-01-01", lines: [{ ...line, id: "a" }] })
  issueReceipt(db, "r", { method: "cash" })
  saveDraft(db, {
    id: "po",
    type: "purchase_order",
    party_id: supplier,
    issue_date: "2026-01-02",
    lines: [{ ...line, id: "b", item_id: item }],
  })
  issueDocument(db, "po")
  const found = (text: string) => findRecords(text).read(db)
  const paths = (text: string) => found(text).map((record) => record.path)

  expect(paths("widget")).toEqual([`suppliers/${supplier}`])
  expect(paths("1234.5")).toEqual([])
  setModule(db, "stock", true)
  expect(paths("widget")).toEqual([`suppliers/${supplier}`, "purchase-orders/po", `stock/${item}`])
  expect(paths("w-9")).toEqual([`stock/${item}`])
  expect(found("SR-").map(({ path, hint }) => [path, hint])).toEqual([["sales-receipts/r", "No customer"]])
  expect(found("1234.5").map((record) => record.hint)).toEqual([
    "Widget Supply · 1234.50 USD",
    "No customer · 1234.50 USD",
  ])
})
