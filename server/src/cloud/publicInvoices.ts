// What the client's page asks, with no account: a token is all it has. Everything that can't be shown answers
// alike, so a link says nothing about why. Nothing here loads Better Auth, and nothing logs a token.

import type { D1Database } from "@cloudflare/workers-types"
import type { OkAnswer, PublicInvoiceAnswer } from "@open-invoice/shared"
import type { Context, Hono } from "hono"
import type { Log } from "../calls.ts"
import { invoiceByToken, markViewed } from "../db/links.ts"
import { atOrigin } from "../static.ts"
import { fail } from "./replies.ts"

// 32 bytes as base64url. Anything else is no link, and isn't looked up.
const TOKEN = /^[A-Za-z0-9_-]{43}$/

export function publicRoutes(
  api: Hono,
  {
    cloud,
    invoiceOrigin,
    now,
    log,
  }: {
    // As createCloud reads it: on, "off", or which setting is wrong.
    cloud: { db: D1Database; reportTo: string | null } | "off" | { problem: string }
    invoiceOrigin: string | null
    now: () => number
    log: Log
  },
) {
  const unavailable = (c: Context) => fail(c, 404, "not_found", "This invoice isn't available.")

  // The cloud, when this address answers for invoices.
  function open(c: Context) {
    if (invoiceOrigin && !atOrigin(c.req.url, invoiceOrigin)) return null
    if (cloud === "off") return null
    if ("problem" in cloud) {
      log({ time: new Date(now()).toISOString(), status: 404, error: "bad_config", reason: cloud.problem })
      return null
    }
    return cloud
  }

  api.get("/v1/public/invoices/:token", async (c) => {
    const here = open(c)
    const token = c.req.param("token")
    const found = here && TOKEN.test(token) ? await invoiceByToken(here.db, token) : null
    if (!found) return unavailable(c)
    // The books' ID is ours to keep. The rest of what is answered is named, so nothing else can slip in.
    const { books_id: _books, ...invoice } = found.invoice
    const { status, settled_outside, payment_link } = found
    const due = Math.max(invoice.total - settled_outside, 0)
    const report_to = here!.reportTo
    return c.json<PublicInvoiceAnswer>({ invoice, status, settled_outside, due, payment_link, report_to })
  })

  // Takes no body, so none is read.
  api.post("/v1/public/invoices/:token/viewed", async (c) => {
    const db = open(c)?.db
    if (!db) return unavailable(c)
    if (c.req.header("origin") !== new URL(c.req.url).origin)
      return fail(c, 403, "foreign_origin", "This request came from another site.")
    const token = c.req.param("token")
    if (!TOKEN.test(token) || !(await markViewed(db, token))) return unavailable(c)
    return c.json<OkAnswer>({ ok: true })
  })
}
