import { cleanup } from "@testing-library/react"
import { afterEach, vi } from "vitest"
import { disk } from "./disk"

vi.mock("../storage/dbFile", () => import("./disk"))
vi.mock("../storage/sqlite", async () => {
  const { default: initSqlJs } = await import("sql.js")
  const sql = initSqlJs()
  return { loadSql: () => sql }
})

declare global {
  var __UI_SDK_STRICT__: boolean | undefined
}
globalThis.__UI_SDK_STRICT__ = true

HTMLElement.prototype.showPopover = function () {}
HTMLElement.prototype.hidePopover = function () {}
Element.prototype.getAnimations = () => []
Element.prototype.scrollIntoView = function () {}
Element.prototype.checkVisibility = () => true
Element.prototype.getClientRects = () => [] as unknown as DOMRectList
document.elementFromPoint = () => null
document.elementsFromPoint = () => []
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
document.head.append(
  Object.assign(document.createElement("style"), {
    textContent: "[popover] { display: block !important }",
  }),
)

afterEach(async () => {
  cleanup()
  // Unmounting saves pending edits; let that write land before the disk is wiped.
  await new Promise((resolve) => setTimeout(resolve))
  localStorage.clear()
  disk.put(null)
  disk.put(null, "books")
  window.history.replaceState(null, "", "/")
})
