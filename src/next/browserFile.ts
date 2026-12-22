import type { FileSource } from "../db/connect.ts"
import type { DbFile } from "../storage/dbFile.ts"

const NAME = "books-dev.db"

/** A file in the browser's own storage, in place of one picked by a person. */
export function browserFiles() {
  let last: DbFile | null = null

  const file = async (create: boolean) => {
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle(NAME, { create })
    last = {
      name: NAME,
      read: async () => new Uint8Array(await (await handle.getFile()).arrayBuffer()),
      async write(bytes) {
        const writable = await handle.createWritable()
        try {
          await writable.write(bytes as Uint8Array<ArrayBuffer>)
          await writable.close()
        } catch (error) {
          await writable.abort()
          throw error
        }
      },
    }
    return last
  }

  const source: FileSource = {
    supported: true,
    create: () => file(true),
    open: () => file(false),
    remembered: async () => {
      try {
        await file(false)
      } catch (error) {
        if (error instanceof DOMException && error.name === "NotFoundError") return null
        throw error
      }
      return { name: NAME, granted: true, reopen: () => file(false) }
    },
  }

  return { source, current: () => last }
}
