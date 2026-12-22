import { memoryFolder } from "../test/folder.ts"

// What `canUseOpfs` looks for; the in-memory folder's own handles do the writing.
class FakeFileHandle {
  createWritable() {}
}

/** jsdom has no origin private file system: an in-memory folder stands in for it. */
export function fakeStorage() {
  const memory = memoryFolder()
  memory.access = "ready"
  Object.defineProperty(navigator, "storage", {
    value: { getDirectory: () => memory.folder.directory() },
    configurable: true,
  })
  Object.defineProperty(globalThis, "FileSystemFileHandle", {
    value: FakeFileHandle,
    configurable: true,
  })
  return memory.root as Map<string, Uint8Array<ArrayBuffer>>
}
