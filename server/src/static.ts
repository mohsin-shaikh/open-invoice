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

// The same as client/public/_headers gives /invoice.html asked for by name. The page runs its own script and
// styles and asks this server, and nothing else.
export const INVOICE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "X-Robots-Tag": "noindex, nofollow",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
}

export const atOrigin = (url: string, origin: string) => new URL(url).host === new URL(origin).host

// /i/<token> gets the invoice page, the same for every token: nothing about an invoice is in it, so a link
// preview shows none. With its own address set, the app's address only sends people there.
export function serveInvoicePage(app: Hono, assets: Assets | undefined, invoiceOrigin: string | null) {
  app.all("/i/*", async (c, next) => {
    const { pathname } = new URL(c.req.url)
    if (!pathname.startsWith("/i/")) return next()
    if (invoiceOrigin && !atOrigin(c.req.url, invoiceOrigin)) {
      c.header("Cache-Control", "no-store")
      c.header("Referrer-Policy", "no-referrer")
      return c.redirect(invoiceOrigin + pathname, 308)
    }
    const { method } = c.req
    if (method !== "GET" && method !== "HEAD") return c.text("404 Not Found", 404, INVOICE_HEADERS)
    // None of the browser's headers, so the answer is never a 304 without the ones below.
    const page = await assets?.fetch(new Request(new URL("/invoice.html", c.req.url), { method }))
    if (!page?.ok) return c.html(NOT_BUILT, 503, INVOICE_HEADERS)
    const response = new Response(page.body, page)
    response.headers.delete("ETag")
    for (const [name, value] of Object.entries(INVOICE_HEADERS)) response.headers.set(name, value)
    return response
  })
}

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
