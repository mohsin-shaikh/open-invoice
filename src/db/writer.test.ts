import { afterEach, expect, test, vi } from "vitest"
import { createWriter } from "./writer.ts"

afterEach(() => void vi.restoreAllMocks())

/** A file whose writes finish only when told to. */
function slowFile() {
  const pending: { bytes: number; done: () => void; fail: () => void }[] = []
  let data = 0
  let stored = 0
  const writer = createWriter(
    (bytes) =>
      new Promise((resolve, reject) => {
        pending.push({
          bytes: bytes[0],
          done: () => {
            stored = bytes[0]
            resolve()
          },
          fail: () => reject(new Error("disk full")),
        })
      }),
    () => new Uint8Array([data])
  )
  const change = () => {
    data++
    writer.schedule()
  }
  return { writer, pending, change, stored: () => stored }
}

const tick = () => new Promise((resolve) => setTimeout(resolve))

test("writes made during a save go out together in one more", async () => {
  const { writer, pending, change, stored } = slowFile()
  change()
  change()
  expect(writer.status.get()).toBe("saving")
  await tick()
  expect(pending.map((w) => w.bytes)).toEqual([2])
  change()
  change()
  change()
  await tick()
  expect(pending).toHaveLength(1)

  let flushed = false
  const flush = writer.flush().then((ok) => (flushed = ok))
  pending[0].done()
  await tick()
  expect(flushed).toBe(false)
  expect(writer.status.get()).toBe("saving")
  expect(pending.map((w) => w.bytes)).toEqual([2, 5])
  pending[1].done()
  await flush
  expect(flushed).toBe(true)
  expect(stored()).toBe(5)
  expect(writer.status.get()).toBe("saved")
})

test("a failed save is retried by the next flush and the next write", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const { writer, pending, change, stored } = slowFile()
  change()
  const first = writer.flush()
  await tick()
  pending[0].fail()
  expect(await first).toBe(false)
  expect(writer.status.get()).toBe("failed")

  const second = writer.flush()
  expect(writer.status.get()).toBe("saving")
  await tick()
  pending[1].fail()
  expect(await second).toBe(false)

  change()
  await tick()
  pending[2].done()
  expect(await writer.flush()).toBe(true)
  expect(stored()).toBe(2)
  expect(writer.status.get()).toBe("saved")
})

test("a write made by a status listener is saved too", async () => {
  const { writer, pending, change, stored } = slowFile()
  let again = true
  writer.status.subscribe(() => {
    if (writer.status.get() === "saved" && again) {
      again = false
      change()
    }
  })
  change()
  await tick()
  pending[0].done()
  await tick()
  pending[1].done()
  expect(await writer.flush()).toBe(true)
  expect(stored()).toBe(2)
})
