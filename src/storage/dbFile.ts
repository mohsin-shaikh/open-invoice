export type DbFile = {
  name: string
  read(): Promise<Uint8Array>
  write(bytes: Uint8Array): Promise<void>
  /** Only for a slot's files: keeps it as the one to reopen, once its contents are accepted. */
  remember?(): Promise<void>
  /** Only for a slot's files, where folders can be picked. */
  receipts?: ReceiptFolder
  /** Only in the browser's own storage: whether the browser promised not to clear it. */
  protected?(): Promise<boolean>
}

/** The folder a database file is in, which its receipts go under. */
export type ReceiptFolder = {
  /** The folder, or what `connect` has to do before there is one. Never prompts. */
  directory(): Promise<FileSystemDirectoryHandle | "choose" | "permission">
  /** Only on a click: opens the folder picker or the permission prompt. */
  connect(): Promise<"ready" | "cancelled" | "wrong_folder" | "denied">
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

type Permitted = {
  queryPermission(options: { mode: "readwrite" }): Promise<Permission>
  requestPermission(options: { mode: "readwrite" }): Promise<Permission>
}

type PermittedHandle = FileSystemFileHandle & Permitted
type PermittedFolder = FileSystemDirectoryHandle & Permitted

type Pickers = {
  showOpenFilePicker(options?: PickerOptions): Promise<FileSystemFileHandle[]>
  showSaveFilePicker(options?: PickerOptions): Promise<FileSystemFileHandle>
  showDirectoryPicker(options: {
    mode: "readwrite"
    startIn: FileSystemFileHandle
    id: string
  }): Promise<PermittedFolder>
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

async function allowed(handle: FileSystemHandle) {
  const permitted = handle as FileSystemHandle & Permitted
  if ((await permitted.queryPermission({ mode: "readwrite" })) === "granted") return true
  return (await permitted.requestPermission({ mode: "readwrite" })) === "granted"
}

const slots = {
  books: {
    key: "books",
    pickerId: "books-database",
    suggestedName: "books.db",
    folderKey: "books-folder",
    folderPickerId: "books-folder",
  },
}

export type FileSlot = keyof typeof slots

const optionsFor = (slot?: FileSlot): PickerOptions =>
  slot ? { ...pickerOptions, id: slots[slot].pickerId } : pickerOptions

async function adopt(pick: () => Promise<FileSystemFileHandle>, slot?: FileSlot) {
  try {
    const handle = await pick()
    if (!(await allowed(handle))) return null
    const file = toDbFile(handle)
    if (slot) {
      return {
        ...file,
        receipts: pickers.showDirectoryPicker && folderOf(handle, slot),
        remember: async () => void (await remember(handle, slots[slot].key)),
      }
    }
    await remember(handle, handleKey)
    return file
  } catch (error) {
    if (isCancel(error)) return null
    throw error
  }
}

// A file handle doesn't reveal its folder, so a person picks it, and `resolve` checks the pick.
function folderOf(file: FileSystemFileHandle, slot: FileSlot): ReceiptFolder {
  const { folderKey, folderPickerId } = slots[slot]
  let chosen: PermittedFolder | undefined

  const holds = async (folder: PermittedFolder) => (await folder.resolve(file))?.length === 1

  /** The folder picked before, if it's still the one this file is in. */
  async function known() {
    const folder =
      chosen ??
      ((await handles("readonly", (store) => store.get(folderKey)).catch(() => undefined)) as
        PermittedFolder | undefined)
    // A stale handle rejects; it's as good as none.
    return folder && (await holds(folder).catch(() => false)) ? folder : undefined
  }

  return {
    async directory() {
      const folder = await known()
      if (!folder) return "choose"
      const permission = await folder.queryPermission({ mode: "readwrite" })
      return permission === "granted" ? folder : "permission"
    },
    async connect() {
      let folder = await known()
      if (!folder) {
        try {
          folder = await pickers.showDirectoryPicker!({
            mode: "readwrite",
            startIn: file,
            id: folderPickerId,
          })
        } catch (error) {
          if (isCancel(error)) return "cancelled"
          throw error
        }
        if (!(await holds(folder))) return "wrong_folder"
      }
      if (!(await allowed(folder))) return "denied"
      chosen = folder
      // Not being able to remember it only means asking again next time.
      await remember(folder, folderKey).catch((error: unknown) => console.warn(error))
      return "ready"
    },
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

const remember = (handle: FileSystemHandle, key: string) =>
  handles("readwrite", (store) => store.put(handle, key))
