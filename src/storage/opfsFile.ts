import type { DbFile } from "./dbFile.ts"

const NAME = "books.db"

// Safari before 26 has the folder but no `createWritable`, so nothing could be saved in it.
export const canUseOpfs = () =>
  typeof navigator.storage?.getDirectory === "function" &&
  typeof globalThis.FileSystemFileHandle?.prototype?.createWritable === "function"

const isProtected = async () => (await navigator.storage.persisted?.()) ?? false

// Not waited for: a browser may ask the person, and the books work either way.
function askToProtect() {
  void navigator.storage.persist?.().catch((error: unknown) => console.warn(error))
}

const receipts: DbFile["receipts"] = {
  directory: () => navigator.storage.getDirectory(),
  connect: async () => "ready",
}

async function handle(create: boolean) {
  const root = await navigator.storage.getDirectory()
  return root.getFileHandle(NAME, { create })
}

async function bytesOf(file: FileSystemFileHandle) {
  return new Uint8Array(await (await file.getFile()).arrayBuffer())
}

async function writeTo(file: FileSystemFileHandle, bytes: Uint8Array) {
  const writable = await file.createWritable()
  try {
    await writable.write(bytes as Uint8Array<ArrayBuffer>)
    await writable.close()
  } catch (error) {
    await writable.abort()
    throw error
  }
}

function toDbFile(file: FileSystemFileHandle): DbFile {
  askToProtect()
  return {
    name: NAME,
    receipts,
    protected: isProtected,
    read: () => bytesOf(file),
    write: (bytes) => writeTo(file, bytes),
  }
}

async function booksFile(create: boolean) {
  return toDbFile(await handle(create))
}

async function exists() {
  try {
    // An empty file is a creation that never finished.
    return (await (await handle(false)).getFile()).size > 0
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotFoundError") return false
    throw error
  }
}

export const opfsBooks = {
  supported: true,
  local: true,
  create: () => booksFile(true),
  open: () => booksFile(false),
  remembered: async () => {
    if (!(await exists())) return null
    return { name: NAME, granted: true, reopen: () => booksFile(false) }
  },
  savedCopy: async () => {
    if (!(await exists())) return null
    const file = await handle(false)
    return { name: NAME, bytes: await bytesOf(file) }
  },
  replaceWith: async (bytes: Uint8Array) => {
    const file = await handle(true)
    await writeTo(file, bytes)
    return toDbFile(file)
  },
}
