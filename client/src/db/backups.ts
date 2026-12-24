import { canUseOpfs } from "./opfsFile.ts"

export const KEEP_DAYS = 14

const NAME = /^books-(\d{4}-\d{2}-\d{2})(?:-v(\d+))?\.db$/
const FOLDER = "backups"

export type Backup = {
  name: string
  day: string
  /** Only for the books as they were before an upgrade: their version then. */
  version?: number
}

export type BackupPlace = {
  /** Which books these are: each keeps its copies in a folder of its own. */
  id: string
  directory(): Promise<FileSystemDirectoryHandle | "choose" | "permission">
}

export class BackupError extends Error {
  constructor(message = "The backup couldn't be saved.", options?: ErrorOptions) {
    super(message, options)
    this.name = "BackupError"
  }
}

const pad = (value: number) => String(value).padStart(2, "0")

export function backupDay(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export function backupName(day = backupDay()) {
  return `books-${day}.db`
}

function dayOf(name: string) {
  return NAME.exec(name)?.[1] ?? null
}

// After the day's own copy, which is the later one.
const rank = (backup: Backup) => backup.version ?? Number.MAX_SAFE_INTEGER

function dateOf(day: string) {
  const [year, month, date] = day.split("-").map(Number)
  return new Date(year, month - 1, date)
}

function oldestKept(now: Date) {
  return backupDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - (KEEP_DAYS - 1)))
}

const missing = (error: unknown) => error instanceof DOMException && error.name === "NotFoundError"

/** Where copies can be, the place new ones go first. */
async function parentFolders(place: BackupPlace) {
  const folder = await place.directory()
  const parents = typeof folder === "string" ? [] : [folder]
  // Copies made while the folder couldn't be reached are here.
  if (canUseOpfs()) parents.push(await navigator.storage.getDirectory())
  if (!parents.length) throw new BackupError("Backups can't be kept in this browser.")
  return parents
}

async function folderIn(parent: FileSystemDirectoryHandle, place: BackupPlace, create: boolean) {
  try {
    const backups = await parent.getDirectoryHandle(FOLDER, { create })
    return await backups.getDirectoryHandle(place.id, { create })
  } catch (error) {
    if (!create && missing(error)) return null
    throw error
  }
}

async function existingFolders(place: BackupPlace) {
  const folders: FileSystemDirectoryHandle[] = []
  for (const parent of await parentFolders(place)) {
    const folder = await folderIn(parent, place, false)
    if (folder) folders.push(folder)
  }
  return folders
}

async function writeTo(folder: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) {
  const handle = await folder.getFileHandle(name, { create: true })
  const writable = await handle.createWritable()
  try {
    await writable.write(bytes as Uint8Array<ArrayBuffer>)
    await writable.close()
  } catch (error) {
    await writable.abort().catch(() => {})
    // Not the copy made earlier today, only the empty file this write added.
    const empty = await handle.getFile().then((file) => file.size === 0, () => false)
    if (empty) await folder.removeEntry(name).catch(() => {})
    throw error
  }
}

async function namesIn(folder: FileSystemDirectoryHandle) {
  const names: string[] = []
  for await (const name of folder.keys()) names.push(name)
  return names
}

export async function listBackups(place: BackupPlace): Promise<Backup[]> {
  const found = new Map<string, Backup>()
  for (const folder of await existingFolders(place)) {
    for (const name of await namesIn(folder)) {
      const [, day, version] = NAME.exec(name) ?? []
      if (day) found.set(name, { name, day, ...(version && { version: Number(version) }) })
    }
  }
  return [...found.values()].sort((a, b) =>
    a.day < b.day ? 1 : a.day > b.day ? -1 : rank(b) - rank(a)
  )
}

export async function readBackup(place: BackupPlace, name: string) {
  if (!dayOf(name)) throw new Error("That isn't a backup of these books.")
  const file = await newest(place, name)
  if (!file) throw new Error("That backup isn't here.")
  return new Uint8Array(await file.arrayBuffer())
}

async function newest(place: BackupPlace, name: string) {
  let found: File | null = null
  for (const folder of await existingFolders(place)) {
    try {
      const file = await (await folder.getFileHandle(name)).getFile()
      if (!found || file.lastModified > found.lastModified) found = file
    } catch (error) {
      if (!missing(error)) throw error
    }
  }
  return found
}

/** An empty file is a write that never finished, not a copy. */
export async function hasBackup(place: BackupPlace, day = backupDay()) {
  return ((await newest(place, backupName(day)))?.size ?? 0) > 0
}

async function prune(folder: FileSystemDirectoryHandle, now: Date) {
  const oldest = oldestKept(now)
  for (const name of await namesIn(folder)) {
    const day = dayOf(name)
    if (day && day < oldest) await folder.removeEntry(name)
  }
}

/** Writes today's copy, replacing one already made today, then drops copies older than 14 days. */
export async function writeBackup(place: BackupPlace, bytes: Uint8Array, now = new Date()) {
  const [parent] = await parentFolders(place)
  const folder = (await folderIn(parent, place, true))!
  const name = backupName(backupDay(now))
  await writeTo(folder, name, bytes)
  for (const kept of await existingFolders(place)) await prune(kept, now)
  return name
}

/** Keeps the books as they were before an upgrade. A copy already made today stays. */
export async function keepBeforeUpgrade(
  place: BackupPlace,
  bytes: Uint8Array,
  version: number,
  now = new Date()
) {
  const name = `books-${backupDay(now)}-v${version}.db`
  if (((await newest(place, name))?.size ?? 0) > 0) return
  const [parent] = await parentFolders(place)
  await writeTo((await folderIn(parent, place, true))!, name, bytes)
}

export function dayDate(day: string) {
  return dateOf(day)
}

type BackupStore = {
  backups: {
    make(day?: string): Promise<boolean>
    problem: { get(): string | null }
  }
}

/** CSV import and restore call this just before they run. */
export async function backupBeforeImport(store: BackupStore, day = backupDay()) {
  if (await store.backups.make(day)) return
  throw new BackupError(store.backups.problem.get() ?? "The backup couldn't be saved.")
}
