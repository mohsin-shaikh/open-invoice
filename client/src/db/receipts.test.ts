import { expect, test, vi } from "vitest"
import { disk } from "../test/disk.ts"
import { storeWithReceipts } from "../test/folder.ts"
import { createBooks } from "./connect.ts"
import { noReceipts, ReceiptError } from "./receipts.ts"
import { createStore } from "./store.ts"
import { newDatabase } from "./testing.ts"

const bytes = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0))
const SAMPLES = {
  jpg: ["image/jpeg", "\xff\xd8\xff\xe0 jpeg"],
  jpeg: ["image/jpeg", "\xff\xd8\xff\xe1 jpeg"],
  png: ["image/png", "\x89PNG\r\n\x1a\n png"],
  webp: ["image/webp", "RIFF\x10\x00\x00\x00WEBPVP8 "],
  heic: ["image/heic", "\x00\x00\x00\x18ftypheic"],
  heif: ["image/heic", "\x00\x00\x00\x18ftypmif1"],
  pdf: ["application/pdf", "%PDF-1.7\n"],
}
const file = (name: string, text = SAMPLES.pdf[1], type = "") =>
  new File([bytes(text)], name, { type })
const hint = { date: "2026-12-22", name: "staples" }

async function ready() {
  const { store, memory } = await storeWithReceipts()
  memory.access = "ready"
  return { receipts: store.receipts, memory }
}

const reason = (promise: Promise<unknown>) =>
  promise.then(
    () => "resolved",
    (error: unknown) => (error instanceof ReceiptError ? error.reason : error)
  )

test.each(Object.entries(SAMPLES))("keeps a .%s and types it by its contents", async (ext, sample) => {
  const [type, text] = sample
  const { receipts } = await ready()
  const path = await receipts.save(file(`scan.${ext.toUpperCase()}`, text, "text/html"), hint)
  expect(path).toMatch(new RegExp(`^receipts/2026-12-22 staples [0-9a-f]{4}\\.${ext}$`))
  const blob = await receipts.open(path)
  expect(blob.type).toBe(type)
  expect(new Uint8Array(await blob.arrayBuffer())).toEqual(bytes(text))
})

test.each([
  ["page.html", "<!doctype html>"],
  ["drawing.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>"],
  ["page.pdf", "<html><script>"],
  ["page.html", SAMPLES.pdf[1]],
  ["photo.png", SAMPLES.jpg[1]],
  ["photo.pdf.exe", SAMPLES.pdf[1]],
  ["pdf", SAMPLES.pdf[1]],
  ["empty.pdf", ""],
  ["photo.heic", "\x00\x00\x00\x18ftypavif"],
  ["movie.webp", "RIFF\x10\x00\x00\x00WAVEfmt "],
])("refuses to write %s holding %j", async (name, text) => {
  const { receipts, memory } = await ready()
  expect(await reason(receipts.save(file(name, text), hint))).toBe("type")
  expect(memory.root.size).toBe(0)
})

test("takes 20 MB and no more", async () => {
  const { receipts, memory } = await ready()
  const sized = (size: number) => {
    const content = new Uint8Array(size)
    content.set(bytes("%PDF-"))
    return new File([content], "big.pdf")
  }
  expect(await reason(receipts.save(sized(20 * 1024 * 1024 + 1), hint))).toBe("size")
  expect(memory.root.size).toBe(0)
  await receipts.save(sized(20 * 1024 * 1024), hint)
  expect(memory.files().size).toBe(1)
})

test.each([
  ["../../etc/passwd", "etc passwd"],
  ["..\\..\\windows", "windows"],
  [".hidden", "hidden"],
  ["a:b*c?d\"e<f>g|h~i", "a b c d e f g h i"],
  ["tab\there\nand\u0000null\u007f", "tab here and null"],
  ["invoice\u202Efdp.exe", "invoicefdp.exe"],
  ["trailing. . .", "trailing"],
  ["", "receipt"],
  ["///", "receipt"],
  ["🧾", "receipt"],
  ["CON", "CON"],
  ["Café Zoë", "Café Zoë"],
  ["Cafe\u0301", "Café"],
  ["東京 タクシー", "東京 タクシー"],
  ["किराना", "किराना"],
  ["x".repeat(300), "x".repeat(100)],
  ["é".repeat(300), "é".repeat(50)],
])("names %j safely", async (name, expected) => {
  const { receipts } = await ready()
  const path = await receipts.save(file("a.pdf"), { date: "2026-12-22", name })
  expect(path.slice(0, -" 0000.pdf".length)).toBe(`receipts/2026-12-22 ${expected}`)
  await receipts.open(path)
})

test("a date that isn't one can't shape the name", async () => {
  const { receipts } = await ready()
  const path = await receipts.save(file("a.pdf"), { date: "../", name: "NUL.x" })
  expect(path).toMatch(/^receipts\/undated NUL\.x [0-9a-f]{4}\.pdf$/)
})

test("never overwrites: a taken name is passed over", async () => {
  const { receipts, memory } = await ready()
  memory.put("2026-12-22 staples 0001.pdf", bytes("theirs"))
  const random = vi.spyOn(crypto, "getRandomValues")
  for (const value of [1, 2]) {
    random.mockImplementationOnce((array) => ((array as Uint16Array)[0] = value, array))
  }
  expect(await receipts.save(file("a.pdf"), hint)).toBe("receipts/2026-12-22 staples 0002.pdf")
  expect(memory.files().get("2026-12-22 staples 0001.pdf")).toEqual(bytes("theirs"))

  random.mockImplementation((array) => ((array as Uint16Array)[0] = 1, array))
  expect(await reason(receipts.save(file("a.pdf"), hint))).toBe("failed")
  expect(memory.files().get("2026-12-22 staples 0001.pdf")).toEqual(bytes("theirs"))
  random.mockRestore()
})

test("saves at once under one name don't share a file", async () => {
  const { receipts, memory } = await ready()
  let next = 0
  const random = vi
    .spyOn(crypto, "getRandomValues")
    .mockImplementation((array) => ((array as Uint16Array)[0] = Math.floor(next++ / 2), array))
  const paths = await Promise.all([1, 2].map(() => receipts.save(file("a.pdf"), hint)))
  random.mockRestore()
  expect(new Set(paths).size).toBe(2)
  expect(memory.files().size).toBe(2)
})

test.each([
  [true, "failed"],
  [new DOMException("no", "NotAllowedError"), "permission"],
  [new DOMException("stop", "AbortError"), "failed"],
  [new DOMException("gone", "NotFoundError"), "missing"],
])("a write failing with %s leaves no file", async (failure, expected) => {
  const { receipts, memory } = await ready()
  const kept = await receipts.save(file("a.pdf"), hint)
  memory.failWrites = failure
  expect(await reason(receipts.save(file("b.pdf"), hint))).toBe(expected)
  expect([...memory.files().keys()]).toEqual([kept.slice("receipts/".length)])
})

test.each([
  "",
  "receipts",
  "receipts/",
  "receipts/.",
  "receipts/..",
  "receipts/../books.pdf",
  "receipts/sub/a.pdf",
  "receipts\\a.pdf",
  "receipts/..\\a.pdf",
  "/receipts/a.pdf",
  "a.pdf",
  "../receipts/a.pdf",
  "other/a.pdf",
  "receipts/a\u0000.pdf",
  "receipts/C:a.pdf",
  "https://example.com/a.pdf",
])("won't open %j", async (path) => {
  const { receipts, memory } = await ready()
  memory.put("a.pdf", bytes(SAMPLES.pdf[1]))
  memory.root.set("a.pdf", bytes(SAMPLES.pdf[1]))
  const directory = vi.spyOn(memory.folder, "directory")
  expect(await reason(receipts.open(path))).toBe("missing")
  expect(directory).not.toHaveBeenCalled()
})

test("what's in the folder is checked again when opened", async () => {
  const { receipts, memory } = await ready()
  memory.put("page.pdf", bytes("<html>"))
  memory.put("page.html", bytes(SAMPLES.pdf[1]))
  expect(await reason(receipts.open("receipts/page.pdf"))).toBe("type")
  expect(await reason(receipts.open("receipts/page.html"))).toBe("type")
})

test("a missing file or folder says so, and opening makes neither", async () => {
  const { receipts, memory } = await ready()
  expect(await reason(receipts.open("receipts/a.pdf"))).toBe("missing")
  expect(memory.root.size).toBe(0)
  memory.put("b.pdf", bytes(SAMPLES.pdf[1]))
  expect(await reason(receipts.open("receipts/a.pdf"))).toBe("missing")
})

test("without the folder, nothing is read or written until connected", async () => {
  const { store, memory } = await storeWithReceipts()
  const { receipts } = store
  expect(receipts.supported).toBe(true)
  expect(await receipts.status()).toBe("choose")
  expect(await reason(receipts.save(file("a.pdf"), hint))).toBe("folder")
  memory.access = "permission"
  expect(await receipts.status()).toBe("permission")
  expect(await reason(receipts.open("receipts/a.pdf"))).toBe("permission")
  memory.answer = "wrong_folder"
  expect(await receipts.connect()).toBe("wrong_folder")
  memory.answer = "ready"
  expect(await receipts.connect()).toBe("ready")
  expect(await receipts.status()).toBe("ready")
  expect(memory.root.size).toBe(0)
})

test("a store without a folder refuses politely", async () => {
  const plain = { name: "plain.db", write: async () => {} }
  const store = createStore({ db: await newDatabase(), file: plain })
  expect(store.receipts).toBe(noReceipts)
  expect(store.receipts.supported).toBe(false)
  expect(await store.receipts.status()).toBe("choose")
  expect(await reason(store.receipts.connect())).toBe("folder")
  expect(await reason(store.receipts.save(file("a.pdf"), hint))).toBe("folder")
  expect(await reason(store.receipts.open("receipts/a.pdf"))).toBe("folder")
})

test("an opened database gets its file's folder", async () => {
  const store = (await createBooks())!
  expect(await store.receipts.connect()).toBe("ready")
  const path = await store.receipts.save(file("a.pdf"), hint)
  expect([...disk.receipts.files().keys()]).toEqual([path.slice("receipts/".length)])
  await store.close()
})
