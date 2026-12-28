// Accounts: who may sign in, by a code sent to their email, and who's signed in. Everyone who asks for a
// code gets the same work and the same answer, so nobody can find out who's invited. Each request has its
// own code, which only that request can try.

import type { D1Database } from "@cloudflare/workers-types"
import type { CloudStatusAnswer, CodeAnswer } from "@open-invoice/shared"
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto"
import type { Context, Hono, MiddlewareHandler } from "hono"
import type { Log } from "../calls.ts"
import type { CloudConfig } from "../config.ts"
import { deleteAccount, deleteExpiredSessions, ensureBusiness } from "../db/accounts.ts"
import { failureCode, type Mailer } from "../email/mailer.ts"
import { signInEmail } from "../email/signInEmail.ts"
import type { Pdf } from "../pdf/pdf.ts"
import { networkBucket, readEmail } from "./address.ts"
import { invoiceRoutes } from "./invoices.ts"
import { forgetBrowser, knownBrowser, rememberBrowser } from "./knownBrowser.ts"
import { newCode, sendCounts, take, tryCode, tryCounts, useCode } from "./limits.ts"
import { publicRoutes } from "./publicInvoices.ts"
import { fail, invalid, readObject } from "./replies.ts"

// What the cloud needs from where it runs. A missing one is a wrong setting.
export type CloudServices = {
  db: D1Database | undefined
  mailer: Mailer | null
  // Without it, an invoice is emailed with its link alone.
  pdf?: Pdf | null
  // Keeps work going after the response: a sign-in code takes no time anyone can measure, and an invoice's
  // email is finished even if the person who asked has gone.
  later: (work: Promise<unknown>) => void
}

const MAX_BODY = 1024

// Four letters from 16 that aren't taken for one another, or for digits.
const LABEL_LETTERS = "ACDEFHJKMNPRTWXY"
const newLabel = () => Array.from(randomBytes(4), (byte) => LABEL_LETTERS[byte % LABEL_LETTERS.length]).join("")

// randomInt has no modulo bias.
const newSignInCode = () => String(randomInt(100_000_000)).padStart(8, "0")

// Each round lets at least one through, and no address has many more codes than this at once.
const SESSION_TRIES = 15

export type BusinessEnv = { Variables: { db: D1Database; businessId: string; account: string } }

export function createCloud({
  config,
  invoiceOrigin = null,
  services,
  now,
  log,
}: {
  config: CloudConfig
  invoiceOrigin?: string | null
  services: CloudServices | undefined
  now: () => number
  log: Log
}) {
  const report = (status: number, error: string, more: Record<string, unknown> = {}) =>
    log({ time: new Date(now()).toISOString(), status, error, ...more })

  // The cloud when it's on, "off", or which setting is wrong.
  function read() {
    if (config === null) return "off"
    if ("problem" in config) return { problem: config.problem }
    if (!services?.db) return { problem: "The DB binding is missing." }
    if (!services.mailer) return { problem: "The EMAIL binding is missing." }
    const { db, mailer, later, pdf = null } = services as CloudServices & { db: D1Database; mailer: Mailer }
    const reportTo = config.reportTo ?? null
    const invited = new Set(config.invited)
    const { secret } = config
    let auth: Promise<Awaited<ReturnType<typeof load>>> | undefined
    const load = async () => {
      const { createAuth } = await import("./auth.ts")
      return { api: createAuth(db, secret, () => report(500, "auth")).api }
    }
    return {
      db,
      mailer,
      later,
      pdf,
      reportTo,
      invited,
      auth: () => (auth ??= load()),
      hash: (value: string) => createHmac("sha256", secret).update(value).digest("hex"),
    }
  }

  const cloud = read()
  type Cloud = Exclude<ReturnType<typeof read>, string | { problem: string }>

  const unavailable = (c: Context) => {
    if (cloud === "off") return fail(c, 503, "cloud_off", "The cloud is off on this server.")
    report(500, "bad_config", { reason: (cloud as { problem: string }).problem })
    return fail(c, 500, "bad_config", "The server's settings are wrong. Its log says which.")
  }

  // A browser says where a request that changes something comes from. It must be here.
  const foreign = (c: Context) =>
    !["GET", "HEAD"].includes(c.req.method) && c.req.header("origin") !== new URL(c.req.url).origin

  const refuseForeign = (c: Context) => fail(c, 403, "foreign_origin", "This request came from another site.")

  const signedOut = (c: Context) => fail(c, 401, "not_signed_in", "Sign in first.")

  // A route that needs the cloud on, and this origin if it changes something.
  const route = (handle: (c: Context, cloud: Cloud) => Promise<Response>) => async (c: Context) => {
    if (typeof cloud === "string" || "problem" in cloud) return unavailable(c)
    if (foreign(c)) return refuseForeign(c)
    return handle(c, cloud)
  }

  // The session's user, if it's still invited.
  async function userOf(c: Context, cloud: Cloud) {
    const cookie = c.req.header("cookie")
    // Without a session cookie there's nothing to look up.
    if (!cookie?.includes("session_token")) return null
    const { api } = await cloud.auth()
    const session = await api.getSession({ headers: new Headers({ cookie }) })
    return session && cloud.invited.has(session.user.email) ? session.user : null
  }

  // Ends the session and has the browser drop its cookie.
  async function signOut(c: Context, cloud: Cloud) {
    const { api } = await cloud.auth()
    const { headers } = await api.signOut({
      headers: new Headers({ cookie: c.req.header("cookie") ?? "" }),
      returnHeaders: true,
    })
    for (const value of headers.getSetCookie()) c.header("Set-Cookie", value, { append: true })
    return c.json({ ok: true })
  }

  // A JSON object with these text fields and no others, or the response that says why not.
  async function fields<Name extends string>(c: Context, ...names: Name[]) {
    const body = await readObject(c, MAX_BODY, names)
    // These routes say no more than that it isn't valid.
    if (body.refused) return { refused: body.refused.status === 413 ? body.refused : invalid(c) }
    const record = body.record as Record<Name, string>
    return names.every((name) => typeof record[name] === "string") ? { record } : { refused: invalid(c) }
  }

  const networkOf = (c: Context, cloud: Cloud) => cloud.hash(networkBucket(c.req.header("cf-connecting-ip")))

  // How a request and its code are stored. The code's hash holds for one request and one address.
  const requestHash = (cloud: Cloud, request: string) => cloud.hash(`request\n${request}`)
  const codeHash = (cloud: Cloud, request: string, address: string, code: string) =>
    cloud.hash(`code\n${request}\n${address}\n${code}`)

  // Counts this send or try, or gives the refusal.
  async function limited(c: Context, cloud: Cloud, counts: Parameters<typeof take>[1]) {
    const wait = await take(cloud.db, counts, now())
    if (wait === null) return null
    c.header("Retry-After", String(wait))
    return fail(c, 429, "rate_limited", "Too many tries. Wait a while, then try again.")
  }

  // Better Auth makes the session and its cookie, from a code of its own that's used here at once and never
  // leaves. It keeps one for each address and takes it once, so of two sign-ins at once one can miss: ask again.
  async function sessionFor(cloud: Cloud, email: string) {
    const { api } = await cloud.auth()
    for (let attempt = 1; ; attempt++) {
      try {
        const otp = await api.createVerificationOTP({ body: { email, type: "sign-in" } })
        return await api.signInEmailOTP({ body: { email, otp }, returnHeaders: true })
      } catch (error) {
        if (attempt === SESSION_TRIES) throw error
        // Apart, so they don't meet again.
        await new Promise((resolve) => setTimeout(resolve, Math.random() * 40 * attempt))
      }
    }
  }

  function routes(api: Hono) {
    const emails = typeof cloud === "string" || "problem" in cloud ? null : cloud
    invoiceRoutes(api, requireBusiness, { invoiceOrigin, emails, now, log })
    publicRoutes(api, { cloud, invoiceOrigin, now, log })

    api.get("/v1/cloud/status", async (c) => {
      if (cloud === "off") return c.json<CloudStatusAnswer>({ on: false, email: null, business_id: null })
      if ("problem" in cloud) return unavailable(c)
      const user = await userOf(c, cloud)
      return c.json<CloudStatusAnswer>({
        on: true,
        email: user?.email ?? null,
        // So the app knows which account it's talking to.
        business_id: user ? await ensureBusiness(cloud.db, user.id) : null,
      })
    })

    api.post(
      "/v1/cloud/code",
      route(async (c, cloud) => {
        const body = await fields(c, "email")
        if (body.refused) return body.refused
        const email = readEmail(body.record.email)
        if (!email) return invalid(c)
        const address = cloud.hash(email)
        const browser = knownBrowser(c, cloud.hash, address, now())
        const refused = await limited(c, cloud, sendCounts(networkOf(c, cloud), address, browser))
        if (refused) return refused
        const request = randomBytes(32).toString("base64url")
        const code = newSignInCode()
        const label = newLabel()
        // Made and stored for any address; only an invited one is sent it.
        const stored = { request: requestHash(cloud, request), address, code: codeHash(cloud, request, address, code) }
        await newCode(cloud.db, stored, now())
        if (cloud.invited.has(email))
          cloud.later(
            cloud.mailer
              .send(signInEmail(email, code, label))
              .catch((error: unknown) => report(500, "email_failed", { code: failureCode(error) })),
          )
        return c.json<CodeAnswer>({ ok: true, request, label })
      }),
    )

    api.post(
      "/v1/cloud/sign-in",
      route(async (c, cloud) => {
        const body = await fields(c, "email", "code", "request")
        if (body.refused) return body.refused
        const email = readEmail(body.record.email)
        const code = body.record.code.replace(/\s/g, "")
        const { request } = body.record
        if (!email || !/^\d{8}$/.test(code) || !/^[A-Za-z0-9_-]{43}$/.test(request)) return invalid(c)
        const refused = await limited(c, cloud, tryCounts(networkOf(c, cloud)))
        if (refused) return refused

        // One answer for a wrong, used or expired code, too many tries, a request that's unknown or was made
        // for another address, and an address with no invite.
        const wrong = () => fail(c, 401, "wrong_code", "That code is wrong or has expired. Ask for a new one.")
        const address = cloud.hash(email)
        const stored = await tryCode(cloud.db, requestHash(cloud, request), address, now())
        if (stored === null) return wrong()
        const given = codeHash(cloud, request, address, code)
        if (!timingSafeEqual(Buffer.from(given), Buffer.from(stored))) return wrong()
        if (!(await useCode(cloud.db, requestHash(cloud, request)))) return wrong()
        if (!cloud.invited.has(email)) return wrong()

        const signedIn = await sessionFor(cloud, email)
        await ensureBusiness(cloud.db, signedIn.response.user.id)
        await deleteExpiredSessions(cloud.db, now())
        for (const value of signedIn.headers.getSetCookie()) c.header("Set-Cookie", value, { append: true })
        rememberBrowser(c, cloud.hash, address, now())
        return c.json({ email })
      }),
    )

    api.post("/v1/cloud/sign-out", route(signOut))

    api.delete(
      "/v1/cloud/account",
      route(async (c, cloud) => {
        const user = await userOf(c, cloud)
        if (!user) return signedOut(c)
        await deleteAccount(cloud.db, {
          userId: user.id,
          // How Better Auth names the address's code when it stores a hashed identifier.
          codeIdentifier: createHash("sha256").update(`sign-in-otp-${user.email}`).digest("base64url"),
          addressHash: cloud.hash(user.email),
        })
        forgetBrowser(c, cloud.hash, cloud.hash(user.email))
        return signOut(c, cloud)
      }),
    )
  }

  // For routes that act on the signed-in business. A stopped one passes: what can't be done once stopped is
  // checked where it's written.
  const requireBusiness: MiddlewareHandler<BusinessEnv> = async (c, next) => {
    if (typeof cloud === "string" || "problem" in cloud) return unavailable(c)
    if (foreign(c)) return refuseForeign(c)
    const user = await userOf(c, cloud)
    if (!user) return signedOut(c)
    c.set("db", cloud.db)
    c.set("businessId", await ensureBusiness(cloud.db, user.id))
    // For an email's Reply-To, when the invoice has no address.
    c.set("account", user.email)
    await next()
  }

  return { routes, requireBusiness }
}
