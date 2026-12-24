import type { DbFile, FileSlot, RememberedFile } from "../db/dbFile"
import { memoryFolder } from "./folder"

const receipts = memoryFolder()

type Disk = { bytes: Uint8Array | null; remembered: boolean; file: DbFile }

function create(name: string, slot?: FileSlot) {
  const entry: Disk = {
    bytes: null,
    remembered: false,
    file: {
      name,
      read: async () => entry.bytes ?? new Uint8Array(),
      write: async (bytes) => {
        entry.bytes = bytes.slice()
      },
      ...(slot && {
        receipts: receipts.folder,
        remember: async () => {
          entry.remembered = true
        },
      }),
    },
  }
  return entry
}

const main = create("invoices.db")
const books = create("books.db", "books")
const at = (slot?: FileSlot) => (slot ? books : main)

export const disk = {
  /** The books file's folder. */
  receipts,
  get bytes() {
    return main.bytes
  },
  put(bytes: Uint8Array | null, slot?: FileSlot) {
    at(slot).bytes = bytes
    if (!bytes) at(slot).remembered = false
    if (!bytes && slot) receipts.reset()
  },
  read: (slot: FileSlot) => at(slot).bytes,
}

export const canUseFiles = true
export const createFile = async (slot?: FileSlot) => at(slot).file
export const openFile = async (slot?: FileSlot) => at(slot).file
export const rememberedFile = async (slot?: FileSlot): Promise<RememberedFile | null> => {
  const { bytes, remembered, file } = at(slot)
  // A file outside the slots counts as remembered as soon as it exists.
  if (!(slot ? remembered : bytes)) return null
  return { name: file.name, granted: true, reopen: async () => file }
}
