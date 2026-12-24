import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setup } from "./testing.ts"

let folder: string
let dist: string

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "open-invoice-static-"))
  dist = join(folder, "dist")
  mkdirSync(join(dist, "assets"), { recursive: true })
  writeFileSync(join(dist, "index.html"), "<!doctype html>the app")
  writeFileSync(join(dist, "sw.js"), "// worker")
  writeFileSync(join(dist, "assets", "main-abc123.js"), "// main")
  writeFileSync(join(folder, "secret.txt"), "outside")
})

afterAll(() => rmSync(folder, { recursive: true, force: true }))

const get = (path: string, method = "GET") => setup({ env: { STATIC_DIR: dist } }).app.request(path, { method })

function expectIsolated(response: Response) {
  expect(response.headers.get("cross-origin-opener-policy")).toBe("same-origin")
  expect(response.headers.get("cross-origin-embedder-policy")).toBe("require-corp")
}

describe("the built app", () => {
  it("serves the app and its page addresses", async () => {
    for (const path of ["/", "/index.html", "/next/invoices", "/next/invoices/3f2a-9/edit", "/assets"]) {
      const response = await get(path)
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("<!doctype html>the app")
      expect(response.headers.get("cache-control")).toBe("no-cache")
      expect(response.headers.get("content-type")).toContain("text/html")
      expectIsolated(response)
    }
  })

  it("caches the hashed files for a year and nothing else", async () => {
    const asset = await get("/assets/main-abc123.js")
    expect(await asset.text()).toBe("// main")
    expect(asset.headers.get("cache-control")).toBe("public, max-age=31536000, immutable")
    expectIsolated(asset)
    const worker = await get("/sw.js")
    expect(worker.headers.get("cache-control")).toBe("no-cache")
    expectIsolated(worker)
  })

  it("doesn't answer a missing file with a page", async () => {
    for (const path of ["/assets/gone-abc.js", "/favicon.ico", "/.env"]) {
      const response = await get(path)
      expect(response.status).toBe(404)
      expect(response.headers.get("cache-control")).toBe("no-cache")
      expectIsolated(response)
    }
    expect((await get("/", "POST")).status).toBe(404)
  })

  it("never reaches outside its folder", async () => {
    for (const path of [
      "/../secret.txt",
      "/%2e%2e/secret.txt",
      "/..%2fsecret.txt",
      "/%2e%2e%2fsecret.txt",
      "/assets/..%2f..%2fsecret.txt",
      "/..%5csecret.txt",
      "/%252e%252e%252fsecret.txt",
      "//secret.txt",
      "/assets//../../secret.txt",
    ]) {
      const response = await get(path)
      expect(await response.text()).not.toContain("outside")
    }
  })

  it("says to build when there's no dist", async () => {
    const { app } = setup({ env: { STATIC_DIR: join(folder, "missing") } })
    for (const path of ["/", "/next/invoices"]) {
      const response = await app.request(path)
      expect(response.status).toBe(503)
      expect(await response.text()).toContain("npm run build")
      expectIsolated(response)
    }
    expect((await app.request("/api/health")).status).toBe(200)
  })
})
