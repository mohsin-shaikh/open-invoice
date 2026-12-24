// The Hono app. It listens to nothing: index.ts serves it, tests call app.request().

import { TOOLS_VERSION } from "@open-invoice/shared"
import { Hono } from "hono"
import { createAccess } from "./access.ts"
import { callsHandler, type Log } from "./calls.ts"
import { PROVIDERS, type Config } from "./config.ts"
import { createLimits } from "./limits.ts"
import type { Provider } from "./providers/types.ts"
import { serveApp } from "./static.ts"

export type AppOptions = { config: Config; provider: Provider | null; now: () => number; log: Log }

export function createApp({ config, provider, now, log }: AppOptions) {
  const app = new Hono()
  const checkAccess = createAccess(config.accessCodes)
  const assistant = config.accessCodes.length && provider ? config.assistant : null

  app.onError((error, c) => {
    // The name only: a message could hold the command.
    log({ time: new Date(now()).toISOString(), status: 500, error: "internal", name: error.name })
    return c.json({ error: "internal", message: "Something went wrong on the server." }, 500)
  })

  const api = new Hono()
  api.use("*", async (c, next) => {
    await next()
    c.res.headers.set("Cache-Control", "no-store")
  })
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
      limits: createLimits({
        dailyTokens: config.dailyTokens,
        perMinute: config.codePerMinute,
        perDay: config.codePerDay,
        now,
      }),
      now,
      log,
    }),
  )
  api.all("*", (c) => c.json({ error: "not_found", message: "There's nothing at this address." }, 404))
  app.route("/api", api)

  // Only for what isn't under /api, which has answered already.
  serveApp(app, config.staticDir)

  return app
}
