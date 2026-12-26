// What a request that matched no file gets. Files that exist never reach the server: Cloudflare answers
// them first, with the cache rules in client/public/_headers.

import type { Hono } from "hono"

// The Worker's ASSETS binding: the built app's files.
export type Assets = { fetch(request: Request): Promise<Response> }

const NOT_BUILT = `<!doctype html>
<meta charset="utf-8">
<title>Open Invoice</title>
<p>The app isn't built yet. Run <code>npm run build</code>, then reload this page.</p>
`

export function serveApp(app: Hono, assets: Assets | undefined) {
  app.all("*", async (c) => {
    c.header("Cache-Control", "no-cache")
    const { method } = c.req
    const name = c.req.path.slice(c.req.path.lastIndexOf("/") + 1)
    // A page's address gets the app; a missing file doesn't.
    if ((method !== "GET" && method !== "HEAD") || name.includes(".")) return c.notFound()
    // With the browser's headers, so it can be told its copy is still good.
    const index = await assets?.fetch(new Request(new URL("/index.html", c.req.url), c.req.raw))
    if (!index || (!index.ok && index.status !== 304)) return c.html(NOT_BUILT, 503)
    const response = new Response(index.body, index)
    response.headers.set("Cache-Control", "no-cache")
    return response
  })
}
