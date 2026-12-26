import { afterEach, expect, test, vi } from "vitest"
import { disk } from "../test/disk.ts"
import { backupDay, backupName } from "./backups.ts"
import { createBooks, openBooks } from "./connect.ts"
import { migrations, type Migration } from "./migrations.ts"
import { versionIn } from "./open.ts"
import { rows } from "./query.ts"
import { saveParty } from "./repos/parties.ts"
import { SCHEMA_VERSION } from "./schema.ts"
import type { Store } from "./store.ts"
import { v7File } from "./testing.ts"

// These tests add a step of their own after the app's. Not mocked: the setup file has already loaded it.
const steps = migrations as Migration[]
const real = steps.length
afterEach(() => {
  steps.length = real
  vi.restoreAllMocks()
})

const copy = () => `books-${backupDay()}-v7.db`

function older() {
  steps.push({
    to: SCHEMA_VERSION + 1,
    up: (db) => db.exec("ALTER TABLE parties ADD COLUMN test_only TEXT"),
  })
  disk.receipts.access = "ready"
  return v7File()
}

const names = async (store: Store) => (await store.backups.list()).map((backup) => backup.name)
const addClient = (store: Store) => store.write((db) => saveParty(db, { name: "Initech", is_client: true }))

test("opening an older file keeps the original, apart from the daily backup", async () => {
  const original = await older()
  disk.put(original.slice())
  const store = (await openBooks())!
  expect(await names(store)).toEqual([copy()])
  expect(await store.backups.read(copy())).toEqual(original)
  expect(disk.read()).toEqual(original)

  await addClient(store)
  await store.flush()
  await vi.waitFor(async () => expect(await names(store)).toEqual([backupName(), copy()]))
  expect(versionIn(disk.read()!)).toBe(SCHEMA_VERSION + 1)
  expect(await store.backups.read(copy())).toEqual(original)
  expect(store.backups.problem.get()).toBeNull()

  await store.backups.restore(copy())
  const clients = await store.query({
    key: "clients",
    areas: [],
    read: (db) => rows(db, "SELECT name, test_only FROM parties"),
  })
  expect(clients).toEqual([{ name: "Globex", test_only: null }])
  await store.close()
})

test("a copy already made today stays", async () => {
  const original = await older()
  disk.put(original.slice())
  await (await openBooks())!.close()
  const other = original.slice()
  // The header's file change counter, which changes nothing in the data.
  other[27]++
  disk.put(other)
  const store = (await openBooks())!
  expect(await store.backups.read(copy())).toEqual(original)
  await store.close()
})

test("books still open when the copy can't be saved, and say so", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  disk.put(await older())
  disk.receipts.failWrites = true
  const store = (await openBooks())!
  expect(store.backups.problem.get()).toMatch(/before this update couldn't be saved/)

  disk.receipts.failWrites = false
  await addClient(store)
  await store.flush()
  await vi.waitFor(async () => expect(await names(store)).toEqual([backupName()]))
  expect(store.backups.problem.get()).toMatch(/before this update/)
  await store.close()
})

test("a released version 7 file is kept as it was before the app's own upgrade", async () => {
  disk.receipts.access = "ready"
  const original = await v7File()
  disk.put(original.slice())
  const store = (await openBooks())!
  expect(await names(store)).toEqual([copy()])
  expect(await store.backups.read(copy())).toEqual(original)
  await addClient(store)
  await store.flush()
  expect(versionIn(disk.read()!)).toBe(SCHEMA_VERSION)
  await store.close()
})

test("a current file makes no copy", async () => {
  disk.receipts.access = "ready"
  await (await createBooks({ name: "Acme" }))!.close()
  const store = (await openBooks())!
  expect((await store.backups.list()).filter((backup) => backup.version)).toEqual([])
  expect(store.backups.problem.get()).toBeNull()
  await store.close()
})
