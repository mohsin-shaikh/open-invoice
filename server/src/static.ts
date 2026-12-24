// The built app, with the headers its threads and its cache need.

import { existsSync } from "node:fs"
import { readFile } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import { serveStatic } from "@hono/node-server/serve-static"
import type { Hono, MiddlewareHandler } from "hono"

const NOT_BUILT = `<!doctype html>
<meta charset="utf-8">
<title>Open Invoice</title>
<p>The app isn't built yet. Run <code>npm run build</code>, then reload this page.</p>
`

export function serveApp(app: Hono, root: string) {
  const index = join(root, "index.html")
  let files: MiddlewareHandler | undefined

  app.use(async (c, next) => {
    await next()
    // Cross-origin isolation, for the on-device model's WebAssembly threads.
    c.res.headers.set("Cross-Origin-Opener-Policy", "same-origin")
    c.res.headers.set("Cross-Origin-Embedder-Policy", "require-corp")
    if (!c.res.headers.has("Cache-Control")) c.res.headers.set("Cache-Control", "no-cache")
  })

  app.use(async (c, next) => {
    if (c.req.method !== "GET" && c.req.method !== "HEAD") return next()
    if (!existsSync(index)) return c.html(NOT_BUILT, 503)
    files ??= serveStatic({
      root,
      onFound: (path, c) => {
        const forever = relative(root, path).startsWith(`assets${sep}`)
        c.header("Cache-Control", forever ? "public, max-age=31536000, immutable" : "no-cache")
      },
    })
    return files(c, next)
  })

  // A page's address gets the app; a missing file doesn't.
  app.get("*", async (c) => {
    const name = c.req.path.slice(c.req.path.lastIndexOf("/") + 1)
    if (name.includes(".")) return c.notFound()
    return c.html(await readFile(index, "utf8"))
  })
}
