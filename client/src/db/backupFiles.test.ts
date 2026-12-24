import { afterEach, expect, test, vi } from "vitest"
import { receiptsIn } from "../db/receipts.ts"
import { books } from "../db/repos/testing.ts"
import { createStore } from "../db/store.ts"
import { fakeStorage } from "../app/fakeStorage.ts"
import { memoryFolder, type MemoryFolder } from "../test/folder.ts"
import {
  backupDay,
  backupName,
  hasBackup,
  keepBeforeUpgrade,
  listBackups,
  readBackup,
  writeBackup,
} from "./backups.ts"

type Folder = Map<string, unknown>
const copies = (root: unknown, id = "org") =>
  ((root as Folder).get("backups") as Folder).get(id) as Map<string, Uint8Array>
const placeIn = (memory: MemoryFolder, id = "org") => ({
  id,
  directory: () => receiptsIn(memory.folder).directory(),
})

afterEach(() => {
  vi.restoreAllMocks()
  Reflect.deleteProperty(navigator, "storage")
})

test("names a backup for the local day", () => {
  expect(backupDay(new Date(2026, 11, 22, 23, 15))).toBe("2026-12-22")
  expect(backupName("2026-12-22")).toBe("books-2026-12-22.db")
})

test("writes a dated copy into OPFS when the receipts folder is not connected", async () => {
  const stored = fakeStorage()
  const name = await writeBackup(
    { id: "org", directory: async () => "choose" },
    new Uint8Array([1, 2, 3]),
    new Date(2026, 11, 22),
  )
  expect(name).toBe("books-2026-12-22.db")
  const backups = copies(stored)
  expect([...backups.get(name)!]).toEqual([1, 2, 3])
})

test("writes a dated copy into the connected receipts folder", async () => {
  const memory = memoryFolder()
  memory.access = "ready"
  const now = new Date(2026, 11, 22)
  const place = placeIn(memory)
  await writeBackup(place, new Uint8Array([4, 5]), now)
  const backups = copies(memory.root)
  expect([...backups.get(backupName("2026-12-22"))!]).toEqual([4, 5])
  expect(await listBackups(place)).toEqual([{ name: backupName("2026-12-22"), day: "2026-12-22" }])
})

test("a second backup the same day replaces that day's copy", async () => {
  const memory = memoryFolder()
  memory.access = "ready"
  const place = placeIn(memory)
  await writeBackup(place, new Uint8Array([1, 2, 3]), new Date(2026, 11, 22, 9))
  await writeBackup(place, new Uint8Array([4, 5]), new Date(2026, 11, 22, 18))
  const backups = copies(memory.root)
  expect([...backups.keys()]).toEqual(["books-2026-12-22.db"])
  expect([...backups.get("books-2026-12-22.db")!]).toEqual([4, 5])
})

test("keeps the last 14 days and removes older copies", async () => {
  const memory = memoryFolder()
  memory.access = "ready"
  const place = placeIn(memory)
  for (let ago = 15; ago >= 0; ago--) {
    await writeBackup(place, new Uint8Array([ago]), new Date(2026, 11, 22 - ago))
  }
  const kept = (await listBackups(place)).map((backup) => backup.day)
  expect(kept).toEqual([
    "2026-12-22",
    "2026-12-21",
    "2026-12-20",
    "2026-12-19",
    "2026-12-18",
    "2026-12-17",
    "2026-12-16",
    "2026-12-15",
    "2026-12-14",
    "2026-12-13",
    "2026-12-12",
    "2026-12-11",
    "2026-12-10",
    "2026-12-09",
  ])
  expect(kept).not.toContain("2026-12-08")
  expect(kept).not.toContain("2026-12-07")
})

test("a failed backup does not block saving the books", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  const { db } = await books()
  const store = createStore({ db, file: { name: "books.db", write: async () => {} } })
  expect(await store.backups.make()).toBe(false)
  expect(store.backups.problem.get()).toBeTruthy()
  await store.write(() => {})
  expect(await store.flush()).toBe(true)
  await store.close()
})

test("two books in one place keep their copies apart", async () => {
  const memory = memoryFolder()
  memory.access = "ready"
  const now = new Date(2026, 11, 22)
  await writeBackup(placeIn(memory, "a"), new Uint8Array([1]), now)
  expect(await listBackups(placeIn(memory, "b"))).toEqual([])
  await writeBackup(placeIn(memory, "b"), new Uint8Array([2]), now)
  expect([...(await readBackup(placeIn(memory, "a"), "books-2026-12-22.db"))]).toEqual([1])
})

test("copies made while the folder needed permission are still listed once it's back", async () => {
  fakeStorage()
  const memory = memoryFolder()
  const place = placeIn(memory)
  memory.access = "ready"
  await writeBackup(place, new Uint8Array([1]), new Date(2026, 11, 21))
  await writeBackup(place, new Uint8Array([2]), new Date(2026, 11, 22))
  memory.access = "permission"
  await new Promise((resolve) => setTimeout(resolve, 5))
  await writeBackup(place, new Uint8Array([3]), new Date(2026, 11, 22))
  memory.access = "ready"
  expect((await listBackups(place)).map((backup) => backup.day)).toEqual(["2026-12-22", "2026-12-21"])
  // The later of the two copies for one day.
  expect([...(await readBackup(place, "books-2026-12-22.db"))]).toEqual([3])
})

test("a write that fails leaves no empty copy", async () => {
  const memory = memoryFolder()
  memory.access = "ready"
  memory.failWrites = true
  const now = new Date(2026, 11, 22)
  await expect(writeBackup(placeIn(memory), new Uint8Array([1]), now)).rejects.toThrow("Disk full")
  expect(await listBackups(placeIn(memory))).toEqual([])
  expect(await hasBackup(placeIn(memory), "2026-12-22")).toBe(false)
})

test("a copy from before an upgrade is kept beside the day's copy, and pruned like it", async () => {
  const memory = memoryFolder()
  memory.access = "ready"
  const place = placeIn(memory)
  const now = new Date(2026, 11, 22)
  await keepBeforeUpgrade(place, new Uint8Array([7]), 7, now)
  expect(await hasBackup(place, "2026-12-22")).toBe(false)
  await writeBackup(place, new Uint8Array([8]), now)
  await keepBeforeUpgrade(place, new Uint8Array([9]), 7, now)
  await writeBackup(place, new Uint8Array([6]), new Date(2026, 11, 23))

  expect(await listBackups(place)).toEqual([
    { name: "books-2026-12-23.db", day: "2026-12-23" },
    { name: "books-2026-12-22.db", day: "2026-12-22" },
    { name: "books-2026-12-22-v7.db", day: "2026-12-22", version: 7 },
  ])
  expect([...(await readBackup(place, "books-2026-12-22-v7.db"))]).toEqual([7])
  await writeBackup(place, new Uint8Array([1]), new Date(2027, 0, 5))
  expect((await listBackups(place)).map((backup) => backup.day)).toEqual(["2027-01-05", "2026-12-23"])
})
