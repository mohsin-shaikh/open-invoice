import { screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { render } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { booksFrom, DatabaseLockedError, pickedFiles, type FileSource } from "../../db/connect"
import { DatabaseOpenError } from "../../db/open"
import { modulesQuery, organizationQuery } from "../../db/repos/settings"
import { loadSql } from "../../db/testing"
import type { Store } from "../../db/store"
import { disk } from "../../test/disk"
import { ConnectScreen } from "./ConnectScreen"

const stores: Store[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) await store.close()
})

function show(source: Partial<FileSource> = {}, reopenOnLoad = true) {
  const books = booksFrom({ ...pickedFiles, ...source })
  const onConnect = vi.fn((store: Store) => void stores.push(store))
  const user = userEvent.setup()
  render(<ConnectScreen books={books} reopenOnLoad={reopenOnLoad} onConnect={onConnect} />)
  return { user, onConnect, books }
}

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const connected = (onConnect: ReturnType<typeof show>["onConnect"]) =>
  waitFor(() => expect(onConnect).toHaveBeenCalledOnce())

test.each([
  ["Services", ["quotes", "expenses", "time"]],
  ["Shop", ["expenses", "stock"]],
  ["Both", ["quotes", "expenses", "time", "stock"]],
])("creating for %s turns its modules on", async (kind, modules) => {
  const { user, onConnect } = show()
  await user.type(screen.getByRole("textbox", { name: "Business name" }), "  Acme ")
  await user.click(screen.getByRole("radio", { name: new RegExp(`^${kind}`) }))
  await user.click(button("Create database…"))
  await connected(onConnect)
  expect(await stores[0].query(modulesQuery)).toEqual(modules)
  expect((await stores[0].query(organizationQuery)).name).toBe("Acme")
})

test.each(["", "   "])("a business name of %j is asked for", async (name) => {
  const { user, onConnect } = show()
  if (name) await user.type(screen.getByRole("textbox", { name: "Business name" }), name)
  await user.click(button("Create database…"))
  expect(await screen.findByText("Enter your business name.")).toBeTruthy()
  expect(onConnect).not.toHaveBeenCalled()
  expect(disk.read("books")).toBeNull()
})

async function remembered() {
  const books = booksFrom(pickedFiles)
  await (await books.create())!.close()
}

test("the remembered file opens by itself when permission is already granted", async () => {
  await remembered()
  const { onConnect } = show()
  await connected(onConnect)
})

test("after closing it waits to be asked", async () => {
  await remembered()
  const { user, onConnect } = show({}, false)
  const reopen = await screen.findByRole("button", { name: "Reopen books.db" })
  expect(onConnect).not.toHaveBeenCalled()
  await user.click(reopen)
  await connected(onConnect)
})

test("without permission it waits for a click", async () => {
  await remembered()
  const file = (await pickedFiles.open())!
  const { onConnect } = show({
    remembered: async () => ({ name: "books.db", granted: false, reopen: async () => file }),
  })
  await screen.findByRole("button", { name: "Reopen books.db" })
  expect(onConnect).not.toHaveBeenCalled()
})

test("opening an existing file connects, and a dismissed picker says nothing", async () => {
  await remembered()
  disk.put(disk.read("books"), "books")
  const open = vi.fn(pickedFiles.open).mockResolvedValueOnce(null)
  const { user, onConnect } = show({ open }, false)
  await user.click(button("Open database…"))
  await waitFor(() => expect(button("Open database…").hasAttribute("disabled")).toBe(false))
  expect(screen.queryByRole("alert")).toBeNull()
  await user.click(button("Open database…"))
  await connected(onConnect)
})

test("locked by another tab offers a retry that works", async () => {
  await remembered()
  const open = vi.fn(pickedFiles.open).mockRejectedValueOnce(new DatabaseLockedError())
  const { user, onConnect } = show({ open }, false)
  await user.click(button("Open database…"))
  expect((await screen.findByRole("alert")).textContent).toContain("open in another tab")
  await user.click(button("Try again"))
  await connected(onConnect)
})

async function oldApp() {
  const db = new (await loadSql()).Database()
  db.exec("CREATE TABLE invoices (id TEXT)")
  return db.export()
}

async function newer() {
  await remembered()
  const db = new (await loadSql()).Database(disk.read("books")!)
  db.exec("PRAGMA user_version = 99")
  return db.export()
}

test.each([
  ["from the old Open Invoice", oldApp],
  ["isn't an Open Invoice database", async () => new TextEncoder().encode("hello")],
  ["from a newer version", newer],
])("a file that is %s is explained, and you can start over", async (words, make) => {
  disk.put(await make(), "books")
  const { user, onConnect } = show({}, false)
  await user.click(button("Open database…"))
  expect((await screen.findByRole("alert")).textContent).toContain(words)
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  await user.type(screen.getByRole("textbox", { name: "Business name" }), "Acme")
  await user.click(button("Create database…"))
  await connected(onConnect)
  expect(screen.queryByRole("alert")).toBeNull()
})

test.each([
  [new DOMException("gone", "NotFoundError"), "can't be found"],
  [new Error("disk full"), "disk full"],
  [new DatabaseOpenError("not_ours"), "isn't an Open Invoice database"],
])("a failure (%s) is explained and leaves the screen usable", async (error, words) => {
  const create = vi.fn(pickedFiles.create).mockRejectedValueOnce(error)
  const { user, onConnect } = show({ create })
  await user.type(screen.getByRole("textbox", { name: "Business name" }), "Acme")
  await user.click(button("Create database…"))
  expect((await screen.findByRole("alert")).textContent).toContain(words)
  await user.click(button("Create database…"))
  await connected(onConnect)
})

test("a browser without file access is told why", () => {
  show({ supported: false })
  expect(screen.getByRole("alert").textContent).toContain("Chrome or Edge")
  expect(screen.queryByRole("button")).toBeNull()
})
