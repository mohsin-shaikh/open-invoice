// The Hono app. It listens to nothing: worker.ts serves it on Cloudflare, tests call app.request().

import { TOOLS_VERSION } from "@open-invoice/shared"
import { Hono, type MiddlewareHandler } from "hono"
import { createAccess } from "./access.ts"
import { callsHandler, type Log } from "./calls.ts"
import { createCloud, type CloudServices } from "./cloud/routes.ts"
import { PROVIDERS, type Config } from "./config.ts"
import type { Limits } from "./limits.ts"
import type { Provider } from "./providers/types.ts"
import { publicRoutes } from "./cloud/publicInvoices.ts"
import { atOrigin, serveApp, serveInvoicePage, type Assets } from "./static.ts"

export type AppOptions = {
  config: Config
  provider: Provider | null
  limits: Limits
  // The built app's files. Without them, as in the eval, a page's address says the app isn't built.
  assets?: Assets
  // Where accounts are kept and email is sent. Without them the cloud can't be on.
  cloud?: CloudServices
  now: () => number
  log: Log
}

type Shell = { now: () => number; log: Log; invoiceOrigin: string | null }

// The invoice page's own address has that page and what it asks, and nothing else of the server. Files that
// exist never get here.
const onlyInvoices =
  (origin: string): MiddlewareHandler =>
  async (c, next) => {
    const { method, path } = c.req
    const page = path.startsWith("/i/") && (method === "GET" || method === "HEAD")
    if (!atOrigin(c.req.url, origin) || page || path.startsWith("/api/v1/public/")) return next()
    return c.json({ error: "not_found", message: "There's nothing at this address." }, 404, {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    })
  }

// What every app has: errors as JSON, and an /api that is never stored and never the app.
function createShell({ now, log, invoiceOrigin }: Shell, routes: (api: Hono) => void) {
  const app = new Hono()

  app.onError((error, c) => {
    // The name only: a message could hold the command.
    log({ time: new Date(now()).toISOString(), status: 500, error: "internal", name: error.name })
    c.header("Cache-Control", "no-store")
    return c.json({ error: "internal", message: "Something went wrong on the server." }, 500)
  })

  if (invoiceOrigin) app.use("*", onlyInvoices(invoiceOrigin))

  const api = new Hono()
  api.use("*", async (c, next) => {
    await next()
    c.res.headers.set("Cache-Control", "no-store")
  })
  routes(api)
  app.route("/api", api)
  return app
}

// For settings that can't be read: /api says so, and the app's pages still load.
export function createBrokenApp({
  reason,
  assets,
  invoiceOrigin = null,
  now,
  log,
}: {
  reason: string
  assets: Assets
  invoiceOrigin?: string | null
  now: () => number
  log: Log
}) {
  const app = createShell({ now, log, invoiceOrigin }, (api) => {
    // A client is told no more than that the invoice isn't available.
    publicRoutes(api, { cloud: { problem: reason }, invoiceOrigin, now, log })
    api.all("*", (c) => {
      log({ time: new Date(now()).toISOString(), status: 500, error: "bad_config", reason })
      return c.json({ error: "bad_config", message: "The server's settings are wrong. Its log says which." }, 500)
    })
  })
  serveInvoicePage(app, assets, invoiceOrigin)
  serveApp(app, assets)
  return app
}

export function createApp({ config, provider, limits, assets, cloud, now, log }: AppOptions) {
  const checkAccess = createAccess(config.accessCodes)
  const assistant = config.accessCodes.length && provider ? config.assistant : null

  const { invoiceOrigin } = config
  const app = createShell({ now, log, invoiceOrigin }, (api) => {
    api.get("/health", (c) => c.json({ ok: true }))
    api.get("/v1/assistant/status", (c) => {
      const authorization = c.req.header("authorization")
      return c.json({
        on: assistant !== null,
        provider: assistant ? PROVIDERS[assistant.provider].display : null,
        termsUrl: assistant ? PROVIDERS[assistant.provider].termsUrl : null,
        version: TOOLS_VERSION,
        ...(authorization === undefined ? {} : { access: checkAccess(authorization) !== null }),
      })
    })
    api.post(
      "/v1/assistant/calls",
      callsHandler({
        provider: assistant ? provider : null,
        model: assistant?.model ?? null,
        checkAccess,
        limits,
        now,
        log,
      }),
    )
    createCloud({ config: config.cloud, invoiceOrigin, services: cloud, now, log }).routes(api)
    api.all("*", (c) => c.json({ error: "not_found", message: "There's nothing at this address." }, 404))
  })

  // Only for what isn't under /api, which has answered already.
  serveInvoicePage(app, assets, invoiceOrigin)
  serveApp(app, assets)

  return app
}
