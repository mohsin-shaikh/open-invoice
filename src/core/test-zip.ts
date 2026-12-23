// Reads back an archive written by zip.ts, going by its central directory.
import { crc32 } from "./zip"

export function readZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const check = (ok: boolean, what: string) => {
    if (!ok) throw new Error(`Bad ZIP: ${what}`)
  }
  const text = (at: number, length: number) =>
    new TextDecoder().decode(bytes.subarray(at, at + length))

  const end = bytes.length - 22
  check(u32(end) === 0x06054b50, "end record")
  const count = u16(end + 10)
  let at = u32(end + 16)
  check(at + u32(end + 12) === end, "directory size")

  const files = Array.from({ length: count }, () => {
    check(u32(at) === 0x02014b50, "directory header")
    const size = u32(at + 24)
    const nameLength = u16(at + 28)
    const local = u32(at + 42)
    const name = text(at + 46, nameLength)
    check(u32(local) === 0x04034b50, "local header")
    check(u16(local + 6) === 0x0800 && u16(at + 8) === 0x0800, "UTF-8 flag")
    check(u16(local + 8) === 0 && u32(local + 18) === size && u32(local + 22) === size, "sizes")
    check(text(local + 30, u16(local + 26)) === name, "local name")
    const start = local + 30 + u16(local + 26) + u16(local + 28)
    const data = bytes.slice(start, start + size)
    check(crc32(data) === u32(at + 16) && crc32(data) === u32(local + 14), "CRC")
    const date = u16(at + 14)
    at += 46 + nameLength
    return { name, bytes: data, date }
  })
  check(at === end, "directory end")
  return files
}
