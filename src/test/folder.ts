import { receiptsIn } from "../db/receipts"
import { createStore } from "../db/store"
import { newDatabase } from "../db/testing"
import type { ReceiptFolder } from "../storage/dbFile"

type Entries = Map<string, Uint8Array<ArrayBuffer> | Entries>

const written = new WeakMap<Uint8Array, number>()

const notFound = () => new DOMException("NotFoundError", "NotFoundError")
const mismatch = () => new DOMException("Wrong kind", "TypeMismatchError")

function directory(entries: Entries, failure: () => DOMException | null) {
  const handle = {
    async getDirectoryHandle(name: string, { create = false } = {}) {
      let entry = entries.get(name)
      if (!entry) {
        if (!create) throw notFound()
        entries.set(name, (entry = new Map()))
      }
      if (!(entry instanceof Map)) throw mismatch()
      return directory(entry, failure)
    },
    async getFileHandle(name: string, { create = false } = {}) {
      if (!entries.has(name)) {
        if (!create) throw notFound()
        entries.set(name, new Uint8Array())
      }
      if (entries.get(name) instanceof Map) throw mismatch()
      return {
        getFile: async () => {
          const bytes = entries.get(name) as Uint8Array<ArrayBuffer>
          return new File([bytes], name, { lastModified: written.get(bytes) ?? 0 })
        },
        async createWritable() {
          let next = new Uint8Array()
          return {
            async write(bytes: Uint8Array) {
              const error = failure()
              if (error) throw error
              next = new Uint8Array(bytes)
            },
            close: async () => {
              written.set(next, Date.now())
              entries.set(name, next)
            },
            abort: async () => {},
          }
        },
      }
    },
    removeEntry: async (name: string) => void entries.delete(name),
    async *keys() {
      yield* entries.keys()
    },
    async *values() {
      for (const [name, entry] of entries) {
        yield entry instanceof Map
          ? directory(entry, failure)
          : ((await handle.getFileHandle(name)) as unknown as FileSystemFileHandle)
      }
    },
    async *entries() {
      for (const name of entries.keys()) {
        const value =
          entries.get(name) instanceof Map
            ? directory(entries.get(name) as Entries, failure)
            : ((await handle.getFileHandle(name)) as unknown as FileSystemFileHandle)
        yield [name, value] as [string, FileSystemHandle]
      }
    },
  }
  return handle as unknown as FileSystemDirectoryHandle
}

export type MemoryFolder = {
  /** What `status()` finds. */
  access: "ready" | "choose" | "permission"
  /** What `connect()` comes to; "ready" also changes `access`. */
  answer: Awaited<ReturnType<ReceiptFolder["connect"]>>
  /** Writes fail, as on a full disk. */
  failWrites: boolean | DOMException
  /** The files in `receipts`, by name. */
  files(): Entries
  /** Puts a file in `receipts` as if someone else had. */
  put(name: string, bytes: Uint8Array): void
  reset(): void
  root: Entries
  folder: ReceiptFolder
}

/** The folder a database is in, kept in memory. Set `access`, `answer` and `failWrites` as needed. */
export function memoryFolder(): MemoryFolder {
  const root: Entries = new Map()
  const receipts = () => root.get("receipts") as Entries | undefined

  const memory: MemoryFolder = {
    access: "choose",
    answer: "ready",
    failWrites: false,
    files: () => receipts() ?? new Map(),
    put(name, bytes) {
      if (!receipts()) root.set("receipts", new Map())
      receipts()!.set(name, new Uint8Array(bytes))
    },
    reset() {
      root.clear()
      memory.access = "choose"
      memory.answer = "ready"
      memory.failWrites = false
    },
    root,
    folder: {
      async directory() {
        if (memory.access !== "ready") return memory.access
        return directory(root, () =>
          memory.failWrites === true
            ? new DOMException("Disk full", "QuotaExceededError")
            : memory.failWrites || null
        )
      },
      async connect() {
        if (memory.answer === "ready") memory.access = "ready"
        return memory.answer
      },
    },
  }
  return memory
}

/** A store over a new database, with receipts in a folder kept in memory. */
export async function storeWithReceipts(memory = memoryFolder()) {
  const file = { name: "books.db", write: async () => {} }
  const store = createStore({ db: await newDatabase(), file, receipts: receiptsIn(memory.folder) })
  return { store, memory }
}
