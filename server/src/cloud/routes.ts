// Accounts: who may sign in, by a code sent to their email, and who's signed in. Everyone who asks for a
// code gets the same work and the same answer, so nobody can find out who's invited.

import type { D1Database } from "@cloudflare/workers-types"
import type { CloudStatusAnswer } from "@open-invoice/shared"
import { createHash, createHmac } from "node:crypto"
import type { Context, Hono, MiddlewareHandler } from "hono"
import type { Log } from "../calls.ts"
import type { CloudConfig } from "../config.ts"
import { deleteAccount, deleteExpiredSessions, ensureBusiness } from "../db/accounts.ts"
import { failureCode, type Mailer } from "../email/mailer.ts"
import { signInEmail } from "../email/signInEmail.ts"
import type { Pdf } from "../pdf/pdf.ts"
import { networkBucket, readEmail } from "./address.ts"
import { invoiceRoutes } from "./invoices.ts"
import { newCode, take, tryCode } from "./limits.ts"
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

// Not six digits, so it can't match: an uninvited address is checked like any other and always refused.
const NO_CODE = "uninvited"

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
      const { createAuth, APIError } = await import("./auth.ts")
      return { api: createAuth(db, secret, () => report(500, "auth")).api, APIError }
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

  // Counts this send or try, or gives the refusal.
  async function limited(c: Context, cloud: Cloud, kind: "send" | "try", email: string) {
    const keys = {
      network: cloud.hash(networkBucket(c.req.header("cf-connecting-ip"))),
      address: cloud.hash(email),
    }
    const wait = await take(cloud.db, kind, keys, now())
    if (wait === null) return null
    c.header("Retry-After", String(wait))
    return fail(c, 429, "rate_limited", "Too many tries. Wait a while, then try again.")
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
        const refused = await limited(c, cloud, "send", email)
        if (refused) return refused
        const { api } = await cloud.auth()
        // Made and stored for any address; only an invited one is sent it.
        const code = await api.createVerificationOTP({ body: { email, type: "sign-in" } })
        await newCode(cloud.db, cloud.hash(email), now())
        if (cloud.invited.has(email))
          cloud.later(
            cloud.mailer
              .send(signInEmail(email, code))
              .catch((error: unknown) => report(500, "email_failed", { code: failureCode(error) })),
          )
        return c.json({ ok: true })
      }),
    )

    api.post(
      "/v1/cloud/sign-in",
      route(async (c, cloud) => {
        const body = await fields(c, "email", "code")
        if (body.refused) return body.refused
        const email = readEmail(body.record.email)
        const { code } = body.record
        if (!email || !/^\d{6}$/.test(code)) return invalid(c)
        const refused = await limited(c, cloud, "try", email)
        if (refused) return refused

        // One answer for a wrong, used or expired code, too many tries, and an address with no invite.
        const wrong = () => fail(c, 401, "wrong_code", "That code is wrong or has expired. Ask for a new one.")
        if (!(await tryCode(cloud.db, cloud.hash(email), now()))) return wrong()
        const { api, APIError } = await cloud.auth()
        let signedIn
        try {
          signedIn = await api.signInEmailOTP({
            body: { email, otp: cloud.invited.has(email) ? code : NO_CODE },
            returnHeaders: true,
          })
        } catch (error) {
          if (error instanceof APIError && error.statusCode < 500) return wrong()
          throw error
        }
        await ensureBusiness(cloud.db, signedIn.response.user.id)
        await deleteExpiredSessions(cloud.db, now())
        for (const value of signedIn.headers.getSetCookie()) c.header("Set-Cookie", value, { append: true })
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
