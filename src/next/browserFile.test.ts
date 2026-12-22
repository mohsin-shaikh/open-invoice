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
