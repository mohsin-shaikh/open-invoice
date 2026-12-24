/** An in-memory Cache Storage, holding what the app keeps under each cache's name. */
export function fakeCaches() {
  const stores = new Map<string, Map<string, Response>>()
  const urlOf = (key: string | { url: string }) =>
    new URL(typeof key === "string" ? key : key.url, window.location.href).href
  const open = async (name: string) => {
    const entries = stores.get(name) ?? new Map<string, Response>()
    stores.set(name, entries)
    return {
      match: async (key: string | { url: string }) => entries.get(urlOf(key))?.clone(),
      put: async (key: string | { url: string }, response: Response) => void entries.set(urlOf(key), response),
      keys: async () => [...entries.keys()].map((url) => ({ url })),
      delete: async (key: string | { url: string }) => entries.delete(urlOf(key)),
    } as unknown as Cache
  }
  const storage = {
    open,
    has: async (name: string) => stores.has(name),
    keys: async () => [...stores.keys()],
    delete: async (name: string) => stores.delete(name),
  }
  return { storage, stores }
}
