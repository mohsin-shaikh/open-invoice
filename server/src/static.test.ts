import { describe, expect, it } from "vitest"
import { setup } from "./testing.ts"

// Stands for the ASSETS binding: what's asked of it, and a built app holding only its page.
function assets(built = true) {
  const asked: string[] = []
  return {
    asked,
    fetch: async (request: Request) => {
      asked.push(new URL(request.url).pathname)
      if (!built) return new Response(null, { status: 404 })
      if (request.headers.get("if-none-match") === '"v1"') return new Response(null, { status: 304 })
      return new Response(request.method === "HEAD" ? null : "<!doctype html>the app", {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "public, max-age=0", etag: '"v1"' },
      })
    },
  }
}

describe("a request that matched no file", () => {
  it("gets the app at a page's address", async () => {
    const files = assets()
    const { app } = setup({ assets: files })
    for (const path of ["/", "/invoices", "/invoices/3f2a-9/edit", "/assets"]) {
      const response = await app.request(path)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("<!doctype html>the app")
      expect(response.headers.get("cache-control")).toBe("no-cache")
      expect(response.headers.get("content-type")).toContain("text/html")
    }
    expect(new Set(files.asked)).toEqual(new Set(["/index.html"]))
    const head = await app.request("/invoices", { method: "HEAD" })
    expect([head.status, await head.text()]).toEqual([200, ""])
    const same = await app.request("/invoices", { headers: { "if-none-match": '"v1"' } })
    expect(same.status).toBe(304)
  })

  it("gets a 404 for a missing file, never the app", async () => {
    const files = assets()
    const { app } = setup({ assets: files })
    for (const path of ["/assets/gone-abc.js", "/favicon.ico", "/.env", "/index.html"]) {
      const response = await app.request(path)
      expect(response.status).toBe(404)
      expect(response.headers.get("cache-control")).toBe("no-cache")
    }
    expect((await app.request("/", { method: "POST" })).status).toBe(404)
    expect(files.asked).toEqual([])
  })

  it("never gets a file under /api", async () => {
    const files = assets()
    const response = await setup({ assets: files }).app.request("/api/nope")
    expect(await response.json()).toMatchObject({ error: "not_found" })
    expect(files.asked).toEqual([])
  })

  it("says to build when there's no built app", async () => {
    for (const files of [assets(false), undefined]) {
      const { app } = setup({ assets: files })
      for (const path of ["/", "/invoices"]) {
        const response = await app.request(path)
        expect(response.status).toBe(503)
        expect(await response.text()).toContain("npm run build")
      }
      expect((await app.request("/api/health")).status).toBe(200)
    }
  })
})
