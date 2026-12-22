/** jsdom has no origin private file system: enough of it for one directory of files. */
export function fakeStorage() {
  const stored = new Map<string, Uint8Array<ArrayBuffer>>()
  const getFileHandle = async (name: string, { create }: { create: boolean }) => {
    if (!stored.has(name)) {
      if (!create) throw new DOMException("NotFoundError", "NotFoundError")
      stored.set(name, new Uint8Array())
    }
    return {
      getFile: async () => ({ arrayBuffer: async () => stored.get(name)!.slice().buffer }),
      createWritable: async () => ({
        write: async (bytes: Uint8Array) => void stored.set(name, new Uint8Array(bytes)),
        close: async () => {},
        abort: async () => {},
      }),
    }
  }
  Object.defineProperty(navigator, "storage", {
    value: { getDirectory: async () => ({ getFileHandle }) },
    configurable: true,
  })
  return stored
}
