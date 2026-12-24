import type { Database } from "sql.js"
import { listInvoices, openInvoiceDb, putInvoice } from "./db"
import type { DbFile } from "./dbFile"
import { forgetLocalDraft, takeLocalDraft } from "../invoices/invoice"
import { loadSql } from "./sqlite"

export type Connection = { db: Database; file: DbFile }

export async function connect(
  pick: () => Promise<DbFile | null>,
  { fresh = false } = {},
): Promise<Connection | null> {
  const file = await pick()
  if (!file) return null
  // A save picker can hand back an existing file, which a new database replaces.
  const [SQL, bytes] = await Promise.all([loadSql(), fresh ? undefined : file.read()])
  const db = openInvoiceDb(SQL, bytes)
  try {
    const draft = takeLocalDraft()
    if (fresh || !listInvoices(db).length) {
      if (draft) putInvoice(db, draft)
      await file.write(db.export())
      if (draft) forgetLocalDraft()
    }
  } catch (error) {
    db.close()
    throw error
  }
  return { db, file }
}

export type SaveStatus = "saved" | "saving" | "failed"

export function createWriter(
  { db, file }: Connection,
  onStatus: (status: SaveStatus, error?: unknown) => void,
) {
  let writing = 0
  let queue = Promise.resolve(true)

  return {
    write() {
      const bytes = db.export()
      writing++
      onStatus("saving")
      queue = queue
        .then(() => file.write(bytes))
        .then(
          () => {
            onStatus("saved")
            return true
          },
          (error) => {
            onStatus("failed", error)
            return false
          },
        )
        .finally(() => writing--)
      return queue
    },
    idle: () => queue,
    get busy() {
      return writing > 0
    },
  }
}
