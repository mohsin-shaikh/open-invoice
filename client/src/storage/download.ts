// Safari can start reading the blob some time after the click.
const KEEP_MS = 10_000

export function downloadBytes(name: string, bytes: Uint8Array) {
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.sqlite3" })
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL?.(url), KEEP_MS)
}
