import type { Database } from "sql.js"
import { afterEach, expect, test, vi } from "vitest"
import { openFile } from "../storage/dbFile.ts"
import { disk } from "../test/disk.ts"
import {
  booksFrom,
  createBooks,
  DatabaseLockedError,
  filesInThisBrowser,
  openBooks,
  pickedFiles,
  rememberedBooks,
  reopenBooks,
} from "./connect.ts"
import { createDatabase, DatabaseOpenError, openDatabase } from "./open.ts"
import { recordTables, rows } from "./query.ts"
import { saveDraft, issueDocument, deleteDraft, voidDocument } from "./repos/documents.ts"
import { saveItem } from "./repos/items.ts"
import { saveParty } from "./repos/parties.ts"
import { setSetting, updateOrganization } from "./repos/settings.ts"
import { saveTaxGroup, saveTaxRate } from "./repos/taxes.ts"
import { readChanges, replayChanges } from "./replay.ts"
import { loadSql } from "./testing.ts"

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, "locks")
})

/** jsdom has no Web Locks: enough of them for `ifAvailable`. */
function fakeLocks() {
  const held = new Set<string>()
  const request = async (name: string, _: unknown, run: (lock: object | null) => unknown) => {
    if (held.has(name)) return run(null)
    held.add(name)
    try {
      return await run({})
    } finally {
      held.delete(name)
    }
  }
  Object.defineProperty(navigator, "locks", { value: { request }, configurable: true })
  return held
}

const file = () => openFile("books")
const saved = async () => openDatabase(await loadSql(), disk.read("books")!)
const dump = (db: Database) =>
  Object.fromEntries(
    recordTables(db).map((table) => [table, rows(db, `SELECT * FROM ${table} ORDER BY id`)])
  )

test("a new database is written and remembered apart from the old app's", async () => {
  const store = (await createBooks({ name: "Acme" }))!
  expect(store.fileName).toBe("books.db")
  expect(disk.bytes).toBeNull()
  const db = await saved()
  expect(rows(db, "SELECT name FROM organizations")).toEqual([{ name: "Acme" }])
  expect(rows(db, "SELECT document_type, prefix, min_digits FROM number_sequences ORDER BY prefix")).toEqual(
    [
      ["credit_note", "CN-"],
      ["invoice", "INV-"],
      ["purchase_order", "PO-"],
      ["quote", "QUO-"],
      ["sales_receipt", "SR-"],
    ].map(([document_type, prefix]) => ({ document_type, prefix, min_digits: 4 }))
  )
  expect(rows(db, "SELECT key, value FROM settings")).toEqual([{ key: "modules", value: "[]" }])
  await store.close()

  const remembered = (await rememberedBooks())!
  expect(remembered.name).toBe("books.db")
  const again = (await reopenBooks(remembered))!
  await again.close()
  const opened = (await openBooks())!
  await opened.close()
})

test.each([
  ["something else", async () => new TextEncoder().encode("hello")],
  ["empty", async () => new Uint8Array()],
  [
    "the old app's",
    async () => {
      const db = new (await loadSql()).Database()
      db.exec("CREATE TABLE invoices (id TEXT)")
      return db.export()
    },
  ],
])("a file that is %s is refused, untouched and forgotten", async (_, make) => {
  const bytes = await make()
  disk.put(bytes, "books")
  const write = vi.spyOn((await file())!, "write")
  const held = fakeLocks()
  await expect(openBooks()).rejects.toThrow(DatabaseOpenError)
  expect(write).not.toHaveBeenCalled()
  expect(disk.read("books")).toEqual(bytes)
  expect(await rememberedBooks()).toBeNull()
  expect(held.size).toBe(0)
})

test("only one tab edits at a time", async () => {
  const held = fakeLocks()
  const store = (await createBooks())!
  await expect(openBooks()).rejects.toThrow(DatabaseLockedError)
  await expect(createBooks()).rejects.toThrow(DatabaseLockedError)
  await store.close()
  expect(held.size).toBe(0)
  const next = (await openBooks())!
  await next.close()
})

test("the lock is released when nothing is picked or the new file can't be written", async () => {
  const held = fakeLocks()
  const dbFile = await import("../storage/dbFile.ts")
  const pick = vi.spyOn(dbFile, "openFile").mockResolvedValueOnce(null)
  expect(await openBooks()).toBeNull()
  expect(held.size).toBe(0)
  pick.mockRejectedValueOnce(new Error("picker broke"))
  await expect(openBooks()).rejects.toThrow("picker broke")
  expect(held.size).toBe(0)

  vi.spyOn((await file())!, "write").mockRejectedValueOnce(new Error("disk full"))
  await expect(createBooks()).rejects.toThrow("disk full")
  expect(held.size).toBe(0)
  expect(await rememberedBooks()).toBeNull()
})

test("history replays into the same data, and the saved bytes hold it", async () => {
  const store = (await createBooks({ name: "Acme" }))!
  await store.write((db, actor) => {
    updateOrganization(db, { city: "Austin" }, actor)
    setSetting(db, "modules", ["quotes", "stock"], actor)
  })
  const ids = await store.write((db) => {
    const rates = [saveTaxRate(db, { name: "State", rate: "6" }), saveTaxRate(db, { name: "City", rate: "2" })]
    const tax = saveTaxGroup(db, { name: "Austin", rate_ids: rates })
    const client = saveParty(db, { name: "Globex", is_client: true, contacts: [{ name: "Hank" }] })
    const item = saveItem(db, { type: "product", name: "Widget", prices: [{ currency: "USD", unit_price: "5" }] })
    return { rates, tax, client, item }
  })
  const draft = (id: string) => ({
    id,
    type: "invoice" as const,
    party_id: ids.client,
    issue_date: "2026-01-01",
    lines: [1, 2, 3].map((n) => ({
      id: `${id}-${n}`,
      item_id: ids.item,
      quantity: String(n),
      unit_price: "19.99",
      tax_group_id: ids.tax,
    })),
  })
  for (const id of ["one", "two", "three"]) await store.write((db) => saveDraft(db, draft(id)))
  await store.write((db) => saveDraft(db, { ...draft("one"), lines: draft("one").lines.slice(1) }))
  await store.write((db) => issueDocument(db, "one"))
  await store.write((db) => voidDocument(db, "one"))
  await store.write((db) => issueDocument(db, "two"))
  await store.write((db) => deleteDraft(db, "three"))
  await store.write((db) => {
    saveTaxGroup(db, { id: ids.tax, rate_ids: [ids.rates[1]] })
    saveItem(db, { id: ids.item, prices: [] })
    saveParty(db, { id: ids.client, contacts: [] })
  })
  const live = await store.query({ key: "dump", areas: [], read: dump })
  const changes = await store.query({ key: "changes", areas: [], read: (db) => readChanges(db) })
  expect(await store.close()).toBe(true)

  expect(dump(await saved())).toEqual(live)
  const replayed = createDatabase(await loadSql())
  replayChanges(replayed, changes)
  expect(dump(replayed)).toEqual(live)
})

test("a browser with pickers still uses the picker path", () => {
  expect(filesInThisBrowser()).toBe(pickedFiles)
})

test("files can come from somewhere other than the picker", async () => {
  let bytes = new Uint8Array()
  const dbFile = {
    name: "other.db",
    read: async () => bytes,
    write: async (next: Uint8Array) => void (bytes = next.slice()),
  }
  const books = booksFrom({
    supported: true,
    create: async () => dbFile,
    open: async () => dbFile,
    remembered: async () => ({ name: "other.db", granted: true, reopen: async () => dbFile }),
  })
  const created = (await books.create({ name: "Acme" }))!
  expect(created.fileName).toBe("other.db")
  await created.close()
  for (const connect of [books.open, async () => books.reopen((await books.remembered())!)]) {
    const store = (await connect())!
    expect(store.fileName).toBe("other.db")
    await store.close()
  }
  expect(disk.read("books")).toBeNull()
})
