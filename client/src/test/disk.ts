import type { DbFile, RememberedFile } from "../db/dbFile"
import { memoryFolder } from "./folder"

const receipts = memoryFolder()

let bytes: Uint8Array | null = null
let remembered = false

const file: DbFile = {
  name: "books.db",
  read: async () => bytes ?? new Uint8Array(),
  write: async (next) => {
    bytes = next.slice()
  },
  receipts: receipts.folder,
  remember: async () => {
    remembered = true
  },
}

export const disk = {
  /** The books file's folder. */
  receipts,
  put(next: Uint8Array | null) {
    bytes = next
    if (next) return
    remembered = false
    receipts.reset()
  },
  read: () => bytes,
}

export const canUseFiles = true
export const createFile = async () => file
export const openFile = async () => file
export const rememberedFile = async (): Promise<RememberedFile | null> =>
  remembered ? { name: file.name, granted: true, reopen: async () => file } : null
