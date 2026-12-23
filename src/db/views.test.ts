import type { Database } from "sql.js"
import { afterEach, beforeEach, describe, expect, test } from "vitest"
import { row, update } from "./query.ts"
import { add, balance, draft, issued, newDatabase, pay, state } from "./testing.ts"

let db: Database
beforeEach(async () => {
  db = await newDatabase()
})

const day = (offset: number) =>
  String(row(db, "SELECT date('now', 'localtime', ?) AS d", [`${offset} days`])!.d)
const voided = (id: string) => update(db, "documents", id, { status: "void", voided_at: "x" })

// The app has no Node types; this is all the test needs of them.
declare const process: { env: Record<string, string | undefined> }

describe("today", () => {
  const zone = process.env.TZ
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })

  test.each([
    ["Pacific/Kiritimati", "2026-01-02"],
    ["Etc/GMT+12", "2025-12-31"],
    ["UTC", "2026-01-01"],
  ])("date('now','localtime') is the local date in %s", (name, expected) => {
    process.env.TZ = name
    expect(row(db, "SELECT date('2026-01-01 11:00:00', 'localtime') AS d")!.d).toBe(expected)
    const local = new Date()
    const pad = (n: number) => String(n).padStart(2, "0")
    expect(day(0)).toBe(`${local.getFullYear()}-${pad(local.getMonth() + 1)}-${pad(local.getDate())}`)
  })
})

test("invoice: draft, sent, partly_paid, paid, overdue, void", () => {
  const invoice = draft(db, "invoice", { due_date: day(-1) })
  expect(state(db, invoice)).toBe("draft")

  const sent = issued(db, "invoice", { due_date: day(0) })
  expect(state(db, sent)).toBe("sent")
  pay(db, sent, 400)
  expect(state(db, sent)).toBe("partly_paid")
  pay(db, sent, 600)
  expect(state(db, sent)).toBe("paid")

  const late = issued(db, "invoice", { due_date: day(-1) })
  expect(state(db, late)).toBe("overdue")
  voided(late)
  expect(state(db, late)).toBe("void")
  expect(balance(db, late)!.balance).toBe(0)
})

test("a reversal restores the balance", () => {
  const invoice = issued(db)
  pay(db, invoice, 1000)
  pay(db, invoice, -1000, "reversal")
  expect(balance(db, invoice)).toEqual({ total: 1000, paid: 0, credited: 0, balance: 1000 })
  expect(state(db, invoice)).toBe("sent")
})

test("credit note: draft, open, applied, void", () => {
  const invoice = issued(db)
  const note = draft(db, "credit_note", { total: 300 })
  expect(state(db, note)).toBe("draft")
  const open = issued(db, "credit_note", { total: 300 })
  expect(state(db, open)).toBe("open")
  add(db, "payment_allocations", { credit_note_id: open, document_id: invoice, amount: 300 })
  expect(state(db, open)).toBe("applied")
  expect(balance(db, invoice)).toEqual({ total: 1000, paid: 0, credited: 300, balance: 700 })
  expect(state(db, invoice)).toBe("partly_paid")
  voided(open)
  expect(state(db, open)).toBe("void")
  expect(balance(db, invoice)!.balance).toBe(1000)

  const refunded = issued(db, "credit_note", { total: 300 })
  pay(db, refunded, -300, "refund")
  expect(balance(db, refunded)).toEqual({ total: 300, paid: 300, credited: 0, balance: 0 })
  expect(state(db, refunded)).toBe("applied")
})

test("quote: draft, sent, accepted, declined, void, expired, invoiced", () => {
  expect(state(db, draft(db, "quote"))).toBe("draft")
  const sent = issued(db, "quote", { expires_on: day(0) })
  expect(state(db, sent)).toBe("sent")
  expect(state(db, issued(db, "quote", { expires_on: day(-1) }))).toBe("expired")

  const accepted = issued(db, "quote", { expires_on: day(-1) })
  update(db, "documents", accepted, { status: "accepted" })
  expect(state(db, accepted)).toBe("accepted")
  update(db, "documents", sent, { status: "declined" })
  expect(state(db, sent)).toBe("declined")
  const cancelled = issued(db, "quote")
  voided(cancelled)
  expect(state(db, cancelled)).toBe("void")

  const deposit = issued(db, "invoice", { source_document_id: accepted, total: 400 })
  draft(db, "invoice", { source_document_id: accepted, total: 600 })
  expect(state(db, accepted)).toBe("accepted")
  const rest = issued(db, "invoice", { source_document_id: accepted, total: 600 })
  expect(state(db, accepted)).toBe("invoiced")
  voided(rest)
  expect(state(db, accepted)).toBe("accepted")
  expect(state(db, deposit)).toBe("sent")

  // Only the amount before tax counts, and a quote for nothing is never invoiced.
  const taxed = issued(db, "quote", { total: 1100, tax_total: 100 })
  issued(db, "invoice", { source_document_id: taxed, total: 1050, tax_total: 51 })
  expect(state(db, taxed)).toBe("sent")
  issued(db, "invoice", { source_document_id: taxed, total: 1, tax_total: 0 })
  expect(state(db, taxed)).toBe("invoiced")
  const free = issued(db, "quote", { total: 0 })
  issued(db, "invoice", { source_document_id: free, total: 0 })
  expect(state(db, free)).toBe("sent")
})

test("sales receipt: draft, paid, refunded, void", () => {
  expect(state(db, draft(db, "sales_receipt"))).toBe("draft")
  const receipt = issued(db, "sales_receipt")
  pay(db, receipt, 1000)
  expect(state(db, receipt)).toBe("paid")
  const note = (total: number) => issued(db, "credit_note", { total, source_document_id: receipt })
  draft(db, "credit_note", { total: 400, source_document_id: receipt })
  expect(state(db, receipt)).toBe("paid")
  note(400)
  expect(state(db, receipt)).toBe("partly_refunded")
  const rest = note(600)
  expect(state(db, receipt)).toBe("refunded")
  expect(balance(db, receipt)).toEqual({ total: 1000, paid: 1000, credited: 0, balance: 0 })
  voided(rest)
  expect(state(db, receipt)).toBe("partly_refunded")
  voided(receipt)
  expect(state(db, receipt)).toBe("void")
})

test("purchase order: draft, ordered, partly_received, received, closed, void", () => {
  const item = add(db, "items", { type: "product", name: "Mug", tracks_stock: true })
  const order = () => {
    const id = draft(db, "purchase_order")
    const line = add(db, "document_lines", { document_id: id, item_id: item, quantity: "0.3" })
    add(db, "document_lines", { document_id: id, name: "Freight", quantity: "1" })
    update(db, "documents", id, { status: "issued", number: id })
    return { id, line }
  }
  const receive = (line: string, quantity: string) =>
    add(db, "stock_movements", { item_id: item, document_line_id: line, quantity, reason: "receipt" })

  expect(state(db, draft(db, "purchase_order"))).toBe("draft")
  const { id, line } = order()
  expect(state(db, id)).toBe("ordered")
  receive(line, "0.1")
  expect(state(db, id)).toBe("partly_received")
  receive(line, "0.2")
  expect(state(db, id)).toBe("received")
  update(db, "documents", id, { status: "closed" })
  expect(state(db, id)).toBe("received")

  const short = order()
  update(db, "documents", short.id, { status: "closed" })
  expect(state(db, short.id)).toBe("closed")
  const cancelled = order()
  voided(cancelled.id)
  expect(state(db, cancelled.id)).toBe("void")
})

test("stock on hand is an exact decimal sum", () => {
  const item = add(db, "items", { type: "product", name: "Wire", tracks_stock: true })
  const onHand = () => row(db, "SELECT quantity FROM stock_on_hand WHERE item_id = ?", [item])!.quantity
  const move = (quantity: string) => add(db, "stock_movements", { item_id: item, quantity, reason: "count" })
  expect(onHand()).toBe("0")
  for (let i = 0; i < 10; i++) move("0.1")
  expect(onHand()).toBe("1")
  move("-1.5")
  expect(onHand()).toBe("-0.5")
  move("100000000.000001")
  expect(onHand()).toBe("99999999.500001")
})
