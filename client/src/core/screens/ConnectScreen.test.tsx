import { cleanup, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { render } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { booksFrom, DatabaseLockedError, pickedFiles, type FileSource } from "../../db/connect"
import { DatabaseOpenError } from "../../db/open"
import { modulesQuery, organizationQuery } from "../../db/repos/settings"
import { loadSql } from "../../db/testing"
import type { Store } from "../../db/store"
import { fakeStorage } from "../../app/fakeStorage"
import { opfsBooks } from "../../db/opfsFile"
import { disk } from "../../test/disk"
import { ConnectScreen } from "./ConnectScreen"

const stores: Store[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  for (const store of stores.splice(0)) await store.close()
  Reflect.deleteProperty(navigator, "storage")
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

test("creating asks for nothing and leaves the business for setup", async () => {
  const { user, onConnect } = show()
  expect(screen.queryByRole("textbox")).toBeNull()
  expect(screen.queryByRole("radio")).toBeNull()
  await user.click(button("Create database…"))
  await connected(onConnect)
  expect(await stores[0].query(modulesQuery)).toEqual([])
  expect((await stores[0].query(organizationQuery)).name).toBe("")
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
  disk.put(disk.read())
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
  const db = new (await loadSql()).Database(disk.read()!)
  db.exec("PRAGMA user_version = 99")
  return db.export()
}

test.each([
  ["from an early version of Open Invoice", oldApp],
  ["isn't an Open Invoice database", async () => new TextEncoder().encode("hello")],
  ["from a newer version", newer],
])("a file that is %s is explained, and you can start over", async (words, make) => {
  disk.put(await make())
  const { user, onConnect } = show({}, false)
  await user.click(button("Open database…"))
  expect((await screen.findByRole("alert")).textContent).toContain(words)
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  await user.click(button("Create database…"))
  await connected(onConnect)
  expect(screen.queryByRole("alert")).toBeNull()
})

test.each([
  [new DOMException("gone", "NotFoundError"), "can't be found"],
  [new Error("disk full"), "disk full"],
  [new DatabaseOpenError("not_ours"), "isn't an Open Invoice database"],
  [new DatabaseOpenError("upgrade_failed"), "couldn't be updated"],
])("a failure (%s) is explained and leaves the screen usable", async (error, words) => {
  const create = vi.fn(pickedFiles.create).mockRejectedValueOnce(error)
  const { user, onConnect } = show({ create })
  await user.click(button("Create database…"))
  expect((await screen.findByRole("alert")).textContent).toContain(words)
  await user.click(button("Create database…"))
  await connected(onConnect)
})

test("a browser without file access is told why", () => {
  show({ supported: false })
  expect(screen.getByRole("alert").textContent).toContain("can't keep books")
  expect(screen.queryByRole("button")).toBeNull()
})

test("a browser with pickers still uses the picker path", async () => {
  const create = vi.fn(pickedFiles.create)
  const { user, onConnect } = show({ create })
  expect(screen.getByText(/file on your computer/)).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Open a downloaded copy" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Download a copy" })).toBeNull()
  await user.click(button("Create database…"))
  await connected(onConnect)
  expect(create).toHaveBeenCalledOnce()
  expect(disk.read()).toBeTruthy()
})

test("without a picker, create and open need none and books stay in this browser", async () => {
  const stored = fakeStorage()
  const { user, onConnect } = show({ ...opfsBooks }, false)
  expect(screen.getByText(/stay in this browser until you download a copy/)).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Create database…" })).toBeNull()
  await user.click(button("Create database"))
  await connected(onConnect)
  expect(stored.get("books.db")!.length).toBeGreaterThan(0)
  await stores[0].close()
  stores.length = 0
  onConnect.mockClear()
  cleanup()

  const again = show({ ...opfsBooks }, false)
  expect(screen.queryByRole("button", { name: "Open database" })).toBeNull()
  await user.click(await screen.findByRole("button", { name: "Reopen books.db" }))
  await connected(again.onConnect)
})

test("download a copy is offered on the connect screen once books sit in this browser", async () => {
  fakeStorage()
  await (await booksFrom(opfsBooks).create({ name: "Acme" }))!.close()
  const clicks: string[] = []
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:books")
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push(this.download)
  })
  const { user } = show({ ...opfsBooks }, false)
  await user.click(await screen.findByRole("button", { name: "Download a copy" }))
  expect(clicks).toEqual(["books.db"])
})

async function pickCopy(bytes: Uint8Array, name = "copy.db") {
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
  await userEvent.setup({ pointerEventsCheck: 0 }).upload(input, new File([bytes as BlobPart], name))
}

async function namedCopy(name: string) {
  let bytes = new Uint8Array()
  const books = booksFrom({
    supported: true,
    create: async () => ({
      name: "other.db",
      read: async () => bytes,
      write: async (next) => {
        bytes = next.slice()
      },
    }),
    open: async () => null,
    remembered: async () => null,
  })
  await (await books.create({ name }))!.close()
  return bytes
}

test("opening a downloaded copy uses the same checks, and replacing asks first", async () => {
  const stored = fakeStorage()
  const books = booksFrom(opfsBooks)
  await (await books.create({ name: "Acme" }))!.close()
  const original = stored.get("books.db")!.slice()
  const otherBytes = await namedCopy("Other")

  const { user, onConnect } = show({ ...opfsBooks }, false)
  await screen.findByRole("button", { name: "Download a copy" })

  await pickCopy(new TextEncoder().encode("hello"), "bad.db")
  expect((await screen.findByRole("alert")).textContent).toContain("isn't an Open Invoice database")
  expect(stored.get("books.db")).toEqual(original)
  expect(onConnect).not.toHaveBeenCalled()

  await pickCopy(otherBytes)
  expect(await screen.findByRole("heading", { name: "Replace the books in this browser?" })).toBeTruthy()
  expect(stored.get("books.db")).toEqual(original)
  await user.click(button("Keep these books"))
  expect(stored.get("books.db")).toEqual(original)
  expect(onConnect).not.toHaveBeenCalled()

  await pickCopy(otherBytes)
  await user.click(await screen.findByRole("button", { name: "Replace books" }))
  await connected(onConnect)
  expect((await stores[0].query(organizationQuery)).name).toBe("Other")
})

test("creating asks first when another tab made books after this screen opened", async () => {
  const stored = fakeStorage()
  const { user, onConnect } = show({ ...opfsBooks }, false)
  await waitFor(() => expect(button("Create database").hasAttribute("disabled")).toBe(false))
  await (await booksFrom(opfsBooks).create({ name: "Acme" }))!.close()
  const theirs = stored.get("books.db")!.slice()

  await user.click(button("Create database"))
  expect(await screen.findByRole("heading", { name: "Replace the books in this browser?" })).toBeTruthy()
  await user.click(button("Keep these books"))
  expect(stored.get("books.db")).toEqual(theirs)
  expect(onConnect).not.toHaveBeenCalled()
})

test("creating asks first when it can't tell whether there are books", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {})
  fakeStorage()
  const remembered = async () => Promise.reject(new Error("storage is busy"))
  const { user, onConnect } = show({ ...opfsBooks, remembered }, false)
  await user.click(button("Create database"))
  expect(await screen.findByRole("heading", { name: "Replace the books in this browser?" })).toBeTruthy()
  expect(onConnect).not.toHaveBeenCalled()
})
