import type { Database } from "sql.js"
import { keepBeforeUpgrade } from "./backups.ts"
import {
  canUseFiles,
  createFile,
  openFile,
  rememberedFile,
  type DbFile,
  type RememberedFile,
} from "./dbFile.ts"
import { canUseOpfs, opfsBooks } from "./opfsFile.ts"
import { loadSql } from "./sqlite.ts"
import { createDatabase, exportDatabase, openDatabase, versionIn } from "./open.ts"
import { row, transaction } from "./query.ts"
import { noReceipts, receiptsIn, type Receipts } from "./receipts.ts"
import { forgetWhatWasTold } from "./repos/cloud.ts"
import { getOrganization, seed, type Setup } from "./repos/settings.ts"
import { createStore, type Store } from "./store.ts"

/** Another tab is editing. */
export class DatabaseLockedError extends Error {
  constructor() {
    super("The database is being edited in another tab. Close it there, then try again.")
    this.name = "DatabaseLockedError"
  }
}

// A file can't be told apart from another across tabs, so there is one lock for the whole app.
const LOCK = "open-invoice:books"

async function lockEditing(): Promise<() => Promise<void>> {
  const locks = globalThis.navigator?.locks
  if (!locks) return async () => {}
  return new Promise((resolve, reject) => {
    const held: Promise<unknown> = locks.request(LOCK, { ifAvailable: true }, (lock) => {
      if (!lock) return reject(new DatabaseLockedError())
      return new Promise<void>((unlock) =>
        resolve(async () => {
          unlock()
          await held
        })
      )
    })
    held.catch(reject)
  })
}

// Opening upgraded the books only in memory, and the next save changes the file.
async function keepOriginal(db: Database, bytes: Uint8Array, receipts: Receipts) {
  const version = versionIn(bytes)
  if (version === row(db, "PRAGMA user_version")!.user_version) return
  try {
    const place = { id: getOrganization(db).id, directory: () => receipts.directory() }
    await keepBeforeUpgrade(place, bytes, version)
  } catch (error) {
    // Refusing to open would lock the person out of their books.
    console.warn(error)
    const why = error instanceof Error ? ` ${error.message}` : ""
    return `The copy of your books from before this update couldn't be saved.${why}`
  }
}

// The lock comes first: a save picker can already clear a file that another tab is editing.
async function connect(pick: () => Promise<DbFile | null>, setup?: Setup): Promise<Store | null> {
  const release = await lockEditing()
  let db: Database | undefined
  try {
    const file = await pick()
    if (!file) {
      await release()
      return null
    }
    const SQL = await loadSql()
    let original: Uint8Array | undefined
    if (setup) {
      const created = (db = createDatabase(SQL))
      transaction(created, () => seed(created, setup))
      await file.write(exportDatabase(created))
    } else {
      original = await file.read()
      db = openDatabase(SQL, original)
    }
    // Not being able to reopen it later is no reason to refuse it now.
    await file.remember?.().catch((error: unknown) => console.warn(error))
    const receipts = file.receipts && receiptsIn(file.receipts)
    const upgradeProblem = original && (await keepOriginal(db, original, receipts ?? noReceipts))
    return createStore({ db, file, release, receipts, upgradeProblem })
  } catch (error) {
    db?.close()
    await release()
    throw error
  }
}

export type FileSource = {
  supported: boolean
  local?: boolean
  create(): Promise<DbFile | null>
  open(): Promise<DbFile | null>
  remembered(): Promise<RememberedFile | null>
  savedCopy?(): Promise<{ name: string; bytes: Uint8Array } | null>
  replaceWith?(bytes: Uint8Array): Promise<DbFile>
}

export const pickedFiles: FileSource = {
  supported: canUseFiles,
  create: () => createFile(),
  open: () => openFile(),
  remembered: () => rememberedFile(),
}

const noFiles: FileSource = {
  supported: false,
  create: async () => null,
  open: async () => null,
  remembered: async () => null,
}

export function filesInThisBrowser(): FileSource {
  if (canUseFiles) return pickedFiles
  if (canUseOpfs()) return opfsBooks
  return noFiles
}

async function checkCopy(bytes: Uint8Array) {
  const SQL = await loadSql()
  openDatabase(SQL, bytes).close()
}

// `create`, `open` and `reopen` resolve to null if the picker or the permission prompt is dismissed,
// and reject with `DatabaseLockedError` or `DatabaseOpenError`.
export function booksFrom(source: FileSource) {
  return {
    supported: source.supported,
    local: source.local === true,
    create: (setup: Setup = {}) => connect(source.create, setup),
    open: () => connect(source.open),
    reopen: (remembered: RememberedFile) => connect(() => remembered.reopen()),
    remembered: () => source.remembered(),
    savedCopy: () => source.savedCopy?.() ?? Promise.resolve(null),
    checkCopy,
    openCopy: source.replaceWith
      ? async (bytes: Uint8Array) => {
          await checkCopy(bytes)
          const store = await connect(() => source.replaceWith!(bytes))
          // A copy can be older than what the server was last told.
          await store?.write((db) => forgetWhatWasTold(db))
          return store
        }
      : undefined,
  }
}

export type Books = ReturnType<typeof booksFrom>

export const books = booksFrom(filesInThisBrowser())

export const createBooks = (setup: Setup = {}) => books.create(setup)

export const openBooks = () => books.open()

export const reopenBooks = (remembered: RememberedFile) => books.reopen(remembered)

export const rememberedBooks = () => books.remembered()
