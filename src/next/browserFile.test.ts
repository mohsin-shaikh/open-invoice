import { afterEach, expect, test } from "vitest"
import { booksFrom } from "../db/connect.ts"
import { browserFiles } from "./browserFile.ts"
import { fakeStorage } from "./fakeStorage.ts"

afterEach(() => Reflect.deleteProperty(navigator, "storage"))

test("creates, reopens and opens a file in the browser's storage", async () => {
  const stored = fakeStorage()
  const files = browserFiles()
  const books = booksFrom(files.source)
  expect(await books.remembered()).toBeNull()
  await expect(books.open()).rejects.toThrow("NotFoundError")

  const created = (await books.create({ name: "Acme" }))!
  expect(created.fileName).toBe("books-dev.db")
  await created.close()
  expect(stored.get("books-dev.db")!.length).toBeGreaterThan(0)

  const remembered = (await books.remembered())!
  expect(remembered).toMatchObject({ name: "books-dev.db", granted: true })
  await (await books.reopen(remembered))!.close()
  await (await books.open())!.close()
  expect(files.current()!.name).toBe("books-dev.db")
})

test("receipts need no folder picked", async () => {
  fakeStorage()
  const store = (await booksFrom(browserFiles().source).create())!
  expect(store.receipts.supported).toBe(true)
  expect(await store.receipts.status()).toBe("ready")
  expect(await store.receipts.connect()).toBe("ready")
  const path = await store.receipts.save(new File(["%PDF-1.7"], "a.pdf"), {
    date: "2026-12-22",
    name: "staples",
  })
  expect((await store.receipts.open(path)).type).toBe("application/pdf")
  await store.close()
})
