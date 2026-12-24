// localStorage that may be blocked or full: what can't be written lasts for the visit.

const unwritten = new Map<string, string | null>()

export function readKept(key: string): string | null {
  if (unwritten.has(key)) return unwritten.get(key)!
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

export function keep(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
    unwritten.delete(key)
  } catch {
    unwritten.set(key, value)
  }
}
