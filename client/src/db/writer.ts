export type SaveStatus = "saved" | "saving" | "failed"

/**
 * Saves to the file, one write at a time. Whatever is committed during a write goes out in the next
 * one, which exports when it starts, so any number of writes cost at most one more save.
 */
export function createWriter(write: (bytes: Uint8Array) => Promise<void>, snapshot: () => Uint8Array) {
  let version = 0
  let saved = 0
  let running: Promise<boolean> | null = null
  let status: SaveStatus = "saved"
  const listeners = new Set<() => void>()

  function set(next: SaveStatus) {
    if (next === status) return
    status = next
    for (const listener of listeners) listener()
  }

  async function run() {
    // Lets the writes of one tick share a save, and `running` be set before anything below.
    await null
    while (saved < version) {
      const target = version
      try {
        await write(snapshot())
        saved = target
      } catch (error) {
        console.error("Couldn't save the database", error)
        running = null
        set("failed")
        return false
      }
    }
    running = null
    set("saved")
    return true
  }

  function pump() {
    const current = (running ??= run())
    set("saving")
    return current
  }

  return {
    /** Call after each commit. */
    schedule() {
      version++
      void pump()
    },
    async flush() {
      const target = version
      while (saved < target) if (!(await pump())) return false
      return true
    },
    pending: () => saved < version,
    status: {
      get: () => status,
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    },
  }
}
