// Sign-in, sessions and leaving, against D1. Better Auth reads the real clock, so the tests fake Date.

import type { D1Database, D1PreparedStatement } from "@cloudflare/workers-types"
import { betterAuth } from "better-auth"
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
import { KNOWN_ADDRESSES } from "./knownBrowser.ts"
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
  "cloud_code_requests",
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

  const requestCode = (email: string, ip?: string, cookie?: string) => ask("POST", "code", { body: { email }, ip, cookie })
  const signInWith = (email: string, { code, request }: Code, ip?: string, cookie?: string) =>
    ask("POST", "sign-in", { body: { email, code, request }, ip, cookie })

  // A network address nobody has used, so a test meets only the limits it's about.
  let networks = 0
  const elsewhere = () => `198.18.${++networks >> 8}.${networks & 255}`

  // Asks for a code, and reads it from the email when one was sent.
  async function codeFor(email: string, { ip = elsewhere(), cookie }: { ip?: string; cookie?: string } = {}) {
    const response = await requestCode(email, ip, cookie)
    expect(response.status).toBe(200)
    const { request, label } = (await response.json()) as { request: string; label: string }
    await Promise.all(work)
    const found = sent.findLast((one) => one.to === email && one.subject.includes(`(${label})`))
    const code = found ? /(\d{4}) (\d{4})/.exec(found.subject)!.slice(1).join("") : ""
    return { code, request, label }
  }

  // The response of a whole sign-in.
  async function enter(email: string, from: { ip?: string; cookie?: string } = {}) {
    const response = await signInWith(email, await codeFor(email, from), from.ip, from.cookie)
    expect(response.status).toBe(200)
    return response
  }

  const signIn = async (email: string) => cookieOf(await enter(email))
  const who = async (cookie?: string) => ((await (await ask("GET", "status", { cookie })).json()) as { email: string }).email

  return { app, ask, config, services, sent, work, lines, requestCode, signInWith, codeFor, elsewhere, enter, signIn, who }
}

type Code = { code: string; request: string }

const cookieOf = (response: Response) => response.headers.getSetCookie()[0].split(";")[0]
// The cookie that says this browser has signed in to the address before.
const browserOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .find((cookie) => cookie.startsWith("__Secure-open-invoice-browser-"))!
    .split(";")[0]
const wrongFor = ({ code, request }: Code) => ({ code: code === "00000000" ? "11111111" : "00000000", request })
// A request nobody made.
const UNKNOWN = "A".repeat(43)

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
  // Apart from what's random, what a caller can see of an answer.
  async function shape(response: Response) {
    const { status, headers, body } = await seen(response)
    return { status, headers, body: body.replace(/"request":"[\w-]{43}","label":"[A-Z]{4}"/, "random") }
  }

  it("answers everyone the same, with the same statements, and emails only the invited", async () => {
    const statements: string[] = []
    const { requestCode, sent, work } = setup({ database: recording(statements) })
    const run = async (email: string) => {
      statements.length = 0
      const answer = await shape(await requestCode(email, `192.0.2.${email === ADA ? 1 : 2}`))
      return { answer, statements: statements.filter((sql) => !CLEANUP.test(sql)) }
    }
    await run(BOB)
    const invited = await run(ADA)
    const uninvited = await run(EVE)
    expect(uninvited).toEqual(invited)
    expect(invited.answer.status).toBe(200)
    expect(invited.answer.body).toBe('{"ok":true,random}')
    // Better Auth has no part in it.
    expect(invited.statements.join()).not.toMatch(/verification|"user"/)
    await Promise.all(work)
    expect(sent.map((email) => email.to)).toEqual([BOB, ADA])
  })

  it("makes a request, an 8 digit code and a label, each new", async () => {
    const { codeFor, sent } = setup()
    const made = [await codeFor(ADA), await codeFor(ADA), await codeFor(ADA)]
    for (const { code, request, label } of made) {
      expect(code).toMatch(/^\d{8}$/)
      expect(request).toMatch(/^[A-Za-z0-9_-]{43}$/)
      expect(label).toMatch(/^[ACDEFHJKMNPRTWXY]{4}$/)
    }
    expect(new Set(made.map((one) => one.request)).size).toBe(3)
    expect(new Set(made.map((one) => one.code)).size).toBe(3)
    const { code, label } = made[2]
    expect(sent[2].subject).toBe(`${code.slice(0, 4)} ${code.slice(4)} is your Open Invoice sign-in code (${label})`)
    expect(sent[2].text).toContain(label)
  })

  it("checks an invited and an uninvited address with the same statements", async () => {
    const statements: string[] = []
    const { codeFor, signInWith } = setup({ database: recording(statements) })
    const invited = await codeFor(ADA)
    const uninvited = await codeFor(EVE)
    const run = async (email: string, code: Code) => {
      statements.length = 0
      const answer = await seen(await signInWith(email, code))
      return { answer, statements: statements.filter((sql) => !CLEANUP.test(sql)) }
    }
    expect(await run(EVE, wrongFor({ ...uninvited, code: "" }))).toEqual(await run(ADA, wrongFor(invited)))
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

  it("stores no address, network address, request or code as typed", async () => {
    const { codeFor } = setup()
    const mine = await codeFor(ADA, { ip: "203.0.113.9" })
    const other = await codeFor(EVE, { ip: "203.0.113.9" })
    const stored = JSON.stringify(await Promise.all(TABLES.map(all)))
    for (const secret of [ADA, EVE, "203.0.113.9", mine.code, mine.request, other.request])
      expect(stored).not.toContain(secret)
    expect(await all("verification")).toEqual([])
  })

  it("takes only an address", async () => {
    const { ask } = setup()
    for (const body of ["", "no", "[]", "null", {}, { email: 5 }, { email: "ada" }, { email: ADA, name: "Ada" }])
      expect(await refusal(await ask("POST", "code", { body }))).toEqual([400, "invalid_request"])
    expect(await refusal(await ask("POST", "code", { body: "x".repeat(1025) }))).toEqual([413, "too_large"])
    expect(await all("cloud_limits")).toEqual([])
  })

  it("keeps each request's code when several come at once", async () => {
    const { requestCode } = setup()
    const answers = await Promise.all([1, 2, 3].map(() => requestCode(ADA)))
    expect(answers.map((answer) => answer.status)).toEqual([200, 200, 200])
    expect(await all("cloud_code_requests")).toHaveLength(3)
  })

  it("clears the expired ones", async () => {
    const { codeFor } = setup()
    await codeFor(ADA)
    later(600)
    await codeFor(ADA)
    expect(await all("cloud_code_requests")).toHaveLength(1)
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
    expect(cookies).toHaveLength(2)
    const [pair, ...flags] = cookies[0].split("; ")
    expect(pair).toMatch(/^__Secure-better-auth\.session_token=./)
    expect(flags.sort()).toEqual(["HttpOnly", "Max-Age=2592000", "Path=/", "SameSite=Lax", "Secure"])
    expect(await who(pair)).toBe(ADA)
    expect(await all("user")).toHaveLength(1)
    expect(await all("businesses")).toMatchObject([{ name: "My business" }])
    expect(await all("session")).toMatchObject([{ ipAddress: "", userAgent: "" }])
    expect(await all("account")).toEqual([])
    expect(await all("verification")).toEqual([])
  })

  it("takes the code with spaces in it", async () => {
    const { codeFor, signInWith } = setup()
    const { code, request } = await codeFor(ADA)
    const typed = ` ${code.slice(0, 4)}\u00a0${code.slice(4)} `
    expect((await signInWith(ADA, { code: typed, request })).status).toBe(200)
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

  it("answers a wrong, used, expired, unknown, mismatched or uninvited code the same", async () => {
    const { codeFor, signInWith } = setup()
    const mine = await codeFor(ADA)
    const wrong = await seen(await signInWith(ADA, wrongFor(mine)))
    expect(wrong.status).toBe(401)
    expect(JSON.parse(wrong.body).error).toBe("wrong_code")
    const same = async (email: string, code: Code) => expect(await seen(await signInWith(email, code))).toEqual(wrong)

    const theirs = await codeFor(BOB)
    await same(ADA, { ...mine, request: UNKNOWN })
    // A request made for another address, with its own code and with this one's.
    await same(ADA, theirs)
    await same(BOB, mine)
    await same(ADA, { code: mine.code, request: theirs.request })
    // Uninvited, even with the right code.
    const eves = await codeFor(EVE)
    await db.prepare("UPDATE cloud_code_requests SET tries = 0").run()
    const taken = setup({ env: { ...ENV, INVITED_EMAILS: BOB } })
    expect(await seen(await taken.signInWith(ADA, mine))).toEqual(wrong)
    await same(EVE, { code: "12345678", request: eves.request })

    const next = await codeFor(ADA)
    expect((await signInWith(ADA, next)).status).toBe(200)
    await same(ADA, next)

    const stale = await codeFor(BOB)
    later(601)
    await same(BOB, stale)
    expect(await all("user")).toHaveLength(1)
  })

  it("lasts until the tenth minute and not on it", async () => {
    const { codeFor, signInWith } = setup()
    const first = await codeFor(ADA)
    const second = await codeFor(ADA)
    vi.setSystemTime(START + 599_999)
    expect((await signInWith(ADA, first)).status).toBe(200)
    vi.setSystemTime(START + 600_000)
    expect((await signInWith(ADA, second)).status).toBe(401)
  })

  it("allows three tries for a request, and ends only that one", async () => {
    const { codeFor, signInWith } = setup()
    const first = await codeFor(ADA)
    const second = await codeFor(ADA)
    const third = await codeFor(ADA)
    for (let i = 0; i < 2; i++) await signInWith(ADA, wrongFor(first))
    expect((await signInWith(ADA, first)).status).toBe(200)
    for (let i = 0; i < 3; i++) await signInWith(ADA, wrongFor(second))
    expect((await signInWith(ADA, second)).status).toBe(401)
    expect((await signInWith(ADA, third)).status).toBe(200)
  })

  it("lets no more than three of many guesses at once reach the code", async () => {
    const statements: string[] = []
    const { codeFor, signInWith } = setup({ database: recording(statements) })
    const code = await codeFor(ADA)
    const guesses = await Promise.all(Array.from({ length: 9 }, () => signInWith(ADA, wrongFor(code))))
    expect(guesses.map((guess) => guess.status)).toEqual(Array(9).fill(401))
    expect(await all("cloud_code_requests")).toMatchObject([{ tries: 3 }])
    // With no try left, Better Auth isn't touched.
    statements.length = 0
    expect((await signInWith(ADA, code)).status).toBe(401)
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

  it.each([2, 3])("signs in %i requests for one address that arrive together", async (count) => {
    const { codeFor, signInWith, who } = setup()
    for (let round = 0; round < 5; round++) {
      // The first round has no user yet.
      if (round % 2 === 0) await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      await db.prepare("DELETE FROM cloud_limits").run()
      const codes: Code[] = []
      for (let i = 0; i < count; i++) codes.push(await codeFor(ADA))
      const answers = await Promise.all(codes.map((code) => signInWith(ADA, code)))
      expect(answers.map((one) => one.status)).toEqual(Array(count).fill(200))
      for (const answer of answers) expect(await who(cookieOf(answer))).toBe(ADA)
      expect(await all("user")).toHaveLength(1)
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

  it("takes only an address, eight digits and a request", async () => {
    const { ask } = setup()
    const good = { email: ADA, code: "12345678", request: UNKNOWN }
    for (const body of [
      {},
      { email: ADA, code: "12345678" },
      { ...good, code: 12345678 },
      { ...good, code: "1234567" },
      { ...good, code: "123456789" },
      { ...good, code: "1234-5678" },
      { ...good, email: "ada" },
      { ...good, request: 1 },
      { ...good, request: "A".repeat(42) },
      { ...good, request: `${"A".repeat(42)}!` },
      { ...good, name: "Ada" },
    ])
      expect(await refusal(await ask("POST", "sign-in", { body }))).toEqual([400, "invalid_request"])
    expect(await all("cloud_limits")).toEqual([])
  })

  it("logs no address, code, request, cookie or token", async () => {
    const { codeFor, signInWith, ask, lines } = setup()
    const code = await codeFor(ADA)
    await signInWith(ADA, wrongFor(code))
    const cookie = cookieOf(await signInWith(ADA, code))
    await ask("DELETE", "account", { cookie })
    expect(lines).toEqual([])
  })

  it("logs none of them when Better Auth's part fails either", async () => {
    const failing = {
      prepare: (sql: string) => {
        if (/insert into "session"/i.test(sql)) throw new Error(`near ${ADA}`)
        return db.prepare(sql)
      },
      batch: db.batch.bind(db),
      exec: db.exec.bind(db),
    } as unknown as D1Database
    const { codeFor, signInWith, lines } = setup({ database: failing })
    const code = await codeFor(ADA)
    const response = await signInWith(ADA, code)
    expect(await refusal(response)).toEqual([500, "internal"])
    expect(response.headers.getSetCookie()).toEqual([])
    const logged = JSON.stringify(lines)
    for (const secret of [ADA, code.code, code.request]) expect(logged).not.toContain(secret)
  })
})

const hourLeft = async (response: Response) => {
  expect(await refusal(response.clone())).toEqual([429, "rate_limited"])
  return Number(response.headers.get("retry-after"))
}

const statuses = async (asked: (Response | Promise<Response>)[]) => (await Promise.all(asked)).map((one) => one.status).sort()
const times = <T>(count: number, make: (i: number) => T) => Array.from({ length: count }, (_, i) => make(i))

describe("the limits", () => {
  it.each([ADA, EVE])("send three codes an hour to %s from one network address", async (email) => {
    vi.setSystemTime(START + 1_800_000)
    const { requestCode } = setup()
    for (let i = 0; i < 3; i++) expect((await requestCode(email, "192.0.2.1")).status).toBe(200)
    expect(await hourLeft(await requestCode(email, "192.0.2.1"))).toBe(1800)
    expect((await requestCode(email, "192.0.2.2")).status).toBe(200)
    later(1800)
    expect((await requestCode(email, "192.0.2.1")).status).toBe(200)
  })

  it.each([ADA, EVE])("send ten codes an hour to %s from browsers that never signed in to it", async (email) => {
    const { requestCode } = setup()
    for (let i = 0; i < 10; i++) expect((await requestCode(email, `192.0.2.${i}`)).status).toBe(200)
    expect(await hourLeft(await requestCode(email, "192.0.2.99"))).toBe(3600)
    vi.setSystemTime(START + 3_599_999)
    expect(await hourLeft(await requestCode(email, "192.0.2.99"))).toBe(1)
    vi.setSystemTime(START + 3_600_000)
    expect((await requestCode(email, "192.0.2.99")).status).toBe(200)
  })

  it("send five codes an hour to a browser that signed in", async () => {
    const { enter, requestCode } = setup()
    const browser = browserOf(await enter(ADA))
    later(3600)
    for (let i = 0; i < 5; i++) expect((await requestCode(ADA, "192.0.2.1", browser)).status).toBe(200)
    expect(await hourLeft(await requestCode(ADA, "192.0.2.2", browser))).toBe(3600)
    // Its own count only: everyone else's is untouched.
    expect((await requestCode(ADA, "192.0.2.2")).status).toBe(200)
  })

  it("send twenty codes an hour for one network address, a known browser too", async () => {
    const { enter, requestCode, sent, work } = setup()
    const browser = browserOf(await enter(ADA))
    for (let i = 0; i < 20; i++) expect((await requestCode(`user${i}@example.com`, "2001:db8::1")).status).toBe(200)
    expect(await hourLeft(await requestCode(BOB, "2001:db8::2"))).toBe(3600)
    expect(await hourLeft(await requestCode(ADA, "2001:db8::2", browser))).toBe(3600)
    expect((await requestCode(ADA, "2001:db8:0:1::1", browser)).status).toBe(200)
    await Promise.all(work)
    expect(sent).toHaveLength(2)
  })

  it("don't count a refused request against the wider limits", async () => {
    const { requestCode } = setup()
    for (let i = 0; i < 20; i++) await requestCode(ADA, "192.0.2.1")
    // Three got through, so seven are left of the address's ten.
    const left = await statuses(times(8, (i) => requestCode(ADA, `198.51.100.${i}`)))
    expect(left).toEqual([...Array(7).fill(200), 429])
  })

  it("count requests with no network address together", async () => {
    const { requestCode } = setup()
    for (let i = 0; i < 20; i++) await requestCode(`user${i}@example.com`)
    await hourLeft(await requestCode(ADA))
  })

  it("never let more through, however many ask at once", async () => {
    const through = async (answers: (Response | Promise<Response>)[]) =>
      (await statuses(answers)).filter((status) => status === 200).length
    const { requestCode, enter } = setup()
    expect(await through(times(8, () => requestCode(ADA, "192.0.2.1")))).toBe(3)
    expect(await through(times(16, (i) => requestCode(BOB, `192.0.2.${i + 2}`)))).toBe(10)
    expect(await through(times(25, (i) => requestCode(`user${i}@example.com`, "192.0.2.50")))).toBe(20)
    later(3600)
    const browser = browserOf(await enter(ADA))
    later(3600)
    expect(await through(times(9, (i) => requestCode(ADA, `198.51.100.${i}`, browser)))).toBe(5)
  })

  it("allow fifty tries an hour for a network address, and have none for an address", async () => {
    const { signInWith, codeFor } = setup()
    const code = await codeFor(ADA)
    const guess = { code: "12345678", request: UNKNOWN }
    const answers = await statuses(times(55, () => signInWith(ADA, guess, "192.0.2.1")))
    expect(answers).toEqual([...Array(50).fill(401), ...Array(5).fill(429)])
    expect(await hourLeft(await signInWith(ADA, code, "192.0.2.1"))).toBe(3600)
    // The refused one took no try from the request.
    expect(await all("cloud_code_requests")).toMatchObject([{ tries: 0 }])
    expect((await signInWith(ADA, code, "192.0.2.2")).status).toBe(200)
  })

  it("refuses invited and uninvited the same", async () => {
    const { requestCode } = setup()
    const refused = async (email: string) => {
      for (let i = 0; i < 3; i++) await requestCode(email, "192.0.2.1")
      const byPair = await seen(await requestCode(email, "192.0.2.1"))
      for (let i = 0; i < 7; i++) await requestCode(email, `198.51.100.${i}`)
      return [byPair, await seen(await requestCode(email, "198.51.100.99"))]
    }
    const invited = await refused(ADA)
    expect(invited.map((one) => one.status)).toEqual([429, 429])
    expect(await refused(EVE)).toEqual(invited)
  })
})

describe("a stranger who knows an invited address", () => {
  // Asks for its codes and guesses at them, from many network addresses.
  async function attack({ requestCode, signInWith, elsewhere }: ReturnType<typeof setup>) {
    const made: string[] = []
    for (let i = 0; i < 40; i++) {
      const response = await requestCode(ADA, elsewhere())
      if (response.status === 200) made.push(((await response.json()) as { request: string }).request)
    }
    for (const request of made)
      for (let i = 0; i < 5; i++) await signInWith(ADA, { code: "00000000", request }, elsewhere())
    return made
  }

  it("can't stop the owner signing in with a code already asked for", async () => {
    const app = setup()
    const mine = await app.codeFor(ADA)
    const theirs = await attack(app)
    expect(theirs).toHaveLength(9)
    expect((await app.signInWith(ADA, mine)).status).toBe(200)
  })

  it("can't use up what a browser that signed in has", async () => {
    const app = setup()
    const browser = browserOf(await app.enter(ADA))
    expect(await attack(app)).toHaveLength(9)
    await hourLeft(await app.requestCode(ADA, "192.0.2.1"))
    for (let i = 0; i < 5; i++) await app.enter(ADA, { cookie: browser, ip: "192.0.2.1" })
  })

  it("can't use their own request with the owner's code, or the other way round", async () => {
    const app = setup()
    const mine = await app.codeFor(ADA)
    // Their code goes to the owner, so they never see it.
    const theirs = await app.codeFor(ADA)
    expect((await app.signInWith(ADA, { code: mine.code, request: theirs.request })).status).toBe(401)
    expect((await app.signInWith(ADA, { code: theirs.code, request: mine.request })).status).toBe(401)
    expect((await app.signInWith(ADA, mine)).status).toBe(200)
  })
})

describe("a browser that signed in", () => {
  // Uses up what browsers that never signed in have for the address.
  async function spent(app: ReturnType<typeof setup>, email: string) {
    for (let i = 0; i < 10; i++) await app.requestCode(email, app.elsewhere())
  }
  const known = async (app: ReturnType<typeof setup>, email: string, cookie: string) =>
    (await app.requestCode(email, app.elsewhere(), cookie)).status === 200

  it("gets a cookie for a year that names no address, and keeps its ID", async () => {
    const app = setup()
    const response = await app.enter(ADA)
    const [pair, ...flags] = response.headers.getSetCookie()[1].split("; ")
    expect(pair).toMatch(/^__Secure-open-invoice-browser-[0-9a-f]{12}=[\w-]{22}\.\d{10}\.[0-9a-f]{64}$/)
    expect(flags.sort()).toEqual(["HttpOnly", "Max-Age=31536000", "Path=/api/v1/cloud", "SameSite=Lax", "Secure"])
    expect(pair).not.toContain("ada")
    later(60)
    const again = browserOf(await app.enter(ADA, { cookie: pair }))
    expect(again.split(".")[0]).toBe(pair.split(".")[0])
    expect(again).not.toBe(pair)
  })

  it("isn't signed in by it", async () => {
    const app = setup()
    const browser = browserOf(await app.enter(ADA))
    expect(await app.who(browser)).toBeNull()
    expect((await app.ask("DELETE", "account", { cookie: browser })).status).toBe(401)
  })

  it("counts a forged, altered, expired, oversized or other address's cookie as unknown", async () => {
    const app = setup()
    const browser = browserOf(await app.enter(ADA))
    const bobs = browserOf(await app.enter(BOB))
    const [name, value] = browser.split("=")
    const [id, expires, mac] = value.split(".")
    const flip = (text: string) => (text[0] === "1" ? "2" : "1") + text.slice(1)
    const others = [
      `${name}=${flip(id)}.${expires}.${mac}`,
      `${name}=${id}.${Number(expires) + 1}.${mac}`,
      `${name}=${id}.${expires}.${flip(mac)}`,
      `${name}=${id}.${expires}.${"0".repeat(64)}`,
      `${name}=${id}.${expires}`,
      `${name}=${value}.more`,
      `${name}=${"A".repeat(4000)}`,
      `${name}=`,
      `${name}=%E0%A4%A`,
      // BOB's, under the name ADA's would have.
      `${name}=${bobs.split("=")[1]}`,
      bobs,
    ]
    await spent(app, ADA)
    for (const cookie of others) expect(await known(app, ADA, cookie), cookie).toBe(false)
    expect(await known(app, ADA, browser)).toBe(true)
    // Signed with another secret.
    const elsewhere = setup({ env: { ...ENV, AUTH_SECRET: "b".repeat(40) } })
    await spent(elsewhere, ADA)
    expect(await known(elsewhere, ADA, browser)).toBe(false)

    vi.setSystemTime(Number(expires) * 1000 - 1)
    await spent(app, ADA)
    expect(await known(app, ADA, browser)).toBe(true)
    vi.setSystemTime(Number(expires) * 1000)
    await db.prepare("DELETE FROM cloud_limits").run()
    await spent(app, ADA)
    expect(await known(app, ADA, browser)).toBe(false)
  })

  it("keeps it after signing out, and drops it on deleting the account", async () => {
    const app = setup()
    const response = await app.enter(ADA)
    const session = cookieOf(response)
    const name = browserOf(response).split("=")[0]
    const out = await app.ask("POST", "sign-out", { cookie: session })
    expect(out.headers.getSetCookie().join()).not.toContain(name)
    const again = await app.signIn(ADA)
    const gone = await app.ask("DELETE", "account", { cookie: again })
    expect(gone.headers.getSetCookie()).toContain(`${name}=; Max-Age=0; Path=/api/v1/cloud; HttpOnly; Secure; SameSite=Lax`)
  })

  it("remembers a few addresses, and drops the oldest past that", async () => {
    const people = times(KNOWN_ADDRESSES + 1, (i) => `person${i}@example.com`)
    const app = setup({ env: { ...ENV, INVITED_EMAILS: people.join() } })
    const jar = new Map<string, string>()
    for (const email of people) {
      const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
      const response = await app.enter(email, { cookie })
      for (const set of response.headers.getSetCookie().filter((one) => one.startsWith("__Secure-open-invoice"))) {
        const [name, value] = set.split(";")[0].split("=")
        if (value) jar.set(name, value)
        else jar.delete(name)
      }
      later(60)
    }
    expect(jar.size).toBe(KNOWN_ADDRESSES)
    const cookie = [...jar].map(([name, value]) => `${name}=${value}`).join("; ")
    const remembered = []
    for (const email of people) {
      await db.prepare("DELETE FROM cloud_limits").run()
      await spent(app, email)
      remembered.push(await known(app, email, cookie))
    }
    expect(remembered).toEqual([false, ...Array(KNOWN_ADDRESSES).fill(true)])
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
    const code = await setup().codeFor(ADA, { ip: "192.0.2.7" })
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

const authFor = () => ({ auth: betterAuth(authOptions(db, SECRET, () => {})) })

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
    // As if a sign-in had stopped half way and left Better Auth's code.
    const { auth } = authFor()
    for (const email of [ADA, BOB]) await auth.api.createVerificationOTP({ body: { email, type: "sign-in" } })
    await codeFor(ADA)
    await codeFor(BOB)
    const before = Object.fromEntries(await Promise.all(TABLES.map(async (table) => [table, await all(table)])))

    const response = await ask("DELETE", "account", { cookie: ada })
    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie().join()).toContain("Max-Age=0")

    for (const table of ["events", "invoice_emails", "invoice_links", "sent_logos", "sent_invoices", "cloud_sends", "cloud_emails", "businesses", "user", "session", "cloud_code_requests"]) {
      expect(before[table].length, table).toBeGreaterThan(1)
      expect(await all(table), table).toHaveLength(1)
    }
    expect(before.verification).toHaveLength(2)
    expect(await all("verification")).toHaveLength(1)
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
