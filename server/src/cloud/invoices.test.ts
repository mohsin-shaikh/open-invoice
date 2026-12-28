// The routes about sent invoices, against D1. Better Auth reads the real clock, so the tests fake Date.

import type { D1Database } from "@cloudflare/workers-types"
import { SENT_LINES_MAX, type CloudErrorAnswer, type EventsAnswer, type SendAnswer } from "@open-invoice/shared"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createApp } from "../app.ts"
import { readConfig } from "../config.ts"
import { stopBusiness } from "../db/businesses.ts"
import { addEvent } from "../db/events.ts"
import { invoiceByToken } from "../db/links.ts"
import { BIG_LOGO, invoice, rows, SECRET, SMALL_LOGO, TABLES as OWN } from "../db/testInvoices.ts"
import type { Email } from "../email/mailer.ts"
import { NO_LIMITS } from "../limits.ts"
import { testD1 } from "../testD1.ts"
import { SENDS_PER_DAY } from "./limits.ts"

const ADA = "ada@example.com"
const BOB = "bob@example.com"
const CLIENT = "pay@initech.example"
const ORIGIN = "http://localhost"
const START = Date.UTC(2026, 11, 26, 12, 0, 0)
const ENV = {
  AUTH_SECRET: "test-auth-secret-aaaaaaaaaaaaaaaaaaaa",
  INVITED_EMAILS: `${ADA},${BOB}`,
  EMAIL_FROM: "hi@example.com",
}
const TABLES = [...OWN, "verification", "cloud_code_requests", "cloud_codes", "cloud_limits", "session", "account", "user"]
const DOC = invoice.document_id
const UNKNOWN = "00000000-0000-4000-8000-000000000000"
const SENDING = { invoice, client_email: CLIENT, payment_link: null }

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

type Asked = { body?: unknown; cookie?: string; origin?: string | null }

function setup({ env = ENV, database = db }: { env?: Record<string, string>; database?: D1Database } = {}) {
  const sent: Email[] = []
  const work: Promise<unknown>[] = []
  const lines: Record<string, unknown>[] = []
  const app = createApp({
    config: readConfig(env),
    provider: null,
    limits: NO_LIMITS,
    cloud: {
      db: database,
      mailer: { send: async (email) => (sent.push(email), null) },
      later: (promise) => void work.push(promise),
    },
    now: Date.now,
    log: (entry) => void lines.push(entry),
  })

  async function ask(method: string, path: string, { body, cookie, origin = ORIGIN }: Asked = {}) {
    const response = await app.request(`/api/v1/cloud/${path}`, {
      method,
      headers: { ...(origin === null ? {} : { origin }), ...(cookie ? { cookie } : {}) },
      body: body === undefined || typeof body === "string" || body instanceof ReadableStream ? body : JSON.stringify(body),
      ...(body instanceof ReadableStream ? { duplex: "half" } : {}),
    } as RequestInit)
    expect(response.headers.get("cache-control")).toBe("no-store")
    return response
  }

  async function signIn(email: string) {
    const { request } = (await (await ask("POST", "code", { body: { email } })).json()) as { request: string }
    await Promise.all(work)
    const code = /\d{4} \d{4}/.exec(sent.findLast((one) => one.to === email)!.subject)![0]
    const response = await ask("POST", "sign-in", { body: { email, code, request } })
    expect(response.status).toBe(200)
    return response.headers.getSetCookie()[0].split(";")[0]
  }

  // Signed in, with what that person asks.
  async function person(email: string) {
    const cookie = await signIn(email)
    const as = (method: string, path: string, body?: unknown) => ask(method, path, { cookie, body })
    const send = (changes: object = {}, doc = DOC) =>
      as("PUT", `invoices/${doc}`, {
        ...SENDING,
        invoice: { ...invoice, document_id: doc, ...changes },
      })
    const sentToken = async (response: Promise<Response>) => tokenOf((await (await response).json()) as SendAnswer)
    const businessId = async () => {
      await as("GET", "events")
      const row = await db
        .prepare('SELECT business_id FROM businesses b JOIN "user" u ON u.id = b.user_id WHERE u.email = ?1')
        .bind(email)
        .first<{ business_id: string }>()
      return row!.business_id
    }
    return { cookie, as, send, sentToken, businessId }
  }

  return { app, ask, person, lines }
}

const tokenOf = ({ url }: SendAnswer) => url.slice(url.lastIndexOf("/") + 1)

async function reply(response: Response | Promise<Response>) {
  const got = await response
  return [got.status, await got.json()]
}

async function refused(response: Response | Promise<Response>) {
  const got = await response
  return [got.status, ((await got.json()) as CloudErrorAnswer).error]
}

const state = () => Promise.all(OWN.map((table) => rows(db, table)))
const links = async () => (await rows(db, "invoice_links")) as { token: string; closed_at: string | null }[]
const open = async () => (await links()).filter((link) => link.closed_at === null)

// Every route, with a body that would be taken. `changes` is whether another site must be refused.
const ROUTES = [
  { method: "PUT", path: (id: string) => `invoices/${id}`, body: (id: string) => ({ ...SENDING, invoice: { ...invoice, document_id: id, number: id } }), changes: true, stopped: 403 },
  { method: "PUT", path: (id: string) => `invoices/${id}/settled`, body: () => ({ amount: 5 }), changes: true, stopped: 200 },
  { method: "POST", path: (id: string) => `invoices/${id}/email`, body: () => ({ email_id: "00000000-0000-4000-8000-000000000001" }), changes: true, stopped: 403 },
  { method: "POST", path: (id: string) => `invoices/${id}/void`, changes: true, stopped: 200 },
  { method: "POST", path: (id: string) => `invoices/${id}/link`, changes: true, stopped: 403 },
  { method: "DELETE", path: (id: string) => `invoices/${id}/link`, changes: true, stopped: 200 },
  { method: "DELETE", path: () => "invoices", changes: true, stopped: 200 },
  { method: "GET", path: () => "events", changes: false, stopped: 200 },
]

describe("every route", () => {
  it("treats another business's invoice as one that isn't there, and changes nothing of its", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const bob = await person(BOB)
    await ada.send({ logo: SMALL_LOGO })
    const business = await ada.businessId()
    await addEvent(db, business, { type: "viewed", document_id: DOC })
    const theirs = () => Promise.all(OWN.map((table) => rows(db, table, business)))
    const before = await theirs()

    // Sending under the same ID makes Bob's own, so it comes last, and only the token differs.
    for (const route of [...ROUTES.slice(1), ROUTES[0]]) {
      const run = async (id: string) => {
        const response = await bob.as(route.method, route.path(id), route.body?.(id))
        const text = await response.text()
        return [response.status, [...response.headers], text.replace(/"url":"[^"]+"/, '"url":""')]
      }
      const unknown = await run(UNKNOWN)
      expect(await run(DOC), `${route.method} ${route.path(":id")}`).toEqual(unknown)
      expect(await theirs()).toEqual(before)
    }
  })

  it("needs a session, and its own origin to change anything, before the body is read", async () => {
    const { ask, person } = setup()
    const ada = await person(ADA)
    await ada.send()
    const before = await state()
    let read = false
    const unread = () =>
      new ReadableStream(
        {
          pull(controller) {
            read = true
            controller.error(new Error("read"))
          },
        },
        { highWaterMark: 0 },
      )
    for (const route of ROUTES) {
      const body = () => (["GET", "DELETE"].includes(route.method) ? undefined : unread())
      expect(await refused(ask(route.method, route.path(DOC), { body: body() }))).toEqual([401, "not_signed_in"])
      for (const origin of [null, "null", "https://evil.example"]) {
        const response = await ask(route.method, route.path(DOC), { cookie: ada.cookie, origin, body: body() })
        if (route.changes) expect(await refused(response)).toEqual([403, "foreign_origin"])
        else expect(response.status).toBe(200)
      }
    }
    expect(read).toBe(false)
    expect(await state()).toEqual(before)
  })

  it("says the cloud is off", async () => {
    const { ask } = setup({ env: {} })
    for (const route of ROUTES)
      expect(await refused(ask(route.method, route.path(DOC)))).toEqual([503, "cloud_off"])
  })

  it("lets a stopped business do all but send and get a link", async () => {
    for (const route of ROUTES) {
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      const { person } = setup()
      const ada = await person(ADA)
      await ada.send()
      await stopBusiness(db, await ada.businessId())
      const before = await state()
      const response = await ada.as(route.method, route.path(DOC), route.body?.(DOC))
      expect(response.status, `${route.method} ${route.path(":id")}`).toBe(route.stopped)
      if (route.stopped === 403) {
        expect(await response.json()).toMatchObject({ error: "business_stopped" })
        expect(await state()).toEqual(before)
      }
    }
  })

  it("answers the same when a change is sent twice", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const first = await reply(ada.send())
    expect(first).toEqual([201, { url: expect.stringMatching(/^http:\/\/localhost\/i\/[A-Za-z0-9_-]{43}$/), due: 36000 }])
    expect(await reply(ada.send())).toEqual([200, first[1]])
    for (const route of ROUTES.slice(1).filter((route) => !(route.method === "POST" && route.path("").endsWith("link")))) {
      const run = () => reply(ada.as(route.method, route.path(DOC), route.body?.(DOC)))
      // Deleting everything comes after the routes that need the invoice.
      const once = await run()
      expect(once[0]).toBe(200)
      expect(await run()).toEqual(once)
    }
  })
})

describe("sending", () => {
  it("stores the invoice as read, the address trimmed, and the link's URL", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const response = await ada.as("PUT", `invoices/${DOC}`, {
      invoice: { ...invoice, logo: BIG_LOGO },
      client_email: "  PAY@Initech.Example ",
      payment_link: " https://PayPal.me/a ",
    })
    const token = tokenOf((await response.json()) as SendAnswer)
    expect(response.status).toBe(201)
    const found = await invoiceByToken(db, token)
    expect(found?.invoice).toEqual({ ...invoice, logo: BIG_LOGO })
    expect(found?.payment_link).toBe("https://paypal.me/a")
    expect(await rows(db, "sent_invoices")).toMatchObject([{ client_email: CLIENT }])
  })

  it("answers what is due from what was settled before, never below 0", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const token = await ada.sentToken(ada.send())
    const settled = (amount: number) => reply(ada.as("PUT", `invoices/${DOC}/settled`, { amount }))
    expect(await settled(1000)).toEqual([200, { due: 35000 }])
    expect(await reply(ada.send())).toEqual([200, { url: `${ORIGIN}/i/${token}`, due: 35000 }])
    expect(await settled(Number.MAX_SAFE_INTEGER)).toEqual([200, { due: 0 }])
    expect(await reply(ada.send())).toEqual([200, { url: `${ORIGIN}/i/${token}`, due: 0 }])
    expect(await settled(0)).toEqual([200, { due: 36000 }])
  })

  it("refuses other content and a taken number, opening no link", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    await ada.send()
    await ada.as("DELETE", `invoices/${DOC}/link`)
    const before = await state()
    expect(await refused(ada.send({ notes: "other" }))).toEqual([409, "invoice_changed"])
    expect(await refused(ada.send({}, UNKNOWN))).toEqual([409, "number_taken"])
    expect((await state()).map((table) => table.length)).toEqual(before.map((table) => table.length))
    expect(await open()).toEqual([])
    // Sent again as it was, it gets a link.
    expect((await ada.send()).status).toBe(200)
    expect(await open()).toHaveLength(1)
  })

  it("refuses a void invoice and leaves its link open", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const token = await ada.sentToken(ada.send())
    await ada.as("POST", `invoices/${DOC}/void`)
    const before = await links()
    expect(await refused(ada.send())).toEqual([409, "invoice_void"])
    expect(await refused(ada.send({ notes: "other" }))).toEqual([409, "invoice_void"])
    expect(await refused(ada.as("POST", `invoices/${DOC}/link`))).toEqual([409, "invoice_void"])
    expect(await links()).toEqual(before)
    expect((await invoiceByToken(db, token))?.status).toBe("void")
    // Once closed, it gets no other.
    await ada.as("DELETE", `invoices/${DOC}/link`)
    expect(await refused(ada.send())).toEqual([409, "invoice_void"])
    expect(await refused(ada.as("POST", `invoices/${DOC}/link`))).toEqual([409, "invoice_void"])
    expect(await open()).toEqual([])
  })

  it("names an invalid field, never its value", async () => {
    const { person, lines } = setup()
    const ada = await person(ADA)
    const line = invoice.lines[0]
    const bad: [unknown, string][] = [
      ["", "must be a JSON object"],
      [`{"${SECRET}`, "must be a JSON object"],
      [[SECRET], "must be a JSON object"],
      [{ ...SENDING, [SECRET]: 1 }, "has a field it doesn't use"],
      [{ invoice, client_email: CLIENT }, "payment_link is missing"],
      [{ ...SENDING, invoice: { ...invoice, lines: [{ ...line, description: 5 }] } }, "lines[0].description"],
      [{ ...SENDING, invoice: { ...invoice, party_snapshot: { ...invoice.party_snapshot, [SECRET]: 1 } } }, "party_snapshot"],
      [{ ...SENDING, invoice: { ...invoice, lines: [{ ...line, amount: 1 }] } }, "lines[0].amount"],
      [{ ...SENDING, invoice: { ...invoice, document_id: UNKNOWN } }, "document_id"],
      [{ ...SENDING, client_email: SECRET }, "client_email"],
      [{ ...SENDING, client_email: 5 }, "client_email"],
      [{ ...SENDING, payment_link: `https://${SECRET}.example` }, "payment_link"],
      [{ ...SENDING, payment_link: "" }, "payment_link"],
    ]
    for (const [body, named] of bad) {
      const response = await ada.as("PUT", `invoices/${DOC}`, body)
      const text = await response.text()
      expect(response.status, named).toBe(400)
      expect(JSON.parse(text)).toMatchObject({ error: "invalid_request", problem: expect.stringContaining(named) })
      expect(text).not.toContain(SECRET)
    }
    const version = { ...SENDING, invoice: { ...invoice, version: 2 } }
    expect(await refused(ada.as("PUT", `invoices/${DOC}`, version))).toEqual([400, "unsupported_version"])
    expect(await rows(db, "sent_invoices")).toEqual([])
    expect(await rows(db, "cloud_sends")).toEqual([])
    expect(lines).toEqual([])
  })

  it("takes the most a row holds with the largest logo, and refuses more as too large", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const line = { ...invoice.lines[0], quantity: "0", amount: 0, net_amount: 0 }
    const most = (length: number) => ({
      logo: BIG_LOGO,
      lines: [
        invoice.lines[0],
        ...Array.from({ length: SENT_LINES_MAX - 1 }, (_, i) => ({ ...line, id: `n${i}`, description: "é".repeat(length) })),
      ],
    })
    expect((await ada.send(most(1600))).status).toBe(201)
    // Past what a row holds, within the body's limit.
    expect(await refused(ada.send(most(2000), UNKNOWN))).toEqual([413, "too_large"])
    // Past the body's limit.
    expect(await refused(ada.as("PUT", `invoices/${DOC}`, "x".repeat(3_400_000)))).toEqual([413, "too_large"])
    expect(await refused(ada.as("PUT", `invoices/${DOC}/settled`, "x".repeat(2000)))).toEqual([413, "too_large"])
    expect(await rows(db, "sent_invoices")).toHaveLength(1)
  })

  it(`is taken ${SENDS_PER_DAY} times in a UTC day`, async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const bob = await person(BOB)
    await ada.send()
    await db.prepare("UPDATE cloud_sends SET count = ?1").bind(SENDS_PER_DAY - 3).run()
    // Invalid and stopped tries aren't counted.
    await ada.send({ total: 1 })
    const answers = await Promise.all(Array.from({ length: 8 }, () => ada.send()))
    expect(answers.map((one) => one.status).sort()).toEqual([200, 200, 200, 429, 429, 429, 429, 429])
    const limited = answers.find((one) => one.status === 429)!
    expect(limited.headers.get("retry-after")).toBe(String(12 * 3600))
    expect(await limited.json()).toMatchObject({ error: "rate_limited" })
    expect(await rows(db, "cloud_sends")).toMatchObject([{ count: SENDS_PER_DAY }])
    expect((await bob.send()).status).toBe(201)
    vi.setSystemTime(Date.UTC(2026, 11, 27))
    expect((await ada.send()).status).toBe(200)
    expect(await rows(db, "cloud_sends")).toMatchObject([{ count: 1 }, { count: 1 }])
  })
})

describe("at once", () => {
  it("stores one invoice and one link", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const answers = await Promise.all(Array.from({ length: 6 }, () => ada.send({ logo: SMALL_LOGO })))
    expect(answers.map((one) => one.status).sort()).toEqual([200, 200, 200, 200, 200, 201])
    const tokens = await Promise.all(answers.map(async (one) => tokenOf((await one.json()) as SendAnswer)))
    expect(new Set(tokens).size).toBe(1)
    expect(await links()).toHaveLength(1)
  })

  it("opens no link on an invoice voided while it's sent again", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    await ada.send()
    for (let round = 0; round < 6; round++) {
      await db.prepare("UPDATE sent_invoices SET status = 'open'").run()
      await ada.as("DELETE", `invoices/${DOC}/link`)
      const requests = [() => ada.send(), () => ada.as("POST", `invoices/${DOC}/void`)]
      if (round % 2) requests.reverse()
      const answers = await Promise.all(requests.map((request) => request()))
      const sent = answers[round % 2]
      // Either it was sent first and has its link, or it was void already and has none.
      expect([200, 409]).toContain(sent.status)
      expect(await open()).toHaveLength(sent.status === 200 ? 1 : 0)
    }
  })

  it("leaves one link open after two new ones", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const first = await ada.sentToken(ada.send())
    const tokens = await Promise.all([1, 2].map(() => ada.sentToken(ada.as("POST", `invoices/${DOC}/link`))))
    expect(new Set([first, ...tokens]).size).toBe(3)
    const working = await Promise.all([first, ...tokens].map((token) => invoiceByToken(db, token)))
    expect(working.filter(Boolean)).toHaveLength(1)
    expect(await open()).toHaveLength(1)
  })
})

describe("the link answered", () => {
  it("is on the app's address, or on the invoice page's own", async () => {
    for (const [env, origin] of [
      [ENV, ORIGIN],
      [{ ...ENV, INVOICE_ORIGIN: "https://pay.example" }, "https://pay.example"],
    ] as const) {
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      const { person } = setup({ env })
      const ada = await person(ADA)
      const link = new RegExp(`^${origin}/i/[A-Za-z0-9_-]{43}$`)
      expect(((await (await ada.send()).json()) as SendAnswer).url).toMatch(link)
      const replaced = await (await ada.as("POST", `invoices/${DOC}/link`)).json()
      expect(replaced).toEqual({ url: expect.stringMatching(link) })
    }
  })
})

describe("the address", () => {
  it("takes only an invoice's own ID", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    await ada.send()
    const escaped = DOC.replaceAll("-", "%2D")
    expect((await ada.as("PUT", `invoices/${escaped}/settled`, { amount: 1 })).status).toBe(200)
    for (const id of [DOC.toUpperCase(), `${DOC}%00`, "%", "%zz", "%E0%A4%A", "%2F", "a".repeat(5000)]) {
      expect(await refused(ada.as("POST", `invoices/${id}/void`)), id).toEqual([404, "not_found"])
      expect((await ada.as("PUT", `invoices/${id}`, SENDING)).status, id).toBe(400)
    }
    expect(await rows(db, "sent_invoices")).toMatchObject([{ status: "open" }])
  })

  it("takes a whole amount", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    await ada.send()
    for (const body of ['{"amount":-1}', '{"amount":1.5}', '{"amount":"1"}', '{"amount":9007199254740992}', '{"amount":1e400}', "{}"])
      expect(await refused(ada.as("PUT", `invoices/${DOC}/settled`, body)), body).toEqual([400, "invalid_request"])
  })
})

describe("events", () => {
  it("come 100 at a time, oldest first", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    await ada.send()
    const business = await ada.businessId()
    for (let i = 0; i < 101; i++) await addEvent(db, business, { type: "viewed", document_id: DOC })
    const get = async (query: string) => (await (await ada.as("GET", `events${query}`)).json()) as EventsAnswer
    const first = await get("")
    expect(first.more).toBe(true)
    expect(first.events.map((event) => event.number)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1))
    expect(first.events[0]).toEqual({
      number: 1,
      type: "viewed",
      document_id: DOC,
      data: {},
      created_at: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
    })
    expect(await get("?after=1")).toMatchObject({ more: false, events: { length: 100 } })
    expect(await get("?after=101")).toEqual({ events: [], more: false })
    expect(await get(`?after=${Number.MAX_SAFE_INTEGER}`)).toEqual({ events: [], more: false })
    for (const query of ["?after=", "?after=-1", "?after=1.5", "?after=1e3", "?after=9007199254740992", "?limit=1", "?after=1&after=2"])
      expect(await refused(ada.as("GET", `events${query}`)), query).toEqual([400, "invalid_request"])
  })
})

describe("a failure", () => {
  it("says nothing and logs no contents", async () => {
    const { person } = setup()
    const ada = await person(ADA)
    const broken = setup({
      database: {
        prepare: (sql: string) => {
          if (/sent_invoices/.test(sql)) throw new Error(`near ${SECRET}`)
          return db.prepare(sql)
        },
        batch: db.batch.bind(db),
        exec: db.exec.bind(db),
      } as unknown as D1Database,
    })
    const response = await broken.ask("PUT", `invoices/${DOC}`, { cookie: ada.cookie, body: SENDING })
    expect(await reply(response)).toEqual([500, { error: "internal", message: "Something went wrong on the server." }])
    expect(broken.lines).toEqual([{ time: expect.any(String), status: 500, error: "internal", name: "DbError" }])
  })
})
