import { afterEach, expect, test, vi } from "vitest"
import { downloadBytes } from "./download.ts"

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

test("downloads the bytes under the given name", () => {
  vi.useFakeTimers()
  const clicks: string[] = []
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:books")
  vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    clicks.push(this.download)
  })
  downloadBytes("books.db", new Uint8Array([1, 2, 3]))
  expect(clicks).toEqual(["books.db"])
  expect(URL.createObjectURL).toHaveBeenCalledOnce()
  // Safari may still be reading it.
  expect(URL.revokeObjectURL).not.toHaveBeenCalled()
  vi.runAllTimers()
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:books")
})
