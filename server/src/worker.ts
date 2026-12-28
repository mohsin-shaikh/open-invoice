// What Cloudflare runs: the app of app.ts, built from the Worker's settings and bindings. Files that
// exist are answered before this, so it sees /api and the misses. And the queue of bounced emails.

import type { D1Database, MessageBatch } from "@cloudflare/workers-types"
import { waitUntil } from "cloudflare:workers"
import { createApp, createBrokenApp } from "./app.ts"
import { readConfig, readOrigin } from "./config.ts"
import { handleEmailEvents } from "./email/events.ts"
import { createMailer, type EmailBinding } from "./email/mailer.ts"
import { createLimits } from "./limits.ts"
import { createPdf, type BrowserBinding } from "./pdf/pdf.ts"
import { createProvider } from "./providers/index.ts"
import type { Assets } from "./static.ts"

// The settings are read by name, so they aren't listed here.
type Env = { DB: D1Database; ASSETS: Assets; EMAIL?: EmailBinding; BROWSER?: BrowserBinding }

type Log = (entry: Record<string, unknown>) => void

const log: Log = (entry) => console.log(JSON.stringify(entry))

function build(env: Env) {
  const now = Date.now
  let config
  try {
    config = readConfig(env as unknown as Record<string, string | undefined>)
  } catch (error) {
    // These messages name a setting and never its value.
    const invoiceOrigin = readOrigin((env as unknown as { INVOICE_ORIGIN?: string }).INVOICE_ORIGIN)
    return createBrokenApp({ reason: (error as Error).message, assets: env.ASSETS, invoiceOrigin, now, log })
  }
  const limits = createLimits({
    db: env.DB,
    dailyTokens: config.dailyTokens,
    perMinute: config.codePerMinute,
    perDay: config.codePerDay,
    now,
  })
  const provider = config.assistant && createProvider(config.assistant.provider, config.assistant)
  const from = config.cloud && "from" in config.cloud ? config.cloud.from : null
  const mailer = env.EMAIL && from ? createMailer(env.EMAIL, from) : null
  const pdf = env.BROWSER ? createPdf(env.BROWSER) : null
  const cloud = { db: env.DB, mailer, pdf, later: waitUntil }
  return createApp({ config, provider, limits, assets: env.ASSETS, cloud, now, log })
}

// Built once for each env an isolate is given; new settings come with a new one.
const apps = new WeakMap<Env, ReturnType<typeof build>>()

export default {
  fetch(request: Request, env: Env) {
    let app = apps.get(env)
    if (!app) apps.set(env, (app = build(env)))
    return app.fetch(request)
  },
  // Only a queue set up by hand calls this. It needs no setting: a bounce is kept while the cloud is off too.
  queue(batch: MessageBatch<unknown>, env: Env) {
    return handleEmailEvents(batch, env.DB, { now: Date.now, log })
  },
}
