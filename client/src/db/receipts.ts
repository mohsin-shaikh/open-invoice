import type { ReceiptFolder } from "../storage/dbFile.ts"

export type Receipts = {
  supported: boolean
  status(): Promise<"ready" | "choose" | "permission">
  /** The folder a connected database is in, or what `connect` has to do first. Never prompts. */
  directory(): Promise<FileSystemDirectoryHandle | "choose" | "permission">
  /** On a click: opens the folder picker or the permission prompt. */
  connect(): Promise<"ready" | "cancelled" | "wrong_folder" | "denied">
  /** Resolves to the path to keep. Never overwrites. */
  save(file: File, hint: { date: string; name: string }): Promise<string>
  /** Typed by its checked contents. */
  open(path: string): Promise<Blob>
}

const messages = {
  type: "Receipts must be JPEG, PNG, WebP, HEIC or PDF files, named to match.",
  size: "Receipts can be up to 20 MB.",
  missing: "The receipt isn't in the receipts folder beside the database.",
  folder: "Choose the folder the database is in first.",
  permission: "The browser needs permission to use the receipts folder.",
  failed: "The receipts folder couldn't be read or written.",
}

export class ReceiptError extends Error {
  reason: keyof typeof messages
  constructor(reason: keyof typeof messages, options?: ErrorOptions) {
    super(messages[reason], options)
    this.name = "ReceiptError"
    this.reason = reason
  }
}

const FOLDER = "receipts"
const MAX_BYTES = 20 * 1024 * 1024
const MAX_NAME_BYTES = 100

const startsWith = (bytes: Uint8Array, text: string, at = 0) =>
  [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0))

const formats = [
  {
    type: "image/jpeg",
    extensions: ["jpg", "jpeg"],
    matches: (b: Uint8Array) => startsWith(b, "\xff\xd8\xff"),
  },
  {
    type: "image/png",
    extensions: ["png"],
    matches: (b: Uint8Array) => startsWith(b, "\x89PNG\r\n\x1a\n"),
  },
  {
    type: "image/webp",
    extensions: ["webp"],
    matches: (b: Uint8Array) => startsWith(b, "RIFF") && startsWith(b, "WEBP", 8),
  },
  {
    type: "image/heic",
    extensions: ["heic", "heif"],
    matches: (b: Uint8Array) =>
      startsWith(b, "ftyp", 4) &&
      ["heic", "heix", "heim", "heis", "hevc", "hevx", "mif1", "msf1"].some((brand) =>
        startsWith(b, brand, 8)
      ),
  },
  {
    type: "application/pdf",
    extensions: ["pdf"],
    matches: (b: Uint8Array) => startsWith(b, "%PDF-"),
  },
]

/** The bytes and what they are, if the size, the name's extension and the contents all pass. */
async function check(file: File) {
  if (file.size > MAX_BYTES) throw new ReceiptError("size")
  const extension = /\.([a-z]+)$/i.exec(file.name)?.[1].toLowerCase() ?? ""
  const bytes = new Uint8Array(await file.arrayBuffer())
  const format = formats.find((known) => known.matches(bytes))
  if (!format?.extensions.includes(extension)) throw new ReceiptError("type")
  return { bytes, extension, type: format.type }
}

// Only letters, numbers and a little punctuation: what every system accepts in a file name.
// The date in front keeps it from being hidden or one of Windows' reserved names.
function safeName(name: string) {
  const cleaned = name
    .normalize("NFC")
    .replace(/\p{Cf}/gu, "")
    .replace(/[^\p{L}\p{M}\p{N} _.,&()'+-]+/gu, " ")
    .replace(/\.{2,}/g, ".")
    .replace(/ +/g, " ")
    .replace(/^[. ]+/, "")
  const encoder = new TextEncoder()
  let short = ""
  let length = 0
  for (const char of cleaned) {
    length += encoder.encode(char).length
    if (length > MAX_NAME_BYTES) break
    short += char
  }
  return short.replace(/[. ]+$/, "") || "receipt"
}

const suffix = () =>
  crypto.getRandomValues(new Uint16Array(1))[0].toString(16).padStart(4, "0")

const isNamed = (error: unknown, ...names: string[]) =>
  error instanceof DOMException && names.includes(error.name)

async function reporting<T>(run: () => Promise<T>) {
  try {
    return await run()
  } catch (error) {
    if (error instanceof ReceiptError) throw error
    const reason = isNamed(error, "NotFoundError")
      ? "missing"
      : isNamed(error, "NotAllowedError", "SecurityError")
        ? "permission"
        : "failed"
    throw new ReceiptError(reason, { cause: error })
  }
}

async function exists(folder: FileSystemDirectoryHandle, name: string) {
  try {
    await folder.getFileHandle(name)
    return true
  } catch (error) {
    if (isNamed(error, "NotFoundError")) return false
    // A folder has the name.
    if (isNamed(error, "TypeMismatchError")) return true
    throw error
  }
}

async function write(folder: FileSystemDirectoryHandle, name: string, bytes: Uint8Array) {
  const handle = await folder.getFileHandle(name, { create: true })
  try {
    const writable = await handle.createWritable()
    try {
      await writable.write(bytes as Uint8Array<ArrayBuffer>)
      await writable.close()
    } catch (error) {
      await writable.abort().catch(() => {})
      throw error
    }
  } catch (error) {
    // The empty file this save just made: the only thing the app ever removes here.
    await folder.removeEntry(name).catch(() => {})
    throw error
  }
}

export function receiptsIn(source: ReceiptFolder): Receipts {
  // Names being written, which don't show as existing yet.
  const claimed = new Set<string>()

  async function receiptsFolder(create: boolean) {
    const folder = await source.directory()
    if (folder === "choose") throw new ReceiptError("folder")
    if (folder === "permission") throw new ReceiptError("permission")
    return folder.getDirectoryHandle(FOLDER, { create })
  }

  return {
    supported: true,
    status: () =>
      reporting(async () => {
        const folder = await source.directory()
        return typeof folder === "string" ? folder : "ready"
      }),
    directory: () => reporting(() => source.directory()),
    connect: () => reporting(() => source.connect()),
    save: (file, hint) =>
      reporting(async () => {
        const { bytes, extension } = await check(file)
        const folder = await receiptsFolder(true)
        const date = /^\d{4}-\d{2}-\d{2}$/.test(hint.date) ? hint.date : "undated"
        const stem = `${date} ${safeName(hint.name)}`
        for (let attempt = 0; attempt < 20; attempt++) {
          const name = `${stem} ${suffix()}.${extension}`
          if ((await exists(folder, name)) || claimed.has(name)) continue
          claimed.add(name)
          try {
            await write(folder, name, bytes)
          } finally {
            claimed.delete(name)
          }
          return `${FOLDER}/${name}`
        }
        throw new ReceiptError("failed")
      }),
    open: (path) =>
      reporting(async () => {
        // The path is from a database that may be someone else's: one file, directly in `receipts`.
        const [folderName, name, ...rest] = path.split("/")
        // eslint-disable-next-line no-control-regex
        const plain = name && !/^\.\.?$|[\\:\x00-\x1f]/.test(name)
        if (folderName !== FOLDER || !plain || rest.length) throw new ReceiptError("missing")
        const folder = await receiptsFolder(false)
        const { bytes, type } = await check(await (await folder.getFileHandle(name)).getFile())
        return new Blob([bytes], { type })
      }),
  }
}

const refuse = async (): Promise<never> => {
  throw new ReceiptError("folder")
}

/** For a store whose file has no folder to reach. */
export const noReceipts: Receipts = {
  supported: false,
  status: async () => "choose",
  directory: async () => "choose",
  connect: refuse,
  save: refuse,
  open: refuse,
}
