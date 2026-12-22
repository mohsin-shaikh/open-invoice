import type { Database } from "sql.js"
import { afterEach, expect, test, vi } from "vitest"
import { createDatabase, exportDatabase } from "./open.ts"
import { recordTables, row, rows, transaction, update } from "./query.ts"
import { readChanges, replayChanges } from "./replay.ts"
import { add, draft, issue, loadSql, newDatabase, pay } from "./testing.ts"

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

afterEach(() => vi.restoreAllMocks())

function busyHistory(db: Database, seed: number) {
  const next = random(seed)
  // Rows come back in ID order, so random IDs would make each run of a seed different.
  let made = 0
  vi.spyOn(crypto, "randomUUID").mockImplementation(
    () => `00000000-0000-4000-8000-${String(++made).padStart(12, "0")}`
  )
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(values: T[]) => values[int(values.length)]
  const ids = (sql: string) => rows<{ id: string }>(db, sql).map(({ id }) => id)
  const any = (sql: string) => {
    const id = pick(ids(sql))
    if (!id) throw new Error("nothing to act on")
    return id
  }
  const drafts = "SELECT id FROM documents WHERE status = 'draft'"
  const lines = `SELECT l.id FROM document_lines l JOIN documents d ON d.id = l.document_id
                 WHERE d.status = 'draft'`
  const free = (lineId: string) => {
    for (const table of ["time_entries", "expenses"]) {
      db.run(`UPDATE ${table} SET document_line_id = NULL, revision = revision + 1 WHERE document_line_id = ?`, [lineId])
    }
  }
  const linesOf = (documentId: string) =>
    rows<{ id: string }>(db, "SELECT id FROM document_lines WHERE document_id = ?", [documentId])
  const running = "SELECT id FROM time_entries WHERE started_at IS NOT NULL AND ended_at IS NULL"
  const invoiceLines = `SELECT l.id FROM document_lines l JOIN documents d ON d.id = l.document_id
                        WHERE d.status = 'draft' AND d.type = 'invoice'`
  const unbilled = (table: string) => `SELECT id FROM ${table} WHERE document_line_id IS NULL`
  const clear = (lineId: string) => {
    free(lineId)
    db.run("DELETE FROM line_taxes WHERE document_line_id = ?", [lineId])
    db.run("DELETE FROM document_lines WHERE id = ?", [lineId])
  }
  // An issued line of a new item, for a movement to name.
  const stocked = (type: string) => {
    const item = add(db, "items", { type: "product", name: "Mug", tracks_stock: 1 })
    const quantity = `${1 + int(20)}.${1 + int(9)}`
    const id = draft(db, type)
    const line = add(db, "document_lines", { document_id: id, item_id: item, quantity })
    issue(db, id)
    return { item_id: item, document_line_id: line, quantity }
  }
  const text = () => pick(["plain", '{"json":true}', "[1,2]", "null", "quo'te \"d\"", "ünï ✓\n", ""])

  const operations: Record<string, () => void> = {
    party: () => add(db, "parties", { name: text(), is_client: 1, terms_days: pick([null, 30]) }),
    editParty: () => update(db, "parties", any("SELECT id FROM parties"), { notes: text() }, "sam"),
    logo: () => {
      const image = add(db, "images", { data: `data:image/png;base64,${int(1e9)}` })
      update(db, "organizations", "org", { logo_image_id: image })
    },
    item: () => add(db, "items", { type: "product", name: text(), tracks_stock: int(2) }),
    setting: () => {
      const value = JSON.stringify([text(), int(9)])
      const found = row(db, "SELECT id FROM settings WHERE key = 'modules'")
      if (found) update(db, "settings", String(found.id), { value })
      else add(db, "settings", { key: "modules", value })
    },
    removeSetting: () => db.run("DELETE FROM settings"),
    document: () =>
      draft(db, pick(["invoice", "quote", "credit_note", "sales_receipt", "purchase_order"]), {
        party_id: pick([null, ...ids("SELECT id FROM parties")]),
        total: int(1e9),
        notes: text(),
      }),
    line: () => {
      const line = add(db, "document_lines", {
        document_id: any(drafts),
        item_id: pick([null, ...ids("SELECT id FROM items")]),
        quantity: `${int(50)}.${int(100)}`,
        name: text(),
      })
      add(db, "line_taxes", { document_line_id: line, name: "s", rate: "8.875", amount: int(100) })
    },
    editLine: () => update(db, "document_lines", any(lines), { sort_order: int(20) }),
    moveLine: () => update(db, "document_lines", any(lines), { document_id: any(drafts) }),
    removeLine: () => clear(any(lines)),
    removeDraft: () => {
      const id = any(drafts)
      for (const line of linesOf(id)) clear(line.id)
      db.run("DELETE FROM documents WHERE id = ?", [id])
    },
    issue: () => issue(db, any(drafts), { party_snapshot: JSON.stringify({ name: text() }) }),
    finish: () => {
      const id = any("SELECT id FROM documents WHERE status = 'issued'")
      const { type } = row(db, "SELECT type FROM documents WHERE id = ?", [id])!
      const status =
        type === "quote" ? pick(["accepted", "declined", "void"]) : type === "purchase_order" ? "closed" : "void"
      update(db, "documents", id, { status })
      if (status === "void") for (const line of linesOf(id)) free(line.id)
    },
    payment: () => pay(db, any("SELECT id FROM documents WHERE status <> 'draft'"), 1 + int(500)),
    // Rarely reached by chance, and what `voidAccepted` needs.
    accept: () => {
      const id = draft(db, "quote")
      issue(db, id)
      update(db, "documents", id, { status: "accepted" })
    },
    voidAccepted: () => {
      const id = any("SELECT id FROM documents WHERE status = 'accepted'")
      update(db, "documents", id, { status: "void" })
      for (const line of linesOf(id)) free(line.id)
    },
    project: () =>
      add(db, "projects", { party_id: any("SELECT id FROM parties"), name: text(), hourly_rate: "100" }),
    time: () =>
      add(db, "time_entries", { project_id: any("SELECT id FROM projects"), entry_date: "2026-01-02", minutes: 1 + int(90) }),
    expense: () => add(db, "expenses", { expense_date: "2026-01-02", amount: 1 + int(500), description: text() }),
    bill: () => {
      const table = pick(["time_entries", "expenses"])
      const stopped = table === "time_entries" ? ` AND id NOT IN (${running})` : ""
      const id = any(unbilled(table) + stopped)
      if (!ids(invoiceLines).length) {
        const invoice = pick(ids("SELECT id FROM documents WHERE status = 'draft' AND type = 'invoice'"))
        add(db, "document_lines", { document_id: invoice ?? draft(db), name: text() })
      }
      update(db, table, id, { document_line_id: any(invoiceLines) })
    },
    unbill: () => {
      const table = pick(["time_entries", "expenses"])
      const id = any(`SELECT w.id FROM ${table} w WHERE w.document_line_id IN (${invoiceLines})`)
      update(db, table, id, { document_line_id: null })
    },
    deleteWork: () => {
      const table = pick(["time_entries", "expenses"])
      db.run(`DELETE FROM ${table} WHERE id = ?`, [any(unbilled(table))])
    },
    timer: () => {
      const on = ids(running)[0]
      if (on) update(db, "time_entries", on, { ended_at: "2026-01-02T01:00:00Z", minutes: 60 })
      else
        add(db, "time_entries", {
          project_id: any("SELECT id FROM projects"),
          entry_date: "2026-01-02",
          started_at: "2026-01-02T00:00:00Z",
        })
    },
    reversal: () => {
      any("SELECT id FROM payments")
      pay(db, any("SELECT id FROM documents WHERE status <> 'draft'"), -1 - int(500), "reversal")
    },
    refund: () =>
      add(db, "payments", {
        kind: "refund",
        amount: 1 + int(500),
        currency: "USD",
        paid_on: "2026-01-02",
        refunds_payment_id: any("SELECT id FROM payments WHERE kind = 'payment'"),
      }),
    movement: () =>
      add(db, "stock_movements", {
        item_id: any("SELECT id FROM items"),
        quantity: `${pick(["", "-"])}${int(20)}.${1 + int(9)}`,
        reason: "adjustment",
        note: text() || "counted",
        unit_cost: pick([null, "4.5"]),
        sort_order: int(20),
      }),
    sold: () => {
      const { quantity, ...line } = stocked(pick(["invoice", "sales_receipt"]))
      add(db, "stock_movements", { ...line, quantity: `-${quantity}`, reason: "sale" })
    },
    returned: () => add(db, "stock_movements", { ...stocked("credit_note"), reason: "return" }),
    received: () =>
      add(db, "stock_movements", { ...stocked("purchase_order"), reason: "receipt", unit_cost: "2" }),
    takenBack: () => {
      const id = any(
        `SELECT id FROM stock_movements WHERE reason <> 'void' AND id NOT IN
         (SELECT reverses_movement_id FROM stock_movements WHERE reverses_movement_id IS NOT NULL)
         AND (reason NOT IN ('sale', 'return') OR document_line_id IN (SELECT l.id FROM document_lines l
           JOIN documents d ON d.id = l.document_id WHERE d.status = 'void'))`
      )
      const { item_id, document_line_id, unit_cost, quantity } = row<Record<string, string | null>>(
        db,
        "SELECT * FROM stock_movements WHERE id = ?",
        [id]
      )!
      const opposite = quantity!.startsWith("-") ? quantity!.slice(1) : `-${quantity}`
      const fields = { item_id, document_line_id, unit_cost, quantity: opposite }
      add(db, "stock_movements", { ...fields, reason: "void", reverses_movement_id: id })
    },
    event: () => add(db, "events", { document_id: any("SELECT id FROM documents"), type: text() }),
    schedule: () => {
      const id = add(db, "schedules", {
        party_id: any("SELECT id FROM parties"),
        frequency: "monthly",
        start_date: "2026-01-31",
        next_date: pick([null, "2026-02-28"]),
      })
      add(db, "schedule_lines", { schedule_id: id, name: text(), quantity: "1" })
    },
    pause: () => {
      const id = any("SELECT id FROM schedules")
      update(db, "schedules", id, { paused_at: pick([null, "2026-02-01"]), next_date: "2026-03-31" })
    },
    scheduled: () =>
      draft(db, "invoice", {
        schedule_id: any("SELECT id FROM schedules"),
        schedule_date: `2026-01-${10 + int(20)}`,
      }),
    // Rolled back, so neither the row nor its history may survive.
    abandoned: () => {
      add(db, "parties", { name: "never", is_client: 1 })
      throw new Error("abandoned")
    },
  }

  const done = new Map<string, number>()
  const names = Object.keys(operations)
  for (let i = 0; i < 1800; i++) {
    const name = pick(names)
    try {
      transaction(db, operations[name])
      done.set(name, (done.get(name) ?? 0) + 1)
    } catch (error) {
      const expected = /nothing to act on|abandoned|issued document|UNIQUE constraint failed: documents/
      if (!expected.test(String(error))) throw error
    }
  }
  expect([...done.keys()].sort()).toEqual(names.filter((name) => name !== "abandoned").sort())
}

const everything = (db: Database) =>
  Object.fromEntries(
    [...recordTables(db), "inbox"].map((table) => [table, rows(db, `SELECT * FROM ${table} ORDER BY 1`)])
  )

test.each([1, 2, 3])("replaying changes rebuilds the same data (seed %i)", async (seed) => {
  const db = await newDatabase()
  busyHistory(db, seed)
  exportDatabase(db)

  const copy = createDatabase(await loadSql())
  replayChanges(copy, readChanges(db).reverse())
  expect(everything(copy)).toEqual(everything(db))

  // The copy's own history was written at other times, and must still say the same.
  await new Promise((resolve) => setTimeout(resolve, 5))
  const again = createDatabase(await loadSql())
  replayChanges(again, readChanges(copy))
  expect(everything(again)).toEqual(everything(db))
}, 20_000)

test("values survive being set, emptied and changed", async () => {
  const db = await newDatabase()
  const id = draft(db, "invoice", { notes: '{"a":1}', terms: "", total: 0, po_number: "null" })
  update(db, "documents", id, { notes: null, terms: "[1,2]", total: Number.MAX_SAFE_INTEGER })
  update(db, "documents", id, { notes: "", terms: null, total: 0, po_number: "0" }, "sam")
  db.exec("UPDATE documents SET subtotal = 9223372036854775807, updated_at = '2000', revision = revision + 1")
  db.exec("UPDATE documents SET is_exempt = 1, revision = revision + 1")

  const copy = createDatabase(await loadSql())
  replayChanges(copy, readChanges(db))
  // As text, since the large integer doesn't fit a JavaScript number.
  const exact = (of: Database) =>
    rows(of, "SELECT *, CAST(subtotal AS TEXT) AS exact FROM documents")
  expect(exact(copy)).toEqual(exact(db))
  expect(exact(copy)[0].exact).toBe("9223372036854775807")
})

test("an update or delete applies only to the revision it was made from", async () => {
  const db = await newDatabase()
  const id = add(db, "parties", { name: "a", is_client: 1 })
  const start = readChanges(db)
  update(db, "parties", id, { name: "b" })
  update(db, "parties", id, { name: "c" })
  db.run("DELETE FROM parties WHERE id = ?", [id])
  const [second, third, removed] = readChanges(db, start.at(-1)!.seq)

  const copy = createDatabase(await loadSql())
  replayChanges(copy, start)
  const before = everything(copy)
  expect(() => replayChanges(copy, [third])).toThrow(/doesn't follow/)
  expect(() => replayChanges(copy, [removed])).toThrow(/doesn't follow/)
  expect(() => replayChanges(copy, [second, { ...second, seq: second.seq + 1 }])).toThrow(/doesn't follow/)
  expect(everything(copy)).toEqual(before)
  replayChanges(copy, [second, third, removed])
  expect(everything(copy)).toEqual(everything(db))
})

test("reads and applies changes after a point", async () => {
  const db = await newDatabase()
  const copy = createDatabase(await loadSql())
  replayChanges(copy, readChanges(db))
  const seq = readChanges(db).at(-1)!.seq
  add(db, "parties", { name: "Globex", is_client: 1 })
  expect(readChanges(db, seq)).toHaveLength(1)
  replayChanges(copy, readChanges(db, seq))
  expect(everything(copy)).toEqual(everything(db))
})

test("replay is all or nothing", async () => {
  const db = await newDatabase()
  const copy = createDatabase(await loadSql())
  const [first] = readChanges(db)
  expect(() => replayChanges(copy, [first, { ...first, seq: 2, table_name: "nope" }])).toThrow(/unknown/)
  expect(rows(copy, "SELECT * FROM organizations")).toEqual([])
})
