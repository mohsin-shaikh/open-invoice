import { memoryFolder } from "../test/folder.ts"

/** jsdom has no origin private file system: an in-memory folder stands in for it. */
export function fakeStorage() {
  const memory = memoryFolder()
  memory.access = "ready"
  Object.defineProperty(navigator, "storage", {
    value: { getDirectory: () => memory.folder.directory() },
    configurable: true,
  })
  return memory.root as Map<string, Uint8Array<ArrayBuffer>>
}
