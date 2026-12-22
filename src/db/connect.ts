import type { Database } from "sql.js"
import {
  canUseFiles,
  createFile,
  openFile,
  rememberedFile,
  type DbFile,
  type RememberedFile,
} from "../storage/dbFile.ts"
import { loadSql } from "../storage/sqlite.ts"
import { createDatabase, exportDatabase, openDatabase } from "./open.ts"
import { transaction } from "./query.ts"
import { receiptsIn } from "./receipts.ts"
import { seed, type Setup } from "./repos/settings.ts"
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
    if (setup) {
      const created = (db = createDatabase(SQL))
      transaction(created, () => seed(created, setup))
      await file.write(exportDatabase(created))
    } else {
      db = openDatabase(SQL, await file.read())
    }
    // Not being able to reopen it later is no reason to refuse it now.
    await file.remember?.().catch((error: unknown) => console.warn(error))
    const receipts = file.receipts && receiptsIn(file.receipts)
    return createStore({ db, file, release, receipts })
  } catch (error) {
    db?.close()
    await release()
    throw error
  }
}

/** Where database files come from. */
export type FileSource = {
  supported: boolean
  create(): Promise<DbFile | null>
  open(): Promise<DbFile | null>
  remembered(): Promise<RememberedFile | null>
}

export const pickedFiles: FileSource = {
  supported: canUseFiles,
  create: () => createFile("books"),
  open: () => openFile("books"),
  remembered: () => rememberedFile("books"),
}

// `create`, `open` and `reopen` resolve to null if the picker or the permission prompt is dismissed,
// and reject with `DatabaseLockedError` or `DatabaseOpenError`.
export function booksFrom(source: FileSource) {
  return {
    supported: source.supported,
    create: (setup: Setup = {}) => connect(source.create, setup),
    open: () => connect(source.open),
    reopen: (remembered: RememberedFile) => connect(() => remembered.reopen()),
    remembered: () => source.remembered(),
  }
}

export type Books = ReturnType<typeof booksFrom>

export const books = booksFrom(pickedFiles)

export const createBooks = (setup: Setup = {}) => books.create(setup)

export const openBooks = () => books.open()

export const reopenBooks = (remembered: RememberedFile) => books.reopen(remembered)

export const rememberedBooks = () => books.remembered()
