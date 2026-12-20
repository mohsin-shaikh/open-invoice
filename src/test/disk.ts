import type { DbFile, RememberedFile } from "../storage/dbFile"

let stored: Uint8Array | null = null

export const disk = {
  get bytes() {
    return stored
  },
  put(bytes: Uint8Array | null) {
    stored = bytes
  },
}

const file: DbFile = {
  name: "invoices.db",
  read: async () => stored ?? new Uint8Array(),
  write: async (bytes) => {
    stored = bytes.slice()
  },
}

export const canUseFiles = true
export const createFile = async () => file
export const openFile = async () => file
export const rememberedFile = async (): Promise<RememberedFile | null> =>
  stored && { name: file.name, granted: true, reopen: async () => file }
