import { afterEach, expect, test, vi } from "vitest"
import { booksFrom } from "../db/connect.ts"
import { organizationQuery } from "../db/repos/settings.ts"
import { fakeStorage } from "../next/fakeStorage.ts"
import { canUseOpfs, opfsBooks } from "./opfsFile.ts"

afterEach(() => Reflect.deleteProperty(navigator, "storage"))

test("creates, opens and remembers books.db in this browser", async () => {
  const stored = fakeStorage()
  const books = booksFrom(opfsBooks)
  expect(await books.remembered()).toBeNull()
  await expect(books.open()).rejects.toThrow("NotFoundError")

  const created = (await books.create({ name: "Acme" }))!
  expect(created.fileName).toBe("books.db")
  await created.close()
  expect(stored.get("books.db")!.length).toBeGreaterThan(0)

  const remembered = (await books.remembered())!
  expect(remembered).toMatchObject({ name: "books.db", granted: true })
  await (await books.reopen(remembered))!.close()
  await (await books.open())!.close()
})

test("a downloaded copy is the saved bytes, and replacing writes books.db", async () => {
  fakeStorage()
  const books = booksFrom(opfsBooks)
  const first = (await books.create({ name: "Acme" }))!
  await first.close()
  const copy = (await books.savedCopy())!
  expect(copy.name).toBe("books.db")
  expect(copy.bytes.length).toBeGreaterThan(0)

  const other = (await books.create({ name: "Other" }))!
  await other.close()
  const replaced = (await books.openCopy!(copy.bytes))!
  expect((await replaced.query(organizationQuery)).name).toBe("Acme")
  await replaced.close()
})

test("a copy that isn't ours is refused and books.db is left alone", async () => {
  const stored = fakeStorage()
  const books = booksFrom(opfsBooks)
  await (await books.create({ name: "Acme" }))!.close()
  const before = stored.get("books.db")!.slice()
  await expect(books.openCopy!(new TextEncoder().encode("hello"))).rejects.toThrow(
    "isn't an Open Invoice database",
  )
  expect(stored.get("books.db")).toEqual(before)
})

test("storage that can't be written to doesn't count as a place for books", () => {
  fakeStorage()
  expect(canUseOpfs()).toBe(true)
  // Safari before 26.
  Object.defineProperty(globalThis, "FileSystemFileHandle", { value: class {}, configurable: true })
  expect(canUseOpfs()).toBe(false)
})

test("an empty books.db from a creation that failed isn't offered", async () => {
  fakeStorage().set("books.db", new Uint8Array())
  expect(await opfsBooks.remembered()).toBeNull()
  expect(await opfsBooks.savedCopy()).toBeNull()
})

test("asks the browser not to clear the books, and says whether it agreed", async () => {
  fakeStorage()
  const persist = vi.fn(async () => false)
  Object.assign(navigator.storage, { persist, persisted: async () => false })
  const store = (await booksFrom(opfsBooks).create())!
  expect(persist).toHaveBeenCalled()
  expect(await store.protected!()).toBe(false)
  await store.close()
})
