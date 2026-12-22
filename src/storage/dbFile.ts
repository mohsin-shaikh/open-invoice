export type DbFile = {
  name: string
  read(): Promise<Uint8Array>
  write(bytes: Uint8Array): Promise<void>
  /** Only for a slot's files: keeps it as the one to reopen, once its contents are accepted. */
  remember?(): Promise<void>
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

const slots = {
  books: { key: "books", pickerId: "books-database", suggestedName: "books.db" },
}

export type FileSlot = keyof typeof slots

const optionsFor = (slot?: FileSlot): PickerOptions =>
  slot ? { ...pickerOptions, id: slots[slot].pickerId } : pickerOptions

async function adopt(pick: () => Promise<FileSystemFileHandle>, slot?: FileSlot) {
  try {
    const handle = await pick()
    if (!(await allowed(handle))) return null
    const file = toDbFile(handle)
    if (slot) return { ...file, remember: async () => void (await remember(handle, slots[slot].key)) }
    await remember(handle, handleKey)
    return file
  } catch (error) {
    if (isCancel(error)) return null
    throw error
  }
}

export const createFile = (slot?: FileSlot) =>
  adopt(
    () =>
      pickers.showSaveFilePicker!({
        ...optionsFor(slot),
        suggestedName: slot ? slots[slot].suggestedName : "invoices.db",
      }),
    slot
  )

export const openFile = (slot?: FileSlot) =>
  adopt(async () => (await pickers.showOpenFilePicker!(optionsFor(slot)))[0], slot)

export async function rememberedFile(slot?: FileSlot): Promise<RememberedFile | null> {
  if (!canUseFiles) return null
  const key = slot ? slots[slot].key : handleKey
  const handle = (await handles("readonly", (store) => store.get(key))) as
    PermittedHandle | undefined
  if (!handle) return null
  return {
    name: handle.name,
    granted: (await handle.queryPermission({ mode: "readwrite" })) === "granted",
    reopen: () => adopt(async () => handle, slot),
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

const remember = (handle: FileSystemFileHandle, key: string) =>
  handles("readwrite", (store) => store.put(handle, key))
