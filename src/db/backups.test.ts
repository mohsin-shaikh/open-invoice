import { afterEach, expect, test, vi } from "vitest"
import type { Database } from "sql.js"
import { fakeStorage } from "../next/fakeStorage.ts"
import { backupBeforeImport, backupDay, backupName } from "../storage/backups.ts"
import { openDatabase } from "./open.ts"
import { listParties, saveParty } from "./repos/parties.ts"
import { books } from "./repos/testing.ts"
import { createStore, type Store } from "./store.ts"
import { loadSql } from "./testing.ts"

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, "storage")
})

const today = backupName(backupDay())
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const names = (db: Database) => listParties(db).map((party) => party.name)
const inMemory = (store: Store) => store.query({ key: "names", areas: [], read: names })
const inBytes = async (bytes: Uint8Array) => names(openDatabase(await loadSql(), bytes))
const add = (store: Store, name: string) =>
  store.write((db, actor) => void saveParty(db, { name, is_client: true }, actor))

async function open(db?: Database) {
  const file = { name: "books.db", bytes: new Uint8Array(), slow: 0, fail: false }
  const store = createStore({
    db: db ?? (await books()).db,
    file: {
      name: file.name,
      write: async (bytes) => {
        if (file.slow) await wait(file.slow)
        if (file.fail) throw new Error("disk full")
        file.bytes = bytes.slice()
      },
    },
  })
  return { store, file }
}

const backedUp = (store: Store) => vi.waitFor(async () => expect(await store.backups.list()).toHaveLength(1))

test("the copy from before an import survives a reload and another save that day", async () => {
  fakeStorage()
  const { store, file } = await open()
  await add(store, "Before")
  await backedUp(store)
  await backupBeforeImport(store)
  await add(store, "Bad import")
  await store.close()

  const again = await open(openDatabase(await loadSql(), file.bytes))
  await add(again.store, "Later")
  await again.store.close()
  const reader = await open(openDatabase(await loadSql(), again.file.bytes))
  const copy = await inBytes(await reader.store.backups.read(today))
  expect(copy).toContain("Before")
  expect(copy).not.toContain("Bad import")
})

test("another set of books doesn't see or replace these ones' copies", async () => {
  fakeStorage()
  const a = await open()
  await add(a.store, "From A")
  await backedUp(a.store)
  const b = await open()
  expect(await b.store.backups.list()).toEqual([])
  await add(b.store, "From B")
  await backedUp(b.store)
  expect(await inBytes(await a.store.backups.read(today))).toContain("From A")
})

test("closing right after the first save of the day still makes its copy", async () => {
  fakeStorage()
  const { store } = await open()
  await add(store, "Quick")
  await store.close()
  expect(await inBytes(await store.backups.read(today))).toContain("Quick")
})

test.each([0, 5, 20, 40])(
  "a write %i ms into a restore is refused, and the file ends up restored",
  async (delay) => {
    fakeStorage()
    const { store, file } = await open()
    await add(store, "One")
    await backedUp(store)
    await add(store, "Two")
    await store.flush()
    file.slow = 60

    const restoring = store.backups.restore(today)
    await wait(delay)
    await expect(add(store, "During")).rejects.toThrow("being restored")
    await restoring
    await wait(80)

    expect((await inMemory(store)).sort()).toEqual(["Globex", "One"])
    expect((await inBytes(file.bytes)).sort()).toEqual(["Globex", "One"])
    file.slow = 0
    await add(store, "After")
    await store.close()
    expect(await inBytes(file.bytes)).toContain("After")
  },
)

test("a restore that can't be saved leaves the books as they were", async () => {
  fakeStorage()
  vi.spyOn(console, "error").mockImplementation(() => {})
  const { store, file } = await open()
  await add(store, "One")
  await backedUp(store)
  await add(store, "Two")
  await store.flush()
  file.fail = true
  await expect(store.backups.restore(today)).rejects.toThrow("couldn't be saved")
  expect(await inMemory(store)).toContain("Two")
  file.fail = false
  await store.close()
  expect(await inBytes(file.bytes)).toContain("Two")
})
