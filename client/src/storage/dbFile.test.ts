import { afterEach, expect, test, vi } from "vitest"

// The app's tests replace this module; these are about the real one.
const real = await vi.importActual<typeof import("./dbFile.ts")>("./dbFile.ts")

type Handle = ReturnType<typeof handle>

function handle(name: string, permission = "granted") {
  const self = {
    name,
    permission,
    answer: "granted",
    queryPermission: vi.fn(async () => self.permission),
    requestPermission: vi.fn(async () => (self.permission = self.answer)),
  }
  return self
}

function folder(holds: Handle, path = [holds.name], permission?: string) {
  return Object.assign(handle("folder", permission), {
    resolve: vi.fn(async (file: unknown) => (file === holds ? path : null)),
  })
}

/** jsdom has no IndexedDB: enough of it for one store of handles. */
function fakeIndexedDb() {
  const stored = new Map<string, unknown>()
  const open = () => {
    const request: Record<string, unknown> = {}
    const run = (result: unknown, transaction: Record<string, () => void>) => {
      const got: Record<string, unknown> = { result }
      setTimeout(() => {
        ;(got.onsuccess as () => void)()
        transaction.oncomplete()
      })
      return got
    }
    request.result = {
      close() {},
      transaction() {
        const transaction = {} as Record<string, () => void> & { objectStore: unknown }
        transaction.objectStore = () => ({
          get: (key: string) => run(stored.get(key), transaction),
          put: (value: unknown, key: string) => run(void stored.set(key, value), transaction),
        })
        return transaction
      },
    }
    setTimeout(() => (request.onsuccess as () => void)())
    return request
  }
  vi.stubGlobal("indexedDB", { open })
  return stored
}

function pickers(file: Handle, pick?: () => Promise<unknown>) {
  const showDirectoryPicker = vi.fn(pick)
  Object.assign(window, {
    showOpenFilePicker: async () => [file],
    ...(pick && { showDirectoryPicker }),
  })
  return showDirectoryPicker
}

afterEach(() => {
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, "showOpenFilePicker")
  Reflect.deleteProperty(window, "showDirectoryPicker")
})

const receiptsOf = async () => (await real.openFile("books"))!.receipts!

test("only the books slot's files have a folder, and only with a folder picker", async () => {
  fakeIndexedDb()
  pickers(handle("books.db"))
  expect((await real.openFile("books"))!.receipts).toBeUndefined()
  pickers(handle("books.db"), async () => null)
  expect((await real.openFile("books"))!.receipts).toBeDefined()
  expect((await real.openFile())!).not.toHaveProperty("receipts")
})

test("picks the folder from the file, checks it and remembers it", async () => {
  const stored = fakeIndexedDb()
  const file = handle("books.db")
  const right = folder(file)
  const picker = pickers(file, async () => right)
  const receipts = await receiptsOf()
  expect(await receipts.directory()).toBe("choose")
  expect(picker).not.toHaveBeenCalled()
  expect(await receipts.connect()).toBe("ready")
  expect(picker).toHaveBeenCalledWith({ mode: "readwrite", startIn: file, id: "books-folder" })
  expect(await receipts.directory()).toBe(right)
  expect(stored.get("books-folder")).toBe(right)
})

test.each([
  ["above it", (file: Handle) => folder(file, ["sub", file.name])],
  ["elsewhere", () => folder(handle("other.db"))],
])("refuses a folder %s", async (_, make) => {
  const stored = fakeIndexedDb()
  const file = handle("books.db")
  pickers(file, async () => make(file))
  const receipts = await receiptsOf()
  expect(await receipts.connect()).toBe("wrong_folder")
  expect(await receipts.directory()).toBe("choose")
  expect(stored.has("books-folder")).toBe(false)
})

test("a remembered folder needing permission is asked for again, without the picker", async () => {
  const stored = fakeIndexedDb()
  const file = handle("books.db")
  const remembered = folder(file, [file.name], "prompt")
  stored.set("books-folder", remembered)
  const picker = pickers(file, async () => null)
  const receipts = await receiptsOf()
  expect(await receipts.directory()).toBe("permission")
  expect(remembered.requestPermission).not.toHaveBeenCalled()
  remembered.answer = "denied"
  expect(await receipts.connect()).toBe("denied")
  remembered.answer = "granted"
  expect(await receipts.connect()).toBe("ready")
  expect(await receipts.directory()).toBe(remembered)
  expect(picker).not.toHaveBeenCalled()
})

test("a remembered folder of another database isn't used", async () => {
  const stored = fakeIndexedDb()
  const file = handle("books.db")
  stored.set("books-folder", folder(handle("other.db")))
  const right = folder(file)
  const picker = pickers(file, async () => right)
  const receipts = await receiptsOf()
  expect(await receipts.directory()).toBe("choose")
  expect(await receipts.connect()).toBe("ready")
  expect(picker).toHaveBeenCalledOnce()
})

test("a dismissed picker is cancelled, and other failures aren't hidden", async () => {
  fakeIndexedDb()
  let name = "AbortError"
  pickers(handle("books.db"), async () => {
    throw new DOMException(name, name)
  })
  const receipts = await receiptsOf()
  expect(await receipts.connect()).toBe("cancelled")
  name = "SecurityError"
  await expect(receipts.connect()).rejects.toThrow("SecurityError")
})
