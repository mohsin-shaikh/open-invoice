import { expect, test } from "vitest"
import { readZip } from "./test-zip"
import { crc32, zip } from "./zip"

const bytes = (text: string) => new TextEncoder().encode(text)

test("CRC-32 of the known check value", () => {
  expect(crc32(bytes("123456789")).toString(16)).toBe("cbf43926")
  expect(crc32(new Uint8Array())).toBe(0)
})

test("an archive reads back, with a name that isn't ASCII and an empty file", () => {
  const files = [
    { name: "documents.csv", bytes: bytes("a,b\r\n1,2") },
    { name: "Müller & 株.csv", bytes: bytes("é") },
    { name: "empty.csv", bytes: new Uint8Array() },
  ]
  const read = readZip(zip(files, new Date(2026, 2, 9, 13, 30, 10)))
  // As plain arrays: the encoder's and the archive's can come from different realms here.
  const plain = (list: typeof files) => list.map(({ name, bytes }) => [name, [...bytes]])
  expect(plain(read)).toEqual(plain(files))
  expect(read[0].date).toBe((46 << 9) | (3 << 5) | 9)
})

test("an archive of nothing is just its end record", () => {
  const empty = zip([])
  expect(empty.length).toBe(22)
  expect(readZip(empty)).toEqual([])
})
