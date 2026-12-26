import type { Database } from "sql.js"
import {
  backupDay,
  dayDate,
  hasBackup,
  listBackups,
  readBackup,
  writeBackup,
  type Backup,
} from "./backups.ts"
import { loadSql } from "./sqlite.ts"
import { exportDatabase, openDatabase } from "./open.ts"
import { row, rows, transaction } from "./query.ts"
import { noReceipts, type Receipts } from "./receipts.ts"
import { forgetWhatWasTold } from "./repos/cloud.ts"
import { getOrganization } from "./repos/settings.ts"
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
  | "cloud"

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
  cloud_documents: "cloud",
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
  /** Only for books in the browser's own storage: whether the browser promised not to clear it. */
  protected?(): Promise<boolean>
  query<T>(query: Query<T>): Promise<T>
  /** Resolves once committed in memory; `flush` waits for the file. */
  write<T>(run: (db: Database, actor: string) => T): Promise<T>
  subscribe(areas: readonly Area[], listener: () => void): () => void
  saveStatus: { get(): SaveStatus; subscribe(listener: () => void): () => void }
  flush(): Promise<boolean>
  /** False, leaving the store open, if the file couldn't be saved. */
  close(): Promise<boolean>
  backups: {
    list(): Promise<Backup[]>
    read(name: string): Promise<Uint8Array>
    /** A full copy of the current books. CSV import and restore call this first. */
    make(day?: string): Promise<boolean>
    restore(name: string): Promise<void>
    problem: { get(): string | null; subscribe(listener: () => void): () => void }
  }
}

type Options = {
  db: Database
  file: {
    name: string
    write(bytes: Uint8Array): Promise<void>
    protected?(): Promise<boolean>
  }
  release?: () => void | Promise<void>
  actor?: string
  receipts?: Receipts
  /** Said as a backup problem for as long as the store is open: later backups don't undo it. */
  upgradeProblem?: string
}

const count = (db: Database, sql: string) => Number(row(db, sql)!.n)

export function createStore(options: Options): Store {
  const { file, release, actor = "local", receipts = noReceipts, upgradeProblem } = options
  let db = options.db
  const writer = createWriter(
    (bytes) => file.write(bytes),
    () => exportDatabase(db)
  )
  const subscribers = new Set<{ areas: readonly Area[]; listener: () => void }>()
  let writing = false
  let closed = false
  let closing: Promise<boolean> | null = null
  // The id is in the file, so it stays with these books wherever the file goes.
  const place = { id: getOrganization(db).id, directory: () => receipts.directory() }
  let restoring: Promise<void> | null = null
  let backupProblem: string | null = null
  const backupListeners = new Set<() => void>()
  let backedUpDay: string | null = null
  let backingUp: Promise<boolean> | null = null
  let backupTicket: object | null = null

  const warn = (event: BeforeUnloadEvent) => {
    if (writer.status.get() !== "saved") event.preventDefault()
  }
  globalThis.window?.addEventListener("beforeunload", warn)

  function open() {
    if (closed) throw new Error("The database is closed")
  }

  function setBackupProblem(next: string | null) {
    if (next === backupProblem) return
    backupProblem = next
    for (const listener of backupListeners) listener()
  }

  function tellEveryone() {
    for (const subscriber of subscribers) {
      try {
        subscriber.listener()
      } catch (error) {
        console.error(error)
      }
    }
  }

  /** `daily` leaves a copy already made today alone: it may be from just before an import. */
  async function makeBackup(day = backupDay(), daily = false) {
    open()
    const previous = backingUp
    const ticket = {}
    backupTicket = ticket
    const run = (async () => {
      if (previous) await previous
      try {
        if (daily && (await hasBackup(place, day))) {
          backedUpDay = day
          return true
        }
        await writer.flush()
        await writeBackup(place, exportDatabase(db), dayDate(day))
        backedUpDay = backupDay()
        setBackupProblem(null)
        return true
      } catch (error) {
        console.warn(error)
        setBackupProblem(error instanceof Error ? error.message : "The backup couldn't be saved.")
        return false
      } finally {
        if (backupTicket === ticket) {
          backingUp = null
          backupTicket = null
        }
        for (const listener of backupListeners) listener()
      }
    })()
    backingUp = run
    return run
  }

  async function maybeDailyBackup() {
    if (closed || writer.status.get() !== "saved") return
    if (backedUpDay === backupDay()) return
    await makeBackup(backupDay(), true)
  }

  const stopDaily = writer.status.subscribe(() => void maybeDailyBackup())

  function commit<T>(run: (db: Database, actor: string) => T) {
    open()
    if (restoring) throw new Error("The books are being restored. Try again in a moment.")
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

  async function restore(name: string) {
    const bytes = await readBackup(place, name)
    const next = openDatabase(await loadSql(), bytes)
    const previous = db
    try {
      if (getOrganization(next).id !== place.id) throw new Error("That backup is of other books.")
      if (!(await makeBackup())) throw new Error(backupProblem ?? "The backup couldn't be saved.")
      // The server may have been told something newer than the backup says, so it's all told again.
      transaction(next, () => forgetWhatWasTold(next))
      // Through the writer, so an earlier save can't finish later and put the old books back.
      db = next
      writer.schedule()
      if (!(await writer.flush())) {
        throw new Error("The restored books couldn't be saved, so the books are as they were.")
      }
    } catch (error) {
      db = previous
      next.close()
      tellEveryone()
      throw error
    }
    previous.close()
    tellEveryone()
  }

  async function shut() {
    do {
      await restoring?.catch(() => {})
      if (!(await writer.flush())) return false
      await backingUp
    } while (writer.pending() || backingUp || restoring)
    closed = true
    stopDaily()
    globalThis.window?.removeEventListener("beforeunload", warn)
    subscribers.clear()
    backupListeners.clear()
    db.close()
    await release?.()
    return true
  }

  return {
    fileName: file.name,
    receipts,
    protected: file.protected,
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
    backups: {
      list: () => listBackups(place),
      read: (name) => readBackup(place, name),
      make: (day) => makeBackup(day),
      async restore(name) {
        open()
        if (restoring) throw new Error("The books are already being restored.")
        restoring = restore(name)
        try {
          await restoring
        } finally {
          restoring = null
        }
      },
      problem: {
        get: () => backupProblem ?? upgradeProblem ?? null,
        subscribe(listener) {
          backupListeners.add(listener)
          return () => void backupListeners.delete(listener)
        },
      },
    },
  }
}
