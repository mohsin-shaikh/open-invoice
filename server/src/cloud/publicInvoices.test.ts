// What the client's page asks, against D1, and what each address serves.

import type { D1Database } from "@cloudflare/workers-types"
import type { PublicInvoiceAnswer } from "@open-invoice/shared"
import { readFile } from "node:fs/promises"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp, createBrokenApp } from "../app.ts"
import { readConfig } from "../config.ts"
import { createBusiness, stopBusiness } from "../db/businesses.ts"
import { eventsAfter } from "../db/events.ts"
import { saveSentInvoice, setSettledOutside, voidSentInvoice } from "../db/invoices.ts"
import { closeLink, markViewed, replaceLink } from "../db/links.ts"
import { clearTables, invoice, rows, SECRET, SMALL_LOGO, toSend } from "../db/testInvoices.ts"
import { NO_LIMITS } from "../limits.ts"
import { INVOICE_HEADERS, type Assets } from "../static.ts"
import { testD1 } from "../testD1.ts"

const APP = "https://app.example"
const PAY = "https://pay.example"
const DOC = invoice.document_id
const UNKNOWN = "A".repeat(43)
const ENV = {
  AUTH_SECRET: "test-auth-secret-aaaaaaaaaaaaaaaaaaaa",
  INVITED_EMAILS: "ada@example.com",
  EMAIL_FROM: "hi@example.com",
}

let db: D1Database
let close: () => Promise<void>

beforeAll(async () => {
  ;({ db, close } = await testD1())
})
afterAll(() => close())
beforeEach(() => clearTables(db))

function files(built = true) {
  const asked: Request[] = []
  const assets: Assets = {
    fetch: async (request) => {
      asked.push(request)
      if (!built) return new Response(null, { status: 404 })
      const name = new URL(request.url).pathname
      return new Response(request.method === "HEAD" ? null : `<!doctype html>${name}`, {
        headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-cache", etag: '"v1"' },
      })
    },
  }
  return { asked, assets }
}

function setup({ env = ENV as Record<string, string>, assets = files().assets, database = db } = {}) {
  const lines: Record<string, unknown>[] = []
  const app = createApp({
    config: readConfig(env),
    provider: null,
    limits: NO_LIMITS,
    assets,
    cloud: { db: database, mailer: { send: async () => null }, later: () => {} },
    now: Date.now,
    log: (entry) => void lines.push(entry),
  })
  const get = (token: string, at = APP) => app.request(`${at}/api/v1/public/invoices/${token}`)
  const view = (token: string, at = APP, origin: string | null = at) =>
    app.request(`${at}/api/v1/public/invoices/${token}/viewed`, {
      method: "POST",
      headers: origin === null ? {} : { origin },
    })
  return { app, lines, get, view }
}

async function reply(response: Response | Promise<Response>) {
  const got = await response
  expect(got.headers.get("cache-control")).toBe("no-store")
  return [got.status, await got.json()]
}

async function sent(changes: object = {}) {
  const business = await createBusiness(db, "Acme")
  const { token } = await saveSentInvoice(db, business, { ...toSend, invoice: { ...invoice, ...changes } })
  return { business, token }
}

const events = (business: string) => eventsAfter(db, business, 0, 100)
const lastEvent = async (business: string) =>
  (await rows(db, "businesses", business))[0].last_event as number

const UNAVAILABLE = [404, { error: "not_found", message: "This invoice isn't available." }]

describe("the invoice", () => {
  it("is what the client may see, and nothing else", async () => {
    const { business, token } = await sent({ logo: SMALL_LOGO })
    await setSettledOutside(db, business, DOC, 1000)
    const { books_id: _books, ...shown } = { ...invoice, logo: SMALL_LOGO }
    const [status, answer] = await reply(setup().get(token))
    expect([status, answer]).toEqual([
      200,
      { report_to: null, invoice: shown, status: "open", settled_outside: 1000, due: 35000, payment_link: null },
    ])
    const text = JSON.stringify(answer)
    for (const hidden of ["books_id", invoice.books_id, toSend.client_email, business]) expect(text).not.toContain(hidden)
    await setSettledOutside(db, business, DOC, 99999999)
    expect((await reply(setup().get(token)))[1]).toMatchObject({ due: 0 })
    await voidSentInvoice(db, business, DOC)
    expect(((await (await setup().get(token)).json()) as PublicInvoiceAnswer).status).toBe("void")
  })

  it("answers alike for every link that doesn't work", async () => {
    const closed = await sent()
    await closeLink(db, closed.business, DOC)
    const replaced = await sent()
    await replaceLink(db, replaced.business, DOC)
    const stopped = await sent()
    await stopBusiness(db, stopped.business)
    const { get, view } = setup()
    const tokens = [closed.token, replaced.token, stopped.token, UNKNOWN, "a", "A".repeat(44), "A".repeat(42) + "=", "%zz"]
    for (const token of tokens) {
      expect(await reply(get(token)), token).toEqual(UNAVAILABLE)
      expect(await reply(view(token)), token).toEqual(UNAVAILABLE)
    }
    expect(await rows(db, "events")).toEqual([])
  })

  it("is unavailable with the cloud off, half set, or the settings unreadable", async () => {
    const { token } = await sent()
    const half = setup({ env: { AUTH_SECRET: ENV.AUTH_SECRET } })
    const badOrigin = setup({ env: { ...ENV, INVOICE_ORIGIN: "http://pay.example" } })
    for (const { get, view } of [setup({ env: {} }), half, badOrigin]) {
      expect(await reply(get(token))).toEqual(UNAVAILABLE)
      expect(await reply(view(token))).toEqual(UNAVAILABLE)
    }
    expect(half.lines).toContainEqual(expect.objectContaining({ error: "bad_config" }))
    expect(JSON.stringify(half.lines)).not.toContain(token)

    const broken = createBrokenApp({ reason: "DAILY_TOKENS", assets: files().assets, now: Date.now, log: () => {} })
    expect(await reply(broken.request(`${APP}/api/v1/public/invoices/${token}`))).toEqual(UNAVAILABLE)
    expect(await reply(broken.request(`${APP}/api/v1/public/invoices/${token}/viewed`, { method: "POST" }))).toEqual(
      UNAVAILABLE,
    )
    expect((await broken.request(`${APP}/i/${token}`)).headers.get("content-security-policy")).toBe(
      INVOICE_HEADERS["Content-Security-Policy"],
    )
  })

  it("isn't looked up for a token of the wrong shape", async () => {
    const asked: string[] = []
    const watched = {
      prepare: (sql: string) => (asked.push(sql), db.prepare(sql)),
      batch: db.batch.bind(db),
    } as unknown as D1Database
    const { get, view } = setup({ database: watched })
    await get("short")
    await view(`${UNKNOWN}x`)
    expect(asked).toEqual([])
  })

  it("logs neither the token nor the invoice when the database fails", async () => {
    const broken = {
      prepare: () => {
        throw new Error(`near ${SECRET}`)
      },
    } as unknown as D1Database
    const { get, lines } = setup({ database: broken })
    expect((await get(UNKNOWN)).status).toBe(500)
    expect(lines).toEqual([{ time: expect.any(String), status: 500, error: "internal", name: "DbError" }])
  })
})

describe("viewed", () => {
  it("is one event for each link, however often it's sent", async () => {
    const { business, token } = await sent()
    const other = await sent()
    const { view } = setup()
    const answers = await Promise.all(Array.from({ length: 20 }, () => reply(view(token))))
    for (const answer of answers) expect(answer).toEqual([200, { ok: true }])
    expect(await events(business)).toMatchObject([{ number: 1, type: "viewed", document_id: DOC, data: {} }])
    expect(await lastEvent(business)).toBe(1)
    expect(await reply(view(token))).toEqual(answers[0])
    expect(await lastEvent(other.business)).toBe(0)
    expect(await events(other.business)).toEqual([])

    // A new link is seen anew, and the numbers have no gap.
    const next = await replaceLink(db, business, DOC)
    await Promise.all(Array.from({ length: 20 }, () => markViewed(db, next)))
    expect((await events(business)).map((event) => event.number)).toEqual([1, 2])
    expect(await lastEvent(business)).toBe(2)
  })

  it("is no event for a void invoice, and answers the same", async () => {
    const { business, token } = await sent()
    await voidSentInvoice(db, business, DOC)
    expect(await reply(setup().view(token))).toEqual([200, { ok: true }])
    expect(await lastEvent(business)).toBe(0)
    expect(await events(business)).toEqual([])
  })

  it("needs its own origin", async () => {
    const { business, token } = await sent()
    const { view } = setup()
    for (const origin of [null, "null", "https://evil.example"])
      expect((await view(token, APP, origin)).status).toBe(403)
    expect(await events(business)).toEqual([])
  })
})

describe("the page", () => {
  const headers = (response: Response) =>
    Object.fromEntries(Object.keys(INVOICE_HEADERS).map((name) => [name, response.headers.get(name)]))

  it("is the same file for every token, with its own headers and no conditions passed on", async () => {
    const built = files()
    const { app } = setup({ env: {}, assets: built.assets })
    for (const path of [`/i/${UNKNOWN}`, "/i/anything.js", "/i/"]) {
      const response = await app.request(`${APP}${path}`, { headers: { "if-none-match": '"v1"' } })
      expect(response.status).toBe(200)
      expect(await response.text()).toBe("<!doctype html>/invoice.html")
      expect(headers(response)).toEqual(INVOICE_HEADERS)
      expect(response.headers.get("etag")).toBeNull()
    }
    for (const request of built.asked) expect(request.headers.get("if-none-match")).toBeNull()
    const head = await app.request(`${APP}/i/${UNKNOWN}`, { method: "HEAD" })
    expect([head.status, await head.text(), headers(head)]).toEqual([200, "", INVOICE_HEADERS])
    expect((await app.request(`${APP}/i/${UNKNOWN}`, { method: "POST" })).status).toBe(404)
  })

  it("says to build when there's no built app", async () => {
    const response = await setup({ assets: files(false).assets }).app.request(`${APP}/i/${UNKNOWN}`)
    expect(response.status).toBe(503)
    expect(await response.text()).toContain("npm run build")
    expect(headers(response)).toEqual(INVOICE_HEADERS)
  })

  it("has the same headers asked for by its file's name", async () => {
    const text = await readFile(new URL("../../../client/public/_headers", import.meta.url), "utf8")
    const rule = text.split("\n/invoice.html\n")[1].split("\n\n")[0]
    const set = rule
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
    // /* has given it a Cache-Control, which would be joined to this one.
    expect(set[0]).toBe("! Cache-Control")
    const pairs = set.slice(1).map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)])
    expect(Object.fromEntries(pairs)).toEqual(INVOICE_HEADERS)
  })
})

describe("with an address of its own", () => {
  const env = { ...ENV, INVOICE_ORIGIN: PAY }

  it("serves only the page and what it asks there", async () => {
    const { token, business } = await sent()
    const { app, get, view } = setup({ env })
    expect((await app.request(`${PAY}/i/${token}`)).status).toBe(200)
    expect((await get(token, PAY)).status).toBe(200)
    expect((await view(token, PAY)).status).toBe(200)
    expect(await events(business)).toHaveLength(1)
    for (const [method, path] of [
      ["GET", "/"],
      ["GET", "/invoices"],
      ["GET", "/i"],
      ["POST", `/i/${token}`],
      ["GET", "/api/health"],
      ["GET", "/api/v1/assistant/status"],
      ["GET", "/api/v1/cloud/status"],
      ["POST", "/api/v1/cloud/code"],
      ["GET", "/assets/gone.js"],
      ["GET", "/api/v1/public/nothing"],
    ]) {
      const response = await app.request(`${PAY}${path}`, { method })
      expect(response.status, `${method} ${path}`).toBe(404)
      expect(response.headers.get("cache-control")).toBe("no-store")
    }
  })

  it("sends the app's address there, and doesn't answer for invoices on it", async () => {
    const { token, business } = await sent()
    const { app, get, view } = setup({ env })
    for (const method of ["GET", "HEAD"]) {
      const response = await app.request(`${APP}/i/${token}?x=1`, { method })
      expect(response.status).toBe(308)
      expect(response.headers.get("location")).toBe(`${PAY}/i/${token}`)
      expect(response.headers.get("cache-control")).toBe("no-store")
      expect(response.headers.get("referrer-policy")).toBe("no-referrer")
    }
    expect(await reply(get(token))).toEqual(UNAVAILABLE)
    expect(await reply(view(token))).toEqual(UNAVAILABLE)
    expect(await events(business)).toEqual([])
    expect((await app.request(`${APP}/api/health`)).status).toBe(200)
    expect((await app.request(`${APP}/invoices`)).status).toBe(200)
  })

  it("keeps the two apart with other settings unreadable", async () => {
    const broken = createBrokenApp({
      reason: "x",
      assets: files().assets,
      invoiceOrigin: PAY,
      now: Date.now,
      log: () => {},
    })
    expect((await broken.request(`${PAY}/`)).status).toBe(404)
    expect((await broken.request(`${APP}/`)).status).toBe(200)
    expect((await broken.request(`${APP}/i/${UNKNOWN}`)).status).toBe(308)
  })
})
