// A ZIP with its files stored as they are: enough to hand over a folder of CSVs.

export type ZipFile = { name: string; bytes: Uint8Array }

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let value = n
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
  return value >>> 0
})

export function crc32(bytes: Uint8Array) {
  let crc = 0xffffffff
  for (const byte of bytes) crc = TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8)
  return (crc ^ 0xffffffff) >>> 0
}

/** Little-endian fields, each [bytes wide, value]. */
function record(...fields: [2 | 4, number][]) {
  const out = new Uint8Array(fields.reduce((size, [width]) => size + width, 0))
  const view = new DataView(out.buffer)
  let at = 0
  for (const [width, value] of fields) {
    if (width === 2) view.setUint16(at, value, true)
    else view.setUint32(at, value, true)
    at += width
  }
  return out
}

/** `at` is when the files are dated, in local time as DOS has it. */
export function zip(files: ZipFile[], at = new Date()) {
  const time = (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >> 1)
  const date = ((at.getFullYear() - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate()
  const locals: Uint8Array[] = []
  const directory: Uint8Array[] = []
  let offset = 0
  for (const { name, bytes } of files) {
    const encoded = new TextEncoder().encode(name)
    // Version needed, the UTF-8 name flag, stored, time, date, CRC, both sizes, name and extra lengths.
    const shared: [2 | 4, number][] = [
      [2, 20], [2, 0x0800], [2, 0], [2, time], [2, date], [4, crc32(bytes)],
      [4, bytes.length], [4, bytes.length], [2, encoded.length], [2, 0],
    ]
    const local = record([4, 0x04034b50], ...shared)
    locals.push(local, encoded, bytes)
    // Made by, then comment length, disk, two kinds of attributes and where the file starts.
    directory.push(
      record([4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]),
      encoded,
    )
    offset += local.length + encoded.length + bytes.length
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0)
  const end = record(
    [4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length],
    [4, size], [4, offset], [2, 0],
  )
  const parts = [...locals, ...directory, end]
  const out = new Uint8Array(offset + size + end.length)
  let position = 0
  for (const part of parts) {
    out.set(part, position)
    position += part.length
  }
  return out
}
