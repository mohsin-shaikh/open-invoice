import { expect, test } from "vitest"
import source from "../../public/sw.js?raw"

type Listener = (event: Record<string, unknown>) => void

/** Runs the real worker over an in-memory cache and a network that can be turned off. */
function worker({ caches: names = [] as string[] } = {}) {
  const deleted: string[] = []
  const cached = new Map<string, Response>()
  const urlOf = (key: string | { url: string }) =>
    new URL(typeof key === "string" ? key : key.url, "https://app.test").href
  const cache = {
    addAll: async (urls: string[]) => {
      for (const url of urls) cached.set(urlOf(url), await net.fetch({ url: urlOf(url) }))
    },
    put: async (key: string | { url: string }, response: Response) => void cached.set(urlOf(key), response),
    match: async (key: string | { url: string }) => cached.get(urlOf(key))?.clone(),
  }
  const net = {
    online: true,
    version: 1,
    fetch: async (input: string | { url: string }) => {
      const url = typeof input === "string" ? input : input.url
      if (!net.online) throw new TypeError("offline")
      const script = url.endsWith(".js")
      return new Response(`${script ? "script" : "page"} ${net.version}`, {
        headers: { "content-type": script ? "text/javascript" : "text/html" },
      })
    },
  }
  const listeners = new Map<string, Listener>()
  const self = {
    location: { origin: "https://app.test" },
    addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
    skipWaiting: async () => {},
  }
  const caches = {
    open: async () => cache,
    keys: async () => names,
    delete: async (name: string) => Boolean(deleted.push(name)),
  }
  new Function("self", "caches", "fetch", source)(self, caches, net.fetch)

  const request = async (path: string, mode: string, destination: string) => {
    let answer: Promise<Response> | undefined
    listeners.get("fetch")!({
      request: { url: urlOf(path), method: "GET", mode, destination },
      respondWith: (response: Promise<Response>) => (answer = response),
    })
    return (await answer!).text()
  }
  const handles = (path: string, mode = "cors", destination = "") => {
    let handled = false
    listeners.get("fetch")!({
      request: { url: urlOf(path), method: "GET", mode, destination },
      respondWith: (response: Promise<Response>) => {
        handled = true
        void response.catch(() => {})
      },
    })
    return handled
  }
  return {
    net,
    handles,
    cached,
    deleted,
    activate: async () => {
      let done: unknown
      listeners.get("activate")!({ waitUntil: (work: unknown) => (done = work) })
      await done
    },
    message: async (urls: string[]) => {
      let done: unknown
      listeners.get("message")!({ data: { type: "open-invoice-cache", urls }, waitUntil: (work: unknown) => (done = work) })
      await done
    },
    install: async () => {
      let done: unknown
      listeners.get("install")!({ waitUntil: (work: unknown) => (done = work) })
      await done
    },
    visit: (path: string) => request(path, "navigate", "document"),
    script: (path: string) => request(path, "no-cors", "script"),
  }
}

test("offline, every page is the version last loaded, whichever page that was", async () => {
  const app = worker()
  await app.install()
  await app.visit("/clients")
  app.net.version = 2
  expect(await app.visit("/")).toBe("page 2")
  app.net.online = false
  expect(await app.visit("/invoices/123")).toBe("page 2")
  expect(await app.visit("/clients")).toBe("page 2")
})

test("offline, scripts already loaded still come back, and others fail", async () => {
  const app = worker()
  await app.install()
  await app.script("/assets/app.js")
  app.net.online = false
  expect(await app.script("/assets/app.js")).toBe("script 1")
  await expect(app.script("/assets/other.js")).rejects.toThrow("offline")
})

test("clears its older caches and the old model downloads, and nothing else", async () => {
  const app = worker({ caches: ["open-invoice-v0", "open-invoice-v1", "needle3-a27b28c", "someone-elses"] })
  await app.activate()
  expect(app.deleted).toEqual(["open-invoice-v0", "needle3-a27b28c"])
})

test("leaves the server's answers alone", async () => {
  const app = worker()
  expect(app.handles("/api/v1/assistant/status")).toBe(false)
  expect(app.handles("/api/health")).toBe(false)
  await app.message(["/api/v1/assistant/status", "/assets/a.js"])
  expect([...app.cached.keys()]).toEqual(["https://app.test/assets/a.js"])
})

test("leaves the invoice page alone, and offline still opens the app", async () => {
  const app = worker()
  await app.install()
  await app.visit("/clients")
  const kept = () => Promise.all([...app.cached].map(async ([url, response]) => [url, await response.clone().text()]))
  const before = await kept()
  app.net.version = 2
  for (const path of ["/i/abc", "/i/abc#preview", "/invoice.html"]) {
    expect(app.handles(path, "navigate", "document")).toBe(false)
    expect(app.handles(path)).toBe(false)
  }
  await app.message(["/i/abc", "/invoice.html", "/i/", "/api/v1/public/invoices/abc"])
  expect(await kept()).toEqual(before)
  app.net.online = false
  expect(await app.visit("/invoices")).toBe("page 1")
})
