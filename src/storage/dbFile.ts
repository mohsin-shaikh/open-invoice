export type DbFile = {
  name: string
  read(): Promise<Uint8Array>
  write(bytes: Uint8Array): Promise<void>
}

export type RememberedFile = {
  name: string
  granted: boolean
  reopen(): Promise<DbFile | null>
}

type PickerOptions = {
  id?: string
  suggestedName?: string
  types?: { description: string; accept: Record<string, string[]> }[]
}

type Permission = "granted" | "denied" | "prompt"

type PermittedHandle = FileSystemFileHandle & {
  queryPermission(options: { mode: "readwrite" }): Promise<Permission>
  requestPermission(options: { mode: "readwrite" }): Promise<Permission>
}

type Pickers = {
  showOpenFilePicker(options?: PickerOptions): Promise<FileSystemFileHandle[]>
  showSaveFilePicker(options?: PickerOptions): Promise<FileSystemFileHandle>
}

const pickers = window as unknown as Partial<Pickers>

export const canUseFiles =
  typeof pickers.showOpenFilePicker === "function" &&
  typeof pickers.showSaveFilePicker === "function"

const pickerOptions: PickerOptions = {
  id: "invoice-database",
  types: [
    {
      description: "Invoice database",
      accept: { "application/vnd.sqlite3": [".db", ".sqlite", ".sqlite3"] },
    },
  ],
}

function toDbFile(handle: FileSystemFileHandle): DbFile {
  return {
    name: handle.name,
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
}

const isCancel = (error: unknown) => error instanceof DOMException && error.name === "AbortError"

async function allowed(handle: FileSystemFileHandle) {
  const permitted = handle as PermittedHandle
  if ((await permitted.queryPermission({ mode: "readwrite" })) === "granted") return true
  return (await permitted.requestPermission({ mode: "readwrite" })) === "granted"
}

async function adopt(pick: () => Promise<FileSystemFileHandle>) {
  try {
    const handle = await pick()
    if (!(await allowed(handle))) return null
    await remember(handle)
    return toDbFile(handle)
  } catch (error) {
    if (isCancel(error)) return null
    throw error
  }
}

export const createFile = () =>
  adopt(() => pickers.showSaveFilePicker!({ ...pickerOptions, suggestedName: "invoices.db" }))

export const openFile = () =>
  adopt(async () => (await pickers.showOpenFilePicker!(pickerOptions))[0])

export async function rememberedFile(): Promise<RememberedFile | null> {
  if (!canUseFiles) return null
  const handle = (await handles("readonly", (store) => store.get(handleKey))) as
    PermittedHandle | undefined
  if (!handle) return null
  return {
    name: handle.name,
    granted: (await handle.queryPermission({ mode: "readwrite" })) === "granted",
    reopen: () => adopt(async () => handle),
  }
}

// File handles survive a reload only in IndexedDB; localStorage can't hold them.
const handleKey = "database"

function handles<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    const open = indexedDB.open("invoice-builder", 1)
    open.onupgradeneeded = () => open.result.createObjectStore("handles")
    open.onerror = () => reject(open.error)
    open.onsuccess = () => {
      const transaction = open.result.transaction("handles", mode)
      const request = run(transaction.objectStore("handles"))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
      transaction.oncomplete = () => open.result.close()
    }
  })
}

const remember = (handle: FileSystemFileHandle) =>
  handles("readwrite", (store) => store.put(handle, handleKey))
