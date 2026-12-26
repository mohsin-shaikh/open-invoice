import type { Database } from "sql.js"
import { beforeEach, describe, expect, test } from "vitest"
import { recordTables, row, rows, update, type Values } from "./query.ts"
import { omit } from "./repos/common.ts"
import { DOCUMENT_TYPES } from "./schema.ts"
import { add, draft, issue, issued, newDatabase } from "./testing.ts"

let db: Database
beforeEach(async () => {
  db = await newDatabase()
})

// Everything but the history, so a test can show that a refused statement changed nothing.
const snapshot = () =>
  ["documents", "document_lines", "line_taxes", "changes"].map((table) =>
    rows(db, `SELECT * FROM ${table} ORDER BY 1`)
  )

function refused(sql: string) {
  const before = snapshot()
  expect(() => db.exec(sql), sql).toThrow()
  expect(snapshot(), sql).toEqual(before)
}

function withLines(type: string) {
  const id = draft(db, type)
  const line = add(db, "document_lines", { document_id: id, name: "Work", quantity: "1" })
  const tax = add(db, "line_taxes", { document_line_id: line, name: "State", rate: "5" })
  return { id, line, tax }
}

describe.each(DOCUMENT_TYPES)("an issued %s", (type) => {
  let doc: ReturnType<typeof withLines>
  let other: ReturnType<typeof withLines>
  let number: string
  beforeEach(() => {
    doc = withLines(type)
    other = withLines(type)
    issue(db, doc.id)
    number = String(row(db, "SELECT number FROM documents WHERE id = ?", [doc.id])!.number)
  })

  const bump = "revision = revision + 1"

  test("can't have any other column changed", () => {
    const columns = rows<{ name: string; type: string }>(db, "SELECT * FROM pragma_table_info('documents')")
    const allowed = ["status", "accepted_at", "declined_at", "closed_at", "voided_at"]
    for (const { name, type } of columns) {
      if (allowed.includes(name) || ["revision", "updated_at", "updated_by"].includes(name)) continue
      const value = type === "INTEGER" ? "7" : "'7'"
      refused(`UPDATE documents SET ${name} = ${value}, ${bump} WHERE id = '${doc.id}'`)
      refused(`UPDATE OR REPLACE documents SET ${name} = ${value}, ${bump} WHERE id = '${doc.id}'`)
    }
  })

  test("can't be un-issued or deleted", () => {
    refused(`UPDATE documents SET status = 'draft', number = NULL, ${bump} WHERE id = '${doc.id}'`)
    refused(`DELETE FROM documents WHERE id = '${doc.id}'`)
  })

  test("can't be replaced or have its number taken", () => {
    const values = `(id, organization_id, type) VALUES ('${doc.id}', 'org', '${type}')`
    refused(`INSERT INTO documents ${values}`)
    refused(`INSERT OR REPLACE INTO documents ${values}`)
    refused(`REPLACE INTO documents ${values}`)
    refused(`UPDATE OR REPLACE documents SET id = '${doc.id}', ${bump} WHERE id = '${other.id}'`)
    refused(
      `UPDATE OR REPLACE documents SET status = 'issued', number = '${number}', ${bump}
       WHERE id = '${other.id}'`
    )
    refused(
      `INSERT OR REPLACE INTO documents (id, organization_id, type, status, number)
       VALUES ('new', 'org', '${type}', 'issued', '${number}')`
    )
    // A WITHOUT ROWID table has no second key to collide on.
    refused(`INSERT OR REPLACE INTO documents (rowid, id, organization_id, type) VALUES (1, 'x', 'org', '${type}')`)
  })

  test("keeps its lines", () => {
    const line = (id: string, documentId: string) =>
      `INTO document_lines (id, organization_id, document_id) VALUES ('${id}', 'org', '${documentId}')`
    refused(`INSERT ${line("new", doc.id)}`)
    refused(`INSERT OR REPLACE ${line(doc.line, doc.id)}`)
    refused(`INSERT OR REPLACE ${line(doc.line, other.id)}`)
    refused(`UPDATE document_lines SET name = 'x', ${bump} WHERE id = '${doc.line}'`)
    refused(`UPDATE document_lines SET document_id = '${other.id}', ${bump} WHERE id = '${doc.line}'`)
    refused(`UPDATE document_lines SET document_id = '${doc.id}', ${bump} WHERE id = '${other.line}'`)
    refused(`UPDATE OR REPLACE document_lines SET id = '${doc.line}', ${bump} WHERE id = '${other.line}'`)
    refused(`DELETE FROM document_lines WHERE id = '${doc.line}'`)
  })

  test("keeps its line taxes", () => {
    const tax = (id: string, lineId: string) =>
      `INTO line_taxes (id, organization_id, document_line_id, name, rate)
       VALUES ('${id}', 'org', '${lineId}', 'x', '1')`
    refused(`INSERT ${tax("new", doc.line)}`)
    refused(`INSERT OR REPLACE ${tax(doc.tax, doc.line)}`)
    refused(`INSERT OR REPLACE ${tax(doc.tax, other.line)}`)
    refused(`UPDATE line_taxes SET amount = 1, ${bump} WHERE id = '${doc.tax}'`)
    refused(`UPDATE line_taxes SET document_line_id = '${other.line}', ${bump} WHERE id = '${doc.tax}'`)
    refused(`UPDATE line_taxes SET document_line_id = '${doc.line}', ${bump} WHERE id = '${other.tax}'`)
    refused(`UPDATE OR REPLACE line_taxes SET id = '${doc.tax}', ${bump} WHERE id = '${other.tax}'`)
    refused(`DELETE FROM line_taxes WHERE id = '${doc.tax}'`)
  })

  test("can't be inserted already issued or with a timestamp", () => {
    refused(
      `INSERT INTO documents (id, organization_id, type, status, number)
       VALUES ('new', 'org', '${type}', 'issued', 'Z-1')`
    )
    refused(
      `INSERT INTO documents (id, organization_id, type, issued_at) VALUES ('new', 'org', '${type}', 'now')`
    )
  })
})

const transitions: Record<string, string[]> = {
  invoice: ["void"],
  quote: ["accepted", "declined", "void"],
  credit_note: ["void"],
  sales_receipt: ["void"],
  purchase_order: ["closed", "void"],
}
const stamp: Record<string, string> = {
  issued: "issued_at",
  accepted: "accepted_at",
  declined: "declined_at",
  closed: "closed_at",
  void: "voided_at",
}
const statuses = ["draft", "issued", "accepted", "declined", "closed", "void"]

test.each(DOCUMENT_TYPES)("a %s follows only its lifecycle", (type) => {
  const move = (id: string, status: string, values: Values = {}) =>
    update(db, "documents", id, {
      status,
      ...(status === "draft" ? {} : { [stamp[status]]: "2026-01-01" }),
      ...values,
    })

  for (const status of statuses.slice(2)) {
    const id = draft(db, type)
    expect(() => move(id, status, { number: `skip-${status}` }), `draft to ${status}`).toThrow()
  }
  for (const to of statuses) {
    const id = issued(db, type)
    if (to === "issued") continue
    if (transitions[type].includes(to)) {
      move(id, to)
      // An accepted quote can still be voided, and that's final.
      const then = to === "accepted" ? "void" : null
      for (const next of statuses.filter((s) => s !== to && s !== then))
        expect(() => move(id, next), `${to} to ${next}`).toThrow()
      if (!then) continue
      move(id, then)
      for (const next of statuses.filter((s) => s !== then))
        expect(() => move(id, next), `${then} to ${next}`).toThrow()
    } else expect(() => move(id, to), `issued to ${to}`).toThrow()
  }
})

test("a status timestamp is set only by its own transition", () => {
  const unissued = draft(db, "quote")
  for (const column of Object.values(stamp))
    expect(() => update(db, "documents", unissued, { [column]: "x" }), column).toThrow()

  const id = issued(db, "quote")
  for (const column of Object.values(stamp))
    expect(() => update(db, "documents", id, { [column]: "x" }), column).toThrow()
  expect(() => update(db, "documents", id, { status: "accepted", declined_at: "x" })).toThrow()
  update(db, "documents", id, { status: "accepted", accepted_at: "x" }, "sam")
  expect(row(db, "SELECT status, updated_by FROM documents WHERE id = ?", [id])).toEqual({
    status: "accepted",
    updated_by: "sam",
  })
})

test("a schedule's date belongs to at most one invoice, and comes with its schedule", () => {
  const party_id = add(db, "parties", { name: "Globex", is_client: 1 })
  const schedule_id = add(db, "schedules", { party_id, frequency: "monthly", start_date: "2026-01-01" })
  const pair = { schedule_id, schedule_date: "2026-01-01" }
  const first = draft(db, "invoice", pair)
  expect(() => draft(db, "invoice", pair)).toThrow(/UNIQUE/)
  expect(() => db.run(`INSERT OR REPLACE INTO documents (id, organization_id, type, schedule_id, schedule_date)
    VALUES ('x', 'org', 'invoice', '${schedule_id}', '2026-01-01')`)).toThrow(/UNIQUE/)
  const other = draft(db)
  expect(() => update(db, "documents", other, pair)).toThrow(/UNIQUE/)
  expect(() => draft(db, "invoice", { schedule_id })).toThrow(/CHECK/)
  expect(() => draft(db, "invoice", { schedule_date: "2026-02-01" })).toThrow(/CHECK/)
  expect(() => draft(db, "quote", { schedule_id, schedule_date: "2026-02-01" })).toThrow(/CHECK/)
  issue(db, first)
  expect(() => update(db, "documents", first, { schedule_date: "2026-03-01" })).toThrow(/issued/)
})

test("a draft and its children can be deleted, children first", () => {
  const { id, line, tax } = withLines("invoice")
  add(db, "events", { document_id: id, type: "created" })
  expect(() => db.run("DELETE FROM documents WHERE id = ?", [id])).toThrow(/FOREIGN KEY/)
  db.run("DELETE FROM line_taxes WHERE id = ?", [tax])
  db.run("DELETE FROM document_lines WHERE id = ?", [line])
  db.run("DELETE FROM documents WHERE id = ?", [id])
  expect(rows(db, "SELECT * FROM documents")).toEqual([])
})

test("payments, allocations, stock movements and events are only added", () => {
  const invoice = issued(db)
  const item = add(db, "items", { type: "product", name: "Mug" })
  const payment = add(db, "payments", { kind: "payment", amount: 5, currency: "USD", paid_on: "2026-01-01" })
  const added = {
    payments: payment,
    payment_allocations: add(db, "payment_allocations", { payment_id: payment, document_id: invoice, amount: 5 }),
    stock_movements: add(db, "stock_movements", { item_id: item, quantity: "1", reason: "count" }),
    events: add(db, "events", { document_id: invoice, type: "sent" }),
  }
  for (const [table, id] of Object.entries(added)) {
    const before = rows(db, `SELECT * FROM ${table}`)
    const columns = rows<{ name: string }>(db, "SELECT name FROM pragma_table_info(?)", [table])
      .map(({ name }) => name)
      .join(", ")
    for (const sql of [
      `UPDATE ${table} SET revision = revision + 1 WHERE id = '${id}'`,
      `UPDATE OR REPLACE ${table} SET revision = revision + 1 WHERE id = '${id}'`,
      `DELETE FROM ${table} WHERE id = '${id}'`,
      `INSERT OR REPLACE INTO ${table} (${columns}) SELECT ${columns} FROM ${table}`,
      `REPLACE INTO ${table} (${columns}) SELECT ${columns} FROM ${table}`,
    ])
      expect(() => db.exec(sql), sql).toThrow()
    expect(rows(db, `SELECT * FROM ${table}`)).toEqual(before)
  }
})

test("an update must add exactly 1 to the revision", () => {
  const id = add(db, "parties", { name: "Globex", is_client: true })
  for (const revision of ["revision", "revision + 2", "revision - 1", "1"])
    expect(() => db.exec(`UPDATE parties SET name = 'x', revision = ${revision}`)).toThrow(/revision/)
  update(db, "parties", id, { name: "Initech" })
  expect(row(db, "SELECT name, revision FROM parties")).toEqual({ name: "Initech", revision: 2 })
})

test("no unique key lets OR REPLACE drop a row unrecorded", () => {
  add(db, "settings", { key: "modules", value: "[]" })
  const other = add(db, "settings", { key: "other", value: "1" })
  expect(() =>
    db.exec(
      `INSERT OR REPLACE INTO settings (id, organization_id, key, value) VALUES ('n', 'org', 'modules', '1')`
    )
  ).toThrow(/UNIQUE/)
  expect(() =>
    db.exec(`UPDATE OR REPLACE settings SET key = 'modules', revision = 2 WHERE id = '${other}'`)
  ).toThrow(/UNIQUE/)
  expect(rows(db, "SELECT * FROM settings")).toHaveLength(2)
})

test("checks refuse bad enums, booleans, totals, JSON, tax amounts and quantities", () => {
  const item = add(db, "items", { type: "product", name: "Mug" })
  const line = add(db, "document_lines", { document_id: draft(db) })
  const tax = (values: Values) => add(db, "line_taxes", { document_line_id: line, name: "s", rate: "1", ...values })
  const bad = [
    () => add(db, "items", { type: "thing", name: "x" }),
    () => add(db, "items", { type: "product", name: "x", tracks_stock: 2 }),
    () => add(db, "parties", { name: "x" }),
    () => draft(db, "invoice", { total: -1 }),
    () => draft(db, "invoice", { party_snapshot: "{" }),
    () => add(db, "settings", { key: "k", value: "nope" }),
    () => tax({ taxable_amount: 1, exempt_amount: 1 }),
    () => tax({ exempt_amount: -1 }),
  ]
  for (const attempt of bad) expect(attempt).toThrow(/constraint/)
  tax({ exempt_amount: 5 })
  tax({ taxable_amount: 5 })

  const move = (quantity: string) => () =>
    add(db, "stock_movements", { item_id: item, quantity, reason: "count" })
  for (const quantity of ["", "-", "--1", "1.", ".5", "1.2.3", "1e3", "+1", "0.1234567", "1234567890"])
    expect(move(quantity), quantity).toThrow(/CHECK/)
  for (const quantity of ["0", "-2.5", "0.123456", "999999999.999999"]) move(quantity)()
})

describe("history", () => {
  // One row of every table, in an order that satisfies foreign keys, and a change to make to it.
  function fixtures(): [table: string, values: Values, change: Values][] {
    const at = "2026-01-01"
    return [
      ["images", { id: "image", data: "data:image/png;base64,AA==" }, {}],
      ["organizations", { id: "org2", name: "Two" }, { name: "2" }],
      ["settings", { id: "set", key: "k", value: '{"a":1}' }, { value: "[2]" }],
      ["tax_groups", { id: "group", name: "g" }, { name: "h" }],
      ["tax_rates", { id: "rate", name: "r", rate: "5" }, { rate: "6" }],
      ["tax_group_rates", { id: "tgr", tax_group_id: "group", tax_rate_id: "rate" }, { sort_order: 1 }],
      ["parties", { id: "party", name: "p", is_client: 1 }, { name: "q" }],
      ["contacts", { id: "contact", party_id: "party", name: "c" }, { name: "d" }],
      ["addresses", { id: "address", party_id: "party", kind: "billing" }, { city: "x" }],
      ["exemptions", { id: "exemption", party_id: "party", state: "NY" }, { state: "NJ" }],
      ["items", { id: "item", type: "product", name: "i" }, { name: "j" }],
      ["item_prices", { id: "price", item_id: "item", currency: "USD", unit_price: "1" }, { unit_price: "2" }],
      ["documents", { id: "doc", type: "invoice" }, { notes: "n" }],
      ["document_lines", { id: "line", document_id: "doc" }, { name: "n" }],
      ["line_taxes", { id: "tax", document_line_id: "line", name: "s", rate: "1" }, { amount: 1 }],
      ["payments", { id: "payment", kind: "payment", amount: 1, currency: "USD", paid_on: at }, {}],
      ["payment_allocations", { id: "allocation", payment_id: "payment", document_id: "doc", amount: 1 }, {}],
      ["number_sequences", { id: "sequence", document_type: "invoice" }, { next_value: 2 }],
      ["projects", { id: "project", party_id: "party", name: "p" }, { name: "q" }],
      ["time_entries", { id: "time", project_id: "project", entry_date: at }, { minutes: 5 }],
      ["expense_categories", { id: "category", name: "c" }, { name: "d" }],
      ["expenses", { id: "expense", expense_date: at }, { amount: 5 }],
      ["stock_movements", { id: "movement", item_id: "item", quantity: "1", reason: "count" }, {}],
      ["schedules", { id: "schedule", party_id: "party", frequency: "monthly", start_date: at }, { name: "n" }],
      ["schedule_lines", { id: "sline", schedule_id: "schedule" }, { name: "n" }],
      ["events", { id: "event", party_id: "party", type: "t" }, {}],
      [
        "cloud_documents",
        { id: "sent", business_id: "b", document_id: "doc", client_email: "a@b.test", sent_at: at },
        { told_settled: 5 },
      ],
    ]
  }
  const appendOnly = ["payments", "payment_allocations", "stock_movements", "events", "images"]
  const last = () => row(db, "SELECT * FROM changes ORDER BY seq DESC LIMIT 1")!
  const data = () => JSON.parse(String(last().data))
  // The row as an insert records it: no NULLs, nothing the change says itself.
  const inserted = (table: string, id: string) => {
    const stored = row(db, `SELECT * FROM ${table} WHERE id = ?`, [id])!
    const present = Object.entries(stored).filter(([, value]) => value !== null)
    return omit(Object.fromEntries(present), "revision", "updated_by", "updated_at")
  }

  test("every table records inserts, updates and deletes", () => {
    const all = fixtures()
    expect(all.map(([table]) => table).sort()).toEqual(recordTables(db))
    for (const [table, values] of all) {
      add(db, table, values)
      expect(last()).toMatchObject({ table_name: table, record_id: values.id, operation: "insert", revision: 1 })
      expect(data()).toEqual(inserted(table, String(values.id)))
    }
    for (const [table, values, change] of all) {
      if (appendOnly.includes(table)) continue
      update(db, table, String(values.id), change, "sam")
      expect(last()).toMatchObject({ table_name: table, operation: "update", revision: 2, actor: "sam" })
      expect(data()).toEqual(change)
    }
    for (const [table, values] of all.reverse()) {
      if (appendOnly.includes(table)) continue
      // Rows that an add-only row points to have to stay.
      if (["organizations", "parties", "items", "documents"].includes(table) && values.id !== "org2") continue
      db.run(`DELETE FROM ${table} WHERE id = ?`, [String(values.id)])
      expect(last()).toMatchObject({ table_name: table, record_id: values.id, operation: "delete", data: null })
    }
    for (const [table, values] of [
      ["parties", { name: "z", is_client: 1 }],
      ["items", { type: "service", name: "z" }],
      ["documents", { type: "quote" }],
    ] as const) {
      const id = add(db, table, values)
      db.run(`DELETE FROM ${table} WHERE id = ?`, [id])
      expect(last()).toMatchObject({ table_name: table, record_id: id, operation: "delete" })
    }
  })

  test("an insert records what isn't NULL, an update only what changed", () => {
    const notes = '{"a":[1,null]}'
    const id = draft(db, "invoice", { notes, terms: "", po_number: "0", total: Number.MAX_SAFE_INTEGER })
    expect(data()).toMatchObject({ notes, terms: "", po_number: "0", total: Number.MAX_SAFE_INTEGER, subtotal: 0 })
    expect(Object.keys(data())).not.toContain("number")
    update(db, "documents", id, { notes: null, terms: "[1]", total: 0, po_number: "0" })
    expect(data()).toEqual({ notes: null, terms: "[1]", total: 0 })
    update(db, "documents", id, {})
    expect(data()).toEqual({})
    db.exec("UPDATE documents SET total = 9223372036854775807, revision = revision + 1")
    expect(String(last().data)).toContain('"total":9223372036854775807')
  })

  test("updated_at is recorded only when it isn't the change's own time", () => {
    const id = add(db, "parties", { name: "a", is_client: 1 })
    expect(data()).not.toHaveProperty("updated_at")
    update(db, "parties", id, { name: "b" })
    expect(data()).not.toHaveProperty("updated_at")
    expect(row(db, "SELECT updated_at FROM parties WHERE id = ?", [id])!.updated_at).toBe(last().created_at)
    db.exec(`UPDATE parties SET updated_at = '2000', revision = revision + 1 WHERE id = '${id}'`)
    expect(data()).toEqual({ updated_at: "2000" })
  })
})

describe("stock movements", () => {
  let item: string
  beforeEach(() => {
    item = add(db, "items", { type: "product", name: "Mug", tracks_stock: true })
  })

  /** A line of 2.5 on a document of this type. */
  function lineOn(type: string, status: "draft" | "issued" = "issued", values: Values = {}) {
    const id = draft(db, type)
    const line = add(db, "document_lines", { document_id: id, item_id: item, quantity: "2.50", ...values })
    if (status === "issued") issue(db, id)
    return { document: id, line }
  }

  const movement = (values: Values) => add(db, "stock_movements", { item_id: item, ...values })
  const everything = () => rows(db, "SELECT * FROM stock_movements ORDER BY id")
  const refusedMovement = (values: Values) => {
    const before = everything()
    expect(() => movement(values), JSON.stringify(values)).toThrow()
    expect(everything()).toEqual(before)
  }

  test.each([
    ["sale", "invoice", "-2.5", "2.5"],
    ["sale", "sales_receipt", "-2.5", "2.5"],
    ["return", "credit_note", "2.5", "-2.5"],
    ["receipt", "purchase_order", "1", "-1"],
  ])("a %s names a line of an issued %s", (reason, type, quantity, wrongSign) => {
    const { line } = lineOn(type)
    const other = add(db, "items", { type: "product", name: "Cap", tracks_stock: true })
    const good = { reason, quantity, document_line_id: line }
    refusedMovement({ ...good, quantity: wrongSign })
    refusedMovement({ ...good, quantity: "0" })
    refusedMovement({ ...good, document_line_id: null })
    refusedMovement({ ...good, document_line_id: lineOn(type, "draft").line })
    refusedMovement({ ...good, document_line_id: lineOn("quote").line })
    refusedMovement({ ...good, document_line_id: lineOn(type, "issued", { kind: "shipping" }).line })
    refusedMovement({ ...good, item_id: other })
    // A sale or return is the whole line.
    if (reason !== "receipt") refusedMovement({ ...good, quantity: quantity.replace("2.5", "2") })
    movement(good)
    // Once per line, but a delivery comes in parts.
    if (reason === "receipt") movement(good)
    else refusedMovement(good)
  })

  test("a count or adjustment has no document, and an adjustment a note and an amount", () => {
    const { line } = lineOn("invoice")
    movement({ reason: "count", quantity: "0" })
    refusedMovement({ reason: "count", quantity: "1", document_line_id: line })
    refusedMovement({ reason: "adjustment", quantity: "1" })
    refusedMovement({ reason: "adjustment", quantity: "1", note: " \n " })
    refusedMovement({ reason: "adjustment", quantity: "0.000000", note: "x" })
    refusedMovement({ reason: "adjustment", quantity: "1", note: "x", document_line_id: line })
    movement({ reason: "adjustment", quantity: "-1", note: "x" })
    refusedMovement({ reason: "count", quantity: "1", unit_cost: "-1" })
    refusedMovement({ reason: "count", quantity: "1", unit_cost: "a" })
  })

  test("a void is the exact opposite of one movement, once", () => {
    const { document, line } = lineOn("invoice")
    const sale = movement({ reason: "sale", quantity: "-2.5", document_line_id: line, unit_cost: "3" })
    const good = {
      reason: "void",
      quantity: "2.500000",
      document_line_id: line,
      unit_cost: "3",
      reverses_movement_id: sale,
    }
    const other = add(db, "items", { type: "product", name: "Cap" })
    refusedMovement({ ...good, reverses_movement_id: null })
    refusedMovement({ ...good, reverses_movement_id: "none" })
    refusedMovement({ ...good, quantity: "2.4" })
    refusedMovement({ ...good, quantity: "-2.5" })
    refusedMovement({ ...good, item_id: other })
    refusedMovement({ ...good, document_line_id: null })
    refusedMovement({ ...good, unit_cost: null })
    refusedMovement({ ...good, unit_cost: "3.0" })
    refusedMovement({ reason: "count", quantity: "1", reverses_movement_id: sale })
    // Right in every way, but its invoice still stands.
    refusedMovement(good)
    // By the time a document's stock is taken back, it's void.
    update(db, "documents", document, { status: "void" })
    const undo = movement(good)
    refusedMovement(good)
    refusedMovement({ ...good, reverses_movement_id: undo, quantity: "-2.5" })
    expect(() =>
      db.exec(
        `INSERT OR REPLACE INTO stock_movements (id, organization_id, item_id, quantity, reason, reverses_movement_id)
         VALUES ('new', 'org', '${item}', '1', 'void', '${sale}')`
      )
    ).toThrow()
    expect(everything()).toHaveLength(2)
  })
})

test("the tax country changes only while every document is a draft", async () => {
  const db = await newDatabase()
  const change = (country: string) => () =>
    db.run("UPDATE organizations SET tax_country = ?, revision = revision + 1", [country])
  const refused = "the tax country can't change once a document is issued"
  const id = draft(db)
  expect(change("ZZ")).not.toThrow()
  issue(db, id)
  expect(change("US")).toThrow(refused)
  update(db, "documents", id, { status: "void", voided_at: new Date().toISOString() })
  expect(change("US")).toThrow(refused)
  // Writing the same country again, or anything else, is fine.
  expect(change("ZZ")).not.toThrow()
  expect(() => update(db, "organizations", "org", { name: "Acme Two" })).not.toThrow()
})
