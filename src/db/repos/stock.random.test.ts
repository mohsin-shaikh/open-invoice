import { afterEach, expect, test, vi } from "vitest"
import { insert, row, rows, transaction } from "../query.ts"
import { ValidationError } from "./common.ts"
import {
  closePurchaseOrder,
  issueDocument,
  newCreditNote,
  newInvoice,
  saveDraft,
  StatusError,
  voidDocument,
} from "./documents.ts"
import { saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { listDocumentPayments, reversePayment } from "./payments.ts"
import { newPurchaseOrder, receiveOrder } from "./purchases.ts"
import { issueReceipt, issueReturn, newReceipt, voidReceipt } from "./sales.ts"
import { setModule } from "./settings.ts"
import { adjustStock, countStock, stockQuery, undoMovement } from "./stock.ts"
import { books } from "./testing.ts"

const today = "2026-12-22"

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

afterEach(() => vi.restoreAllMocks())

// The test's own quantities are whole hundredths.
const decimal = (hundredths: number) => String(hundredths / 100)

type Line = { item: string; quantity: number }
type Document = {
  id: string
  type: "invoice" | "sales_receipt" | "credit_note" | "purchase_order"
  status: "issued" | "closed" | "void"
  lines: (Line & { id: string })[]
  /** What issuing it moved, by the rules. */
  moved: Line[]
  source?: string
}
/** A movement that can be undone, as the test knows of it. */
type Manual = Line & { undone: boolean; line: string | null; order?: string }

test.each([1, 2, 3, 4, 5])("stock agrees with what was done to it (seed %i)", async (seed) => {
  // Rows come back in ID order, so random IDs would make each run of a seed different.
  let made = 0
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`
  )
  const next = random(seed)
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(values: T[]) => {
    if (!values.length) throw new Error("nothing to act on")
    return values[int(values.length)]
  }
  const { db, client } = await books()
  setModule(db, "stock", true)
  const supplier = saveParty(db, { name: "Initech", is_supplier: true })
  const items = ["Mug", "Cap", "Pen"].map((name) =>
    saveItem(db, { type: "product", name, tracks_stock: true, cost: pick([null, "2"]) })
  )

  const tracked = new Set(items)
  const onHand = new Map(items.map((item) => [item, 0]))
  const documents: Document[] = []
  const manual = new Map<string, Manual>()

  const move = (lines: Line[], sign = 1) => {
    for (const { item, quantity } of lines) onHand.set(item, onHand.get(item)! + sign * quantity)
  }
  // A document's lines that move stock as it's issued: tracked ones, with something on them.
  const moving = (lines: Line[], sign: number) =>
    lines
      .filter((line) => tracked.has(line.item) && line.quantity !== 0)
      .map(({ item, quantity }) => ({ item, quantity: sign * quantity }))
  const newLines = () =>
    Array.from({ length: 1 + int(3) }, () => ({
      id: crypto.randomUUID(),
      item: pick(items),
      quantity: pick([0, 25, 50, 100, 100, 250, 1]),
    }))
  const stored = (lines: Document["lines"]) =>
    lines.map((line) => ({ id: line.id, item_id: line.item, quantity: decimal(line.quantity), unit_price: "1" }))
  const issued = (type: Document["type"]) =>
    documents.filter((document) => document.type === type && document.status === "issued")
  const issuedNotes = (source: string) => issued("credit_note").filter((note) => note.source === source)
  const open = () => [...manual].filter(([, movement]) => !movement.undone)
  const received = (order: string) => open().some(([, movement]) => movement.order === order)

  const add = (values: Record<string, string | null>) =>
    insert(db, "stock_movements", {
      organization_id: String(row(db, "SELECT id FROM organizations")!.id),
      ...values,
    })
  const movementRows = () => rows(db, "SELECT * FROM stock_movements ORDER BY id")
  const blocked = (run: () => unknown) => {
    const before = movementRows()
    expect(run).toThrow()
    expect(movementRows()).toEqual(before)
  }
  const anyMovement = (where = "1") =>
    pick(rows<Record<string, string | null>>(db, `SELECT * FROM stock_movements WHERE ${where} ORDER BY id`))
  const copied = ({ item_id, quantity, reason, document_line_id, unit_cost, note }: Record<string, string | null>) =>
    ({ item_id, quantity, reason, document_line_id, unit_cost, note })

  const operations: Record<string, () => void> = {
    invoice: () => {
      const lines = newLines()
      const id = saveDraft(db, { ...newInvoice(db, { party_id: client, today }), lines: stored(lines) })
      issueDocument(db, id)
      const moved = moving(lines, -1)
      documents.push({ id, type: "invoice", status: "issued", lines, moved })
      move(moved)
    },
    receipt: () => {
      const lines = newLines()
      const id = saveDraft(db, { ...newReceipt(db, { today }), lines: stored(lines) })
      issueReceipt(db, id, { method: "Cash" })
      const moved = moving(lines, -1)
      documents.push({ id, type: "sales_receipt", status: "issued", lines, moved })
      move(moved)
    },
    credit: () => {
      const source = pick([...issued("invoice"), ...issued("sales_receipt")])
      const note = newCreditNote(db, { document_id: source.id, today })
      const keep = int(source.lines.length)
      const lines = [{ ...source.lines[keep], id: note.lines[keep].id! }]
      note.lines = [note.lines[keep]]
      const id = saveDraft(db, note)
      const restock = next() < 0.6
      try {
        if (source.type === "invoice") issueDocument(db, id, "local", { restock })
        else issueReturn(db, id, { restock, refund: { method: "Cash", paid_on: today } })
      } catch (error) {
        // Already credited in full.
        if (!(error instanceof ValidationError)) throw error
        expect(error.problems.map((problem) => problem.field)).toEqual(["lines"])
        return
      }
      const moved = restock ? moving(lines, 1) : []
      documents.push({ id, type: "credit_note", status: "issued", lines, moved, source: source.id })
      move(moved)
    },
    voidDocument: () => {
      const document = pick([...issued("invoice"), ...issued("sales_receipt"), ...issued("credit_note")])
      const run = () => {
        if (document.type === "sales_receipt") voidReceipt(db, document.id)
        else voidDocument(db, document.id)
      }
      if (document.type !== "credit_note" && issuedNotes(document.id).length) {
        blocked(run)
        return
      }
      if (document.type === "credit_note") {
        for (const paid of listDocumentPayments(db, document.id)) {
          if (paid.kind === "refund" && !paid.reversed) reversePayment(db, paid.id)
        }
      }
      run()
      document.status = "void"
      move(document.moved, -1)
    },
    order: () => {
      const lines = newLines()
      const id = saveDraft(db, { ...newPurchaseOrder(db, { party_id: supplier, today }), lines: stored(lines) })
      issueDocument(db, id)
      documents.push({ id, type: "purchase_order", status: "issued", lines, moved: [] })
    },
    receive: () => {
      const order = pick(issued("purchase_order"))
      const line = pick(order.lines.filter((other) => tracked.has(other.item)))
      const quantity = pick([1, 50, 100, 300])
      const unit_cost = pick([null, "1.25", "3", "0"])
      const [id] = receiveOrder(db, {
        order_id: order.id,
        lines: [{ line_id: line.id, quantity: decimal(quantity), unit_cost }],
      })
      manual.set(id, { item: line.item, quantity, undone: false, line: line.id, order: order.id })
      move([{ item: line.item, quantity }])
    },
    close: () => {
      const order = pick(issued("purchase_order"))
      closePurchaseOrder(db, order.id)
      order.status = "closed"
    },
    voidOrder: () => {
      const order = pick(issued("purchase_order"))
      if (received(order.id)) {
        blocked(() => voidDocument(db, order.id))
        return
      }
      voidDocument(db, order.id)
      order.status = "void"
    },
    count: () => {
      const item = pick([...tracked])
      const counted = int(500)
      const expected = decimal(onHand.get(item)!)
      blocked(() =>
        countStock(db, [{ item_id: item, counted: "1", expected: decimal(onHand.get(item)! + 1) }])
      )
      const [id] = countStock(db, [{ item_id: item, counted: decimal(counted), expected }])
      manual.set(id, { item, quantity: counted - onHand.get(item)!, undone: false, line: null })
      onHand.set(item, counted)
    },
    adjust: () => {
      const item = pick([...tracked])
      const quantity = pick([-200, -1, 25, 400])
      const id = adjustStock(db, { item_id: item, quantity: decimal(quantity), note: "Found" })
      manual.set(id, { item, quantity, undone: false, line: null })
      move([{ item, quantity }])
    },
    undo: () => {
      const [id, movement] = pick(open())
      undoMovement(db, id)
      movement.undone = true
      move([movement], -1)
      blocked(() => undoMovement(db, id))
    },
    toggle: () => {
      const item = pick(items)
      const on = !tracked.has(item)
      saveItem(db, { id: item, tracks_stock: on })
      if (on) tracked.add(item)
      else tracked.delete(item)
    },
    rawAdjustment: () => {
      const item = pick(items)
      const quantity = pick([-75, 125])
      const id = add({ item_id: item, quantity: decimal(quantity), reason: "adjustment", note: "by hand" })
      manual.set(id, { item, quantity, undone: false, line: null })
      move([{ item, quantity }])
    },
    rawUndo: () => {
      const [id, movement] = pick(open())
      const found = anyMovement(`id = '${id}'`)
      const reversal = add({
        ...copied(found),
        quantity: decimal(-movement.quantity),
        reason: "void",
        note: null,
        reverses_movement_id: id,
      })
      movement.undone = true
      move([movement], -1)
      blocked(() => add({ ...copied(found), reason: "void", reverses_movement_id: reversal }))
    },
    rawRefused: () => {
      const found = anyMovement()
      blocked(() => db.run("UPDATE stock_movements SET quantity = '9', revision = revision + 1"))
      blocked(() => db.run("DELETE FROM stock_movements"))
      blocked(() => add({ item_id: found.item_id, quantity: "1", reason: "adjustment" }))
      blocked(() => add({ ...copied(found), reason: "void", reverses_movement_id: found.id }))
      if (found.reason === "sale" || found.reason === "return") blocked(() => add(copied(found)))
      // A line that moved nothing, offered a quantity that isn't its own.
      const line = pick(
        rows<{ id: string; item_id: string; quantity: string }>(
          db,
          "SELECT id, item_id, quantity FROM document_lines ORDER BY id"
        )
      )
      const wrong = { item_id: line.item_id, document_line_id: line.id, reason: "sale" }
      blocked(() => add({ ...wrong, quantity: `-${line.quantity}1` }))
    },
  }

  const check = () => {
    const sums = new Map(
      rows<{ item_id: string; quantity: string }>(db, "SELECT item_id, quantity FROM stock_on_hand").map(
        (found) => [found.item_id, found.quantity]
      )
    )
    for (const item of items) expect(sums.get(item) ?? "0").toBe(decimal(onHand.get(item)!))
    const listed = stockQuery().read(db)
    expect(listed.map((found) => found.id).sort()).toEqual([...tracked].sort())
    for (const found of listed) {
      expect(found.on_hand).toBe(decimal(onHand.get(found.id)!))
      expect(found.value ?? 0).toBeGreaterThanOrEqual(0)
      expect(found.average_cost ?? "0").toMatch(/^\d+(\.\d{1,6})?$/)
    }
    // Every issued receipt is paid for all of it, and a void one not at all.
    expect(
      rows(
        db,
        `SELECT d.id FROM documents d WHERE d.type = 'sales_receipt' AND d.status <> 'draft'
         AND (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.document_id = d.id)
           <> CASE d.status WHEN 'issued' THEN d.total ELSE 0 END`
      )
    ).toEqual([])
  }

  const done = new Set<string>()
  const names = Object.keys(operations)
  for (let i = 0; i < 400; i++) {
    const name = pick(names)
    try {
      transaction(db, operations[name])
      done.add(name)
    } catch (error) {
      const expected = error instanceof StatusError || /nothing to act on/.test(String(error))
      if (!expected) throw error
    }
    check()
  }
  expect([...done].sort()).toEqual([...names].sort())
  // Each movement names its cause.
  expect(
    rows(
      db,
      `SELECT m.id FROM stock_movements m
       LEFT JOIN document_lines l ON l.id = m.document_line_id
       LEFT JOIN documents d ON d.id = l.document_id
       WHERE (m.reason IN ('sale', 'return', 'receipt') AND (d.id IS NULL OR d.status = 'draft'))
          OR (m.reason = 'void') <> (m.reverses_movement_id IS NOT NULL)`
    )
  ).toEqual([])
})
