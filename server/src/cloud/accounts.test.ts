// Sign-in, sessions and leaving, against D1. Better Auth reads the real clock, so the tests fake Date.

import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types"
import { getMigrations } from "better-auth/db/migration"
import { Hono } from "hono"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createApp } from "../app.ts"
import { readConfig } from "../config.ts"
import { ensureBusiness } from "../db/accounts.ts"
import { stopBusiness } from "../db/businesses.ts"
import { claimEmail } from "../db/emails.ts"
import { addEvent } from "../db/events.ts"
import { saveSentInvoice } from "../db/invoices.ts"
import { openLink } from "../db/links.ts"
import { changed, rows, SMALL_LOGO } from "../db/testInvoices.ts"
import type { Email } from "../email/mailer.ts"
import { NO_LIMITS } from "../limits.ts"
import { testD1 } from "../testD1.ts"
import { authOptions } from "./auth.ts"
import { takeSend } from "./limits.ts"
import { createCloud } from "./routes.ts"

const SECRET = "test-auth-secret-aaaaaaaaaaaaaaaaaaaa"
const ADA = "ada@example.com"
const BOB = "bob@example.com"
const EVE = "eve@example.com"
const ORIGIN = "http://localhost"
const START = Date.UTC(2026, 11, 26, 12, 0, 0)
const ENV = { AUTH_SECRET: SECRET, INVITED_EMAILS: ` ${ADA.toUpperCase()} , ${BOB}`, EMAIL_FROM: "hi@example.com" }

const TABLES = [
  "events",
  "invoice_emails",
  "invoice_links",
  "sent_logos",
  "sent_invoices",
  "cloud_sends",
  "cloud_emails",
  "businesses",
  "verification",
  "cloud_codes",
  "cloud_limits",
  "session",
  "account",
  "user",
]

let db: D1Database
let close: () => Promise<void>

beforeAll(async () => {
  ;({ db, close } = await testD1())
})
afterAll(() => close())
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(START)
  await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
})
afterEach(() => {
  vi.useRealTimers()
})

const later = (seconds: number) => vi.setSystemTime(Date.now() + seconds * 1000)
const all = (table: string) => rows(db, `"${table}"`)

// Better Auth clears expired codes now and then, on whichever request comes first.
const CLEANUP = /"expiresAt" < /

// The statements a request ran, as written.
function recording(statements: string[]) {
  return {
    prepare: (sql: string): D1PreparedStatement => {
      statements.push(sql)
      return db.prepare(sql)
    },
    batch: db.batch.bind(db),
    exec: db.exec.bind(db),
  } as unknown as D1Database
}

type Options = { env?: Record<string, string>; database?: D1Database; send?: (email: Email) => Promise<string | null>; mail?: boolean }

function setup({ env = ENV, database = db, send, mail = true }: Options = {}) {
  const sent: Email[] = []
  const work: Promise<unknown>[] = []
  const lines: Record<string, unknown>[] = []
  const services = {
    db: database,
    mailer: mail ? { send: send ?? (async (email: Email) => (sent.push(email), null)) } : null,
    later: (promise: Promise<unknown>) => void work.push(promise),
  }
  const config = readConfig(env)
  const log = (entry: Record<string, unknown>) => void lines.push(entry)
  const app = createApp({ config, provider: null, limits: NO_LIMITS, cloud: services, now: Date.now, log })

  const ask = (
    method: string,
    path: string,
    { body, cookie, ip, origin = ORIGIN }: { body?: unknown; cookie?: string; ip?: string; origin?: string | null } = {},
  ) =>
    app.request(`/api/v1/cloud/${path}`, {
      method,
      headers: {
        ...(origin === null ? {} : { origin }),
        ...(cookie ? { cookie } : {}),
        ...(ip ? { "cf-connecting-ip": ip } : {}),
      },
      body: body === undefined || typeof body === "string" ? body : JSON.stringify(body),
    })

  const requestCode = (email: string, ip?: string) => ask("POST", "code", { body: { email }, ip })
  const signInWith = (email: string, code: string, ip?: string) => ask("POST", "sign-in", { body: { email, code }, ip })

  async function codeFor(email: string, ip?: string) {
    expect((await requestCode(email, ip)).status).toBe(200)
    await Promise.all(work)
    return /\d{6}/.exec(sent.findLast((one) => one.to === email)!.subject)![0]
  }

  async function signIn(email: string) {
    const response = await signInWith(email, await codeFor(email))
    expect(response.status).toBe(200)
    return cookieOf(response)
  }

  const who = async (cookie?: string) => ((await (await ask("GET", "status", { cookie })).json()) as { email: string }).email

  return { app, ask, config, services, sent, work, lines, requestCode, signInWith, codeFor, signIn, who }
}

const cookieOf = (response: Response) => response.headers.getSetCookie()[0].split(";")[0]
const wrongFor = (code: string) => (code === "000000" ? "111111" : "000000")

async function seen(response: Response) {
  return { status: response.status, headers: [...response.headers], body: await response.text() }
}

async function refusal(response: Response) {
  const body = (await response.json()) as { error: string; message: string }
  expect(Object.keys(body)).toEqual(["error", "message"])
  expect(response.headers.get("cache-control")).toBe("no-store")
  return [response.status, body.error]
}

const ROUTES = [
  ["POST", "code"],
  ["POST", "sign-in"],
  ["POST", "sign-out"],
  ["DELETE", "account"],
] as const

describe("the tables", () => {
  it("are what Better Auth expects for these settings", async () => {
    const plan = await getMigrations(authOptions(db, SECRET, () => {}))
    expect(plan.toBeCreated).toEqual([])
    expect(plan.toBeAdded).toEqual([])
    expect(plan.toBeAddedIndexes).toEqual([])
    expect(plan.unsafeChanges).toEqual([])
  })
})

describe("the settings", () => {
  it("leave the cloud off with none set", async () => {
    const { ask } = setup({ env: {} })
    expect(await (await ask("GET", "status")).json()).toEqual({ on: false, email: null, business_id: null })
    for (const [method, path] of ROUTES) expect(await refusal(await ask(method, path))).toEqual([503, "cloud_off"])
  })

  it("break only the cloud when some are missing or bad, and the log names the setting", async () => {
    const bad: [Record<string, string>, string][] = [
      [{ ...ENV, AUTH_SECRET: "" }, "AUTH_SECRET"],
      [{ ...ENV, INVITED_EMAILS: "" }, "INVITED_EMAILS"],
      [{ ...ENV, EMAIL_FROM: "" }, "EMAIL_FROM"],
      [{ ...ENV, AUTH_SECRET: "short-secret-value" }, "AUTH_SECRET"],
      [{ ...ENV, INVITED_EMAILS: `${ADA},not-an-address` }, "Entry 2 in INVITED_EMAILS"],
      [{ ...ENV, INVITED_EMAILS: " , " }, "INVITED_EMAILS"],
      [{ ...ENV, EMAIL_FROM: "Ada <ada@example.com>" }, "EMAIL_FROM"],
      [{ ...ENV, REPORT_EMAIL: "Abuse <abuse@example.com>" }, "REPORT_EMAIL"],
    ]
    for (const [env, named] of bad) {
      const { app, ask, lines } = setup({ env })
      for (const [method, path] of [["GET", "status"], ...ROUTES])
        expect(await refusal(await ask(method, path))).toEqual([500, "bad_config"])
      expect(JSON.stringify(lines)).toContain(named)
      for (const value of Object.values(env).filter((value) => value.trim().length > 3))
        expect(JSON.stringify(lines)).not.toContain(value)
      expect((await app.request("/api/health")).status).toBe(200)
      expect((await app.request("/api/v1/assistant/status")).status).toBe(200)
    }
  })

  it("count a missing EMAIL binding as wrong", async () => {
    const { ask, lines } = setup({ mail: false })
    expect(await refusal(await ask("POST", "code", { body: { email: ADA } }))).toEqual([500, "bad_config"])
    expect(JSON.stringify(lines)).toContain("EMAIL binding")
  })
})

describe("asking for a code", () => {
  it("answers everyone the same, with the same statements, and emails only the invited", async () => {
    const statements: string[] = []
    const { requestCode, sent, work } = setup({ database: recording(statements) })
    const run = async (email: string) => {
      statements.length = 0
      const answer = await seen(await requestCode(email, `192.0.2.${email === ADA ? 1 : 2}`))
      return { answer, statements: statements.filter((sql) => !CLEANUP.test(sql)) }
    }
    await run(BOB)
    const invited = await run(ADA)
    const uninvited = await run(EVE)
    expect(uninvited).toEqual(invited)
    expect(invited.answer.status).toBe(200)
    await Promise.all(work)
    expect(sent.map((email) => email.to)).toEqual([BOB, ADA])
  })

  it("checks an invited and an uninvited address with the same statements", async () => {
    const statements: string[] = []
    const { requestCode, codeFor, signInWith } = setup({ database: recording(statements) })
    const code = await codeFor(ADA)
    await requestCode(EVE)
    const run = async (email: string) => {
      statements.length = 0
      const answer = await seen(await signInWith(email, wrongFor(code)))
      return { answer, statements: statements.filter((sql) => !CLEANUP.test(sql)) }
    }
    expect(await run(EVE)).toEqual(await run(ADA))
  })

  it("sends after answering", async () => {
    let finish = () => {}
    const { requestCode, work } = setup({ send: () => new Promise<null>((resolve) => (finish = () => resolve(null))) })
    expect((await requestCode(ADA)).status).toBe(200)
    expect(work).toHaveLength(1)
    finish()
    await work[0]
  })

  it("answers the same when the send fails, and logs a code with no address", async () => {
    const { requestCode, work, lines } = setup({
      send: async () => {
        throw Object.assign(new Error(`no ${ADA}`), { code: "E_SENDER_DOMAIN_NOT_AVAILABLE" })
      },
    })
    expect((await requestCode(ADA)).status).toBe(200)
    await Promise.all(work)
    expect(lines).toMatchObject([{ error: "email_failed", code: "E_SENDER_DOMAIN_NOT_AVAILABLE" }])
    expect(JSON.stringify(lines)).not.toContain(ADA)
  })

  it("stores no address and no code as typed", async () => {
    const { codeFor, requestCode } = setup()
    const code = await codeFor(ADA, "203.0.113.9")
    await requestCode(EVE, "203.0.113.9")
    const stored = JSON.stringify(await Promise.all(TABLES.map(all)))
    for (const secret of [ADA, EVE, "203.0.113.9", `"${code}`]) expect(stored).not.toContain(secret)
  })

  it("takes only an address", async () => {
    const { ask } = setup()
    for (const body of ["", "no", "[]", "null", {}, { email: 5 }, { email: "ada" }, { email: ADA, name: "Ada" }])
      expect(await refusal(await ask("POST", "code", { body }))).toEqual([400, "invalid_request"])
    expect(await refusal(await ask("POST", "code", { body: "x".repeat(1025) }))).toEqual([413, "too_large"])
    expect(await all("cloud_limits")).toEqual([])
  })

  it("survives several at once", async () => {
    const { requestCode } = setup()
    const answers = await Promise.all([1, 2, 3, 4].map(() => requestCode(ADA)))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200, 200])
    expect(await all("verification")).toHaveLength(1)
  })
})

describe("signing in", () => {
  it("gives a secure cookie for 30 days, and makes one business", async () => {
    const { codeFor, signInWith, who } = setup()
    const code = await codeFor(ADA)
    const response = await signInWith(` ${ADA.toUpperCase()}`, code)
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ email: ADA })
    const cookies = response.headers.getSetCookie()
    expect(cookies).toHaveLength(1)
    const [pair, ...flags] = cookies[0].split("; ")
    expect(pair).toMatch(/^__Secure-better-auth\.session_token=./)
    expect(flags.sort()).toEqual(["HttpOnly", "Max-Age=2592000", "Path=/", "SameSite=Lax", "Secure"])
    expect(await who(pair)).toBe(ADA)
    expect(await all("user")).toHaveLength(1)
    expect(await all("businesses")).toMatchObject([{ name: "My business" }])
    expect(await all("session")).toMatchObject([{ ipAddress: "", userAgent: "" }])
    expect(await all("account")).toEqual([])
  })

  it("keeps one user and one business over later sign-ins", async () => {
    const { signIn } = setup()
    await signIn(ADA)
    await signIn(ADA)
    expect(await all("user")).toHaveLength(1)
    expect(await all("businesses")).toHaveLength(1)
    expect(await all("session")).toHaveLength(2)
  })

  it("says which business the session is for, and none when signed out", async () => {
    const { signIn, ask } = setup()
    const status = async (cookie?: string) => (await ask("GET", "status", { cookie })).json()
    expect(await status()).toEqual({ on: true, email: null, business_id: null })
    const cookie = await signIn(ADA)
    const [business] = await all("businesses")
    expect(await status(cookie)).toEqual({ on: true, email: ADA, business_id: business.business_id })
    await ask("POST", "sign-out", { cookie })
    expect(await status(cookie)).toEqual({ on: true, email: null, business_id: null })
  })

  it("ends a session after 30 days, however much it's used", async () => {
    const { signIn, who } = setup()
    const cookie = await signIn(ADA)
    later(29 * 86_400)
    expect(await who(cookie)).toBe(ADA)
    later(86_400 + 1)
    expect(await who(cookie)).toBeNull()
  })

  it("answers a wrong, used, replaced, expired or uninvited code the same", async () => {
    const { requestCode, codeFor, signInWith } = setup()
    const code = await codeFor(ADA)
    const wrong = await seen(await signInWith(ADA, wrongFor(code)))
    expect(wrong.status).toBe(401)
    expect(JSON.parse(wrong.body).error).toBe("wrong_code")

    await requestCode(EVE)
    expect(await seen(await signInWith(EVE, code))).toEqual(wrong)
    // Never asked for.
    expect(await seen(await signInWith(BOB, code))).toEqual(wrong)

    expect((await signInWith(ADA, code)).status).toBe(200)
    expect(await seen(await signInWith(ADA, code))).toEqual(wrong)

    const old = await codeFor(ADA)
    let next = await codeFor(ADA)
    while (next === old) next = await codeFor(ADA)
    expect(await seen(await signInWith(ADA, old))).toEqual(wrong)
    expect((await signInWith(ADA, next)).status).toBe(200)

    const stale = await codeFor(BOB)
    later(601)
    expect(await seen(await signInWith(BOB, stale))).toEqual(wrong)
    expect(await all("user")).toHaveLength(1)
  })

  it("allows three tries, and a new code three more", async () => {
    const { codeFor, signInWith } = setup()
    let code = await codeFor(ADA)
    for (let i = 0; i < 2; i++) await signInWith(ADA, wrongFor(code))
    expect((await signInWith(ADA, code)).status).toBe(200)
    code = await codeFor(ADA)
    for (let i = 0; i < 3; i++) await signInWith(ADA, wrongFor(code))
    expect((await signInWith(ADA, code)).status).toBe(401)
    code = await codeFor(ADA)
    expect((await signInWith(ADA, code)).status).toBe(200)
  })

  it("lets no more than three of many guesses at once reach the code", async () => {
    const statements: string[] = []
    const { codeFor, signInWith } = setup({ database: recording(statements) })
    const code = await codeFor(ADA)
    statements.length = 0
    const guesses = await Promise.all(Array.from({ length: 9 }, () => signInWith(ADA, wrongFor(code))))
    expect(guesses.map((guess) => guess.status)).toEqual(Array(9).fill(401))
    expect(await all("cloud_codes")).toMatchObject([{ tries: 3 }])
    // Our count comes first: with no try left, Better Auth's table isn't even read.
    statements.length = 0
    expect((await signInWith(ADA, code)).status).toBe(401)
    expect(statements.join()).toContain("cloud_codes")
    expect(statements.join()).not.toContain("verification")
  })

  it("takes one code once when used twice at once, and makes one user and business", async () => {
    const { codeFor, signInWith } = setup()
    for (let round = 0; round < 3; round++) {
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      const code = await codeFor(ADA)
      const both = await Promise.all([signInWith(ADA, code), signInWith(ADA, code)])
      expect(both.map((one) => one.status).sort()).toEqual([200, 401])
      expect(await all("user")).toHaveLength(1)
      expect(await all("session")).toHaveLength(1)
      expect(await all("businesses")).toHaveLength(1)
    }
  })

  it("makes one business for one account, however many ask", async () => {
    const { signIn } = setup()
    await signIn(ADA)
    await db.prepare("DELETE FROM businesses").run()
    const [user] = await all("user")
    const made = await Promise.all(Array.from({ length: 10 }, () => ensureBusiness(db, user.id as string)))
    expect(new Set(made).size).toBe(1)
    expect(await all("businesses")).toHaveLength(1)
  })

  it("takes only an address and six digits", async () => {
    const { ask } = setup()
    for (const body of [
      {},
      { email: ADA },
      { email: ADA, code: 123456 },
      { email: ADA, code: "12345" },
      { email: ADA, code: "1234567" },
      { email: "ada", code: "123456" },
      { email: ADA, code: "123456", name: "Ada" },
    ])
      expect(await refusal(await ask("POST", "sign-in", { body }))).toEqual([400, "invalid_request"])
  })

  it("logs no address, code, cookie or token", async () => {
    const { codeFor, signInWith, ask, lines } = setup()
    const code = await codeFor(ADA)
    await signInWith(ADA, wrongFor(code))
    const cookie = cookieOf(await signInWith(ADA, code))
    await ask("DELETE", "account", { cookie })
    expect(lines).toEqual([])
  })
})

describe("the limits", () => {
  const hourLeft = async (response: Response) => {
    expect(await refusal(response.clone())).toEqual([429, "rate_limited"])
    return Number(response.headers.get("retry-after"))
  }

  it("send five codes an hour to an address, invited or not", async () => {
    for (const email of [ADA, EVE]) {
      vi.setSystemTime(START + 1_800_000)
      const { requestCode } = setup()
      for (let i = 0; i < 5; i++) expect((await requestCode(email, `192.0.2.${i}`)).status).toBe(200)
      expect(await hourLeft(await requestCode(email, "192.0.2.99"))).toBe(1800)
      later(1800)
      expect((await requestCode(email)).status).toBe(200)
    }
  })

  it("send twenty codes an hour for one network address", async () => {
    const { requestCode, sent, work } = setup()
    for (let i = 0; i < 20; i++) expect((await requestCode(`user${i}@example.com`, "2001:db8::1")).status).toBe(200)
    expect(await hourLeft(await requestCode(ADA, "2001:db8::2"))).toBe(3600)
    expect((await requestCode(ADA, "2001:db8:0:1::1")).status).toBe(200)
    // The refused one didn't count against the address.
    for (let i = 0; i < 4; i++) expect((await requestCode(ADA, "192.0.2.1")).status).toBe(200)
    await Promise.all(work)
    expect(sent).toHaveLength(5)
  })

  it("count requests with no network address together", async () => {
    const { requestCode } = setup()
    for (let i = 0; i < 20; i++) await requestCode(`user${i}@example.com`)
    await hourLeft(await requestCode(ADA))
  })

  it("never let more through, however many ask at once", async () => {
    const { requestCode } = setup()
    const answers = await Promise.all(Array.from({ length: 12 }, () => requestCode(ADA)))
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(5)
    expect(answers.filter((answer) => answer.status === 429)).toHaveLength(7)
  })

  it("allow ten tries an hour for an address, and fifty for a network address", async () => {
    const { signInWith, codeFor } = setup()
    for (let i = 0; i < 10; i++) expect((await signInWith(EVE, "123456", "192.0.2.1")).status).toBe(401)
    await hourLeft(await signInWith(EVE, "123456", "192.0.2.2"))
    for (let i = 0; i < 40; i++) await signInWith(`user${i}@example.com`, "123456", "192.0.2.1")
    const code = await codeFor(ADA)
    await hourLeft(await signInWith(ADA, code, "192.0.2.1"))
    expect((await signInWith(ADA, code, "192.0.2.3")).status).toBe(200)
  })
})

describe("a session", () => {
  it("is nobody without a good cookie", async () => {
    const { who, signIn, ask } = setup()
    const cookie = await signIn(ADA)
    for (const other of [undefined, "a=b", "__Secure-better-auth.session_token=forged.forged", `${cookie}x`])
      expect(await who(other)).toBeNull()
    expect(await refusal(await ask("DELETE", "account"))).toEqual([401, "not_signed_in"])
  })

  it("ends at sign-out, and the others stay", async () => {
    const { signIn, who, ask } = setup()
    const first = await signIn(ADA)
    const second = await signIn(ADA)
    const response = await ask("POST", "sign-out", { cookie: first })
    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie().join()).toContain("__Secure-better-auth.session_token=; Max-Age=0")
    expect(await who(first)).toBeNull()
    expect(await who(second)).toBe(ADA)
    expect((await ask("POST", "sign-out")).status).toBe(200)
  })

  it("ends at the next request once the address is taken off the list", async () => {
    const cookie = await setup().signIn(ADA)
    const { who, ask, signInWith, requestCode, codeFor } = setup({ env: { ...ENV, INVITED_EMAILS: BOB } })
    expect(await who(cookie)).toBeNull()
    expect(await refusal(await ask("DELETE", "account", { cookie }))).toEqual([401, "not_signed_in"])
    expect(await all("user")).toHaveLength(1)
    // A code from before the address was taken off no longer works either.
    const code = await setup().codeFor(ADA)
    expect((await signInWith(ADA, code)).status).toBe(401)
    expect((await requestCode(ADA)).status).toBe(200)
    await codeFor(BOB)
  })

  it("gives step 4's routes the business, or 401", async () => {
    const { signIn, config, services } = setup()
    const { requireBusiness } = createCloud({ config: config.cloud, services, now: Date.now, log: () => {} })
    const app = new Hono().all("/thing", requireBusiness, (c) => c.json({ id: c.get("businessId") }))
    const cookie = await signIn(ADA)
    const [business] = await all("businesses")
    await stopBusiness(db, business.business_id as string)

    const read = await app.request("/thing", { headers: { cookie } })
    expect(await read.json()).toEqual({ id: business.business_id })
    expect((await app.request("/thing", { method: "POST", headers: { cookie, origin: ORIGIN } })).status).toBe(200)
    expect((await app.request("/thing", { method: "POST", headers: { cookie } })).status).toBe(403)
    expect((await app.request("/thing")).status).toBe(401)
  })

  it("is open to a stopped business, which can leave", async () => {
    const { signIn, who, ask } = setup()
    await signIn(ADA)
    const [business] = await all("businesses")
    await stopBusiness(db, business.business_id as string)
    const cookie = await signIn(ADA)
    expect(await who(cookie)).toBe(ADA)
    expect((await ask("DELETE", "account", { cookie })).status).toBe(200)
    expect(await all("businesses")).toEqual([])
  })
})

describe("leaving", () => {
  async function fill(businessId: string) {
    const what = changed({ logo: SMALL_LOGO })
    await saveSentInvoice(db, businessId, what)
    await openLink(db, businessId, what.invoice.document_id)
    await takeSend(db, businessId, Date.now())
    const email = { emailId: "00000000-0000-4000-8000-000000000001", documentId: what.invoice.document_id }
    await claimEmail(db, businessId, { ...email, time: Date.now() })
    await addEvent(db, businessId, { type: "viewed", document_id: what.invoice.document_id })
  }

  it("deletes everything of the account and nothing of another's", async () => {
    const { signIn, who, ask, codeFor } = setup()
    const ada = await signIn(ADA)
    const again = await signIn(ADA)
    const bob = await signIn(BOB)
    const businesses = await all("businesses")
    for (const business of businesses) await fill(business.business_id as string)
    await codeFor(ADA)
    await codeFor(BOB)
    const before = Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, await all(table)])))

    const response = await ask("DELETE", "account", { cookie: ada })
    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie().join()).toContain("Max-Age=0")

    for (const table of ["events", "invoice_emails", "invoice_links", "sent_logos", "sent_invoices", "cloud_sends", "cloud_emails", "businesses", "user", "session", "verification", "cloud_codes"]) {
      expect(before[table].length, table).toBeGreaterThan(1)
      expect(await all(table), table).toHaveLength(1)
    }
    expect((await all("user"))[0].email).toBe(BOB)
    expect(await who(ada)).toBeNull()
    expect(await who(again)).toBeNull()
    expect(await who(bob)).toBe(BOB)
  })

  // A new table with a business or a user in it has to be added to the batch and to this test.
  it("knows every table", async () => {
    const found = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT GLOB 'sqlite_*' AND name NOT GLOB '_cf_*'")
      .all<{ name: string }>()
    expect(found.results.map((row) => row.name).sort()).toEqual(
      [...TABLES, "assistant_tokens", "assistant_uses"].sort(),
    )
  })
})

describe("only these routes", () => {
  it("refuse a change from another origin, before doing anything", async () => {
    const { signIn, ask, who } = setup()
    const cookie = await signIn(ADA)
    const before = await all("cloud_limits")
    for (const [method, path] of ROUTES)
      for (const origin of [null, "null", "https://evil.example", "http://localhost:5173", "https://localhost"])
        expect(await refusal(await ask(method, path, { cookie, origin, body: { email: ADA } }))).toEqual([
          403,
          "foreign_origin",
        ])
    expect(await all("cloud_limits")).toEqual(before)
    expect(await who(cookie)).toBe(ADA)
  })

  it("exist", async () => {
    const { app } = setup()
    for (const path of [
      "/api/auth/get-session",
      "/api/auth/sign-in/email-otp",
      "/api/auth/email-otp/send-verification-otp",
      "/api/auth/sign-out",
      "/api/v1/cloud/nope",
      "/api/v1/cloud/code/",
    ])
      for (const method of ["GET", "POST"])
        expect(await refusal(await app.request(path, { method, headers: { origin: ORIGIN } }))).toEqual([404, "not_found"])
    expect(await refusal(await app.request("/api/v1/cloud/code"))).toEqual([404, "not_found"])
  })

  it("keep every answer out of caches, and say nothing when the database fails", async () => {
    const { ask, lines } = setup({
      database: {
        prepare: () => {
          throw new Error(`near ${ADA}`)
        },
      } as unknown as D1Database,
    })
    expect((await ask("GET", "status")).headers.get("cache-control")).toBe("no-store")
    expect(await refusal(await ask("POST", "code", { body: { email: ADA } }))).toEqual([500, "internal"])
    expect(JSON.stringify(lines)).not.toContain(ADA)
  })
})
