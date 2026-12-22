import type { Database } from "sql.js"
import { exportDatabase } from "./open.ts"
import { row, rows, transaction } from "./query.ts"
import { noReceipts, type Receipts } from "./receipts.ts"
import { createWriter, type SaveStatus } from "./writer.ts"

export type { SaveStatus }

export type Area =
  | "settings"
  | "parties"
  | "items"
  | "taxes"
  | "documents"
  | "payments"
  | "work"
  | "expenses"
  | "stock"
  | "schedules"
  | "events"

export const TABLE_AREAS: Readonly<Record<string, Area>> = {
  organizations: "settings",
  settings: "settings",
  images: "settings",
  number_sequences: "settings",
  parties: "parties",
  contacts: "parties",
  addresses: "parties",
  exemptions: "parties",
  items: "items",
  item_prices: "items",
  tax_rates: "taxes",
  tax_groups: "taxes",
  tax_group_rates: "taxes",
  documents: "documents",
  document_lines: "documents",
  line_taxes: "documents",
  payments: "payments",
  payment_allocations: "payments",
  projects: "work",
  time_entries: "work",
  expenses: "expenses",
  expense_categories: "expenses",
  stock_movements: "stock",
  schedules: "schedules",
  schedule_lines: "schedules",
  events: "events",
}

export type Query<T> = {
  /** Names the read and its parameters: two queries with one key must read the same thing. */
  key: string
  areas: readonly Area[]
  read: (db: Database) => T
  /** The result depends on today's date, so hooks read it again when the day changes. */
  daily?: boolean
}

export type Store = {
  fileName: string
  receipts: Receipts
  query<T>(query: Query<T>): Promise<T>
  /** Resolves once committed in memory; `flush` waits for the file. */
  write<T>(run: (db: Database, actor: string) => T): Promise<T>
  subscribe(areas: readonly Area[], listener: () => void): () => void
  saveStatus: { get(): SaveStatus; subscribe(listener: () => void): () => void }
  flush(): Promise<boolean>
  /** False, leaving the store open, if the file couldn't be saved. */
  close(): Promise<boolean>
}

type Options = {
  db: Database
  file: { name: string; write(bytes: Uint8Array): Promise<void> }
  release?: () => void | Promise<void>
  actor?: string
  receipts?: Receipts
}

const count = (db: Database, sql: string) => Number(row(db, sql)!.n)

export function createStore(options: Options): Store {
  const { db, file, release, actor = "local", receipts = noReceipts } = options
  const writer = createWriter(
    (bytes) => file.write(bytes),
    () => exportDatabase(db)
  )
  const subscribers = new Set<{ areas: readonly Area[]; listener: () => void }>()
  let writing = false
  let closed = false
  let closing: Promise<boolean> | null = null

  const warn = (event: BeforeUnloadEvent) => {
    if (writer.status.get() !== "saved") event.preventDefault()
  }
  globalThis.window?.addEventListener("beforeunload", warn)

  function open() {
    if (closed) throw new Error("The database is closed")
  }

  function commit<T>(run: (db: Database, actor: string) => T) {
    open()
    if (writing) throw new Error("A write can't start inside another write")
    const seq = count(db, "SELECT coalesce(max(seq), 0) AS n FROM changes")
    const before = count(db, "SELECT total_changes() AS n")
    let result: T
    writing = true
    try {
      result = transaction(db, () => {
        const value = run(db, actor)
        if (typeof (value as { then?: unknown } | null | undefined)?.then === "function") {
          throw new Error("A write must be synchronous")
        }
        return value
      })
    } finally {
      writing = false
    }
    if (count(db, "SELECT total_changes() AS n") === before) return result

    const areas = new Set(
      rows<{ table_name: string }>(db, "SELECT DISTINCT table_name FROM changes WHERE seq > ?", [seq])
        .map(({ table_name }) => TABLE_AREAS[table_name])
    )
    writer.schedule()
    for (const subscriber of subscribers) {
      if (!subscriber.areas.some((area) => areas.has(area))) continue
      // The write is committed, so a listener's failure mustn't reject it.
      try {
        subscriber.listener()
      } catch (error) {
        console.error(error)
      }
    }
    return result
  }

  async function shut() {
    do {
      if (!(await writer.flush())) return false
    } while (writer.pending())
    closed = true
    globalThis.window?.removeEventListener("beforeunload", warn)
    subscribers.clear()
    db.close()
    await release?.()
    return true
  }

  return {
    fileName: file.name,
    receipts,
    query: (query) =>
      new Promise((resolve) => {
        open()
        resolve(query.read(db))
      }),
    // The executor runs now, so a `flush` called right after already covers this write.
    write: (run) => new Promise((resolve) => resolve(commit(run))),
    subscribe(areas, listener) {
      const subscriber = { areas, listener }
      subscribers.add(subscriber)
      return () => void subscribers.delete(subscriber)
    },
    saveStatus: writer.status,
    flush: () => writer.flush(),
    close() {
      closing ??= shut().then((done) => {
        if (!done) closing = null
        return done
      })
      return closing
    },
  }
}
