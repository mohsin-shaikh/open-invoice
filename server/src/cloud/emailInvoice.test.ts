// Emailing a sent invoice, against D1, with a fake mailer and PDF. Better Auth reads the real clock, so the
// tests fake Date.

import type { D1Database, MessageBatch } from "@cloudflare/workers-types"
import type { CloudErrorAnswer, EmailAnswer, EventsAnswer } from "@open-invoice/shared"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createApp } from "../app.ts"
import { readConfig } from "../config.ts"
import { stopBusiness } from "../db/businesses.ts"
import { claimEmail, EMAILS_PER_DAY, EMAILS_PER_INVOICE } from "../db/emails.ts"
import { invoice, rows, SECRET, TABLES as OWN } from "../db/testInvoices.ts"
import type { Email } from "../email/mailer.ts"
import { NO_LIMITS } from "../limits.ts"
import { PdfError, type Pdf } from "../pdf/pdf.ts"
import { testD1 } from "../testD1.ts"
import { UNKNOWN_AFTER } from "./emailInvoice.ts"

// The worker's own module of the runtime.
vi.mock("cloudflare:workers", () => ({ waitUntil: () => {} }))
const { default: worker } = await import("../worker.ts")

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
const PDF = new TextEncoder().encode("%PDF-1.7 fake").buffer as ArrayBuffer
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`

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

type Options = {
  env?: Record<string, string>
  send?: (email: Email) => Promise<string | null>
  print?: Pdf["print"] | null
}

function setup({ env = ENV, send, print = async () => PDF }: Options = {}) {
  const sent: Email[] = []
  const codes: Email[] = []
  const printed: string[] = []
  const work: Promise<unknown>[] = []
  const lines: Record<string, unknown>[] = []
  const app = createApp({
    config: readConfig(env),
    provider: null,
    limits: NO_LIMITS,
    cloud: {
      db,
      mailer: {
        async send(email) {
          if (email.subject.includes("sign-in code")) return codes.push(email), null
          sent.push(email)
          return send ? send(email) : `message-${crypto.randomUUID()}`
        },
      },
      pdf: print && { print: (url) => (printed.push(url), print(url)) },
      later: (promise) => void work.push(promise),
    },
    now: Date.now,
    log: (entry) => void lines.push(entry),
  })

  const ask = (method: string, path: string, body?: unknown, cookie?: string) =>
    app.request(`/api/v1/cloud/${path}`, {
      method,
      headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  async function person(address: string) {
    const { request } = (await (await ask("POST", "code", { email: address })).json()) as { request: string }
    await Promise.all(work)
    const code = /\d{4} \d{4}/.exec(codes.findLast((one) => one.to === address)!.subject)![0]
    const response = await ask("POST", "sign-in", { email: address, code, request })
    const cookie = response.headers.getSetCookie()[0].split(";")[0]
    const as = (method: string, path: string, body?: unknown) => ask(method, path, body, cookie)
    const upload = (changes: object = {}, doc = DOC) =>
      as("PUT", `invoices/${doc}`, {
        invoice: { ...invoice, document_id: doc, ...changes },
        client_email: CLIENT,
        payment_link: "https://paypal.me/acme",
      })
    const email = (id: number | string = 1, doc = DOC) =>
      as("POST", `invoices/${doc}/email`, { email_id: typeof id === "number" ? uuid(id) : id })
    const answer = async (id: number | string = 1, doc = DOC) => (await email(id, doc)).json() as Promise<EmailAnswer>
    const events = async () => ((await (await as("GET", "events")).json()) as EventsAnswer).events
    return { as, upload, email, answer, events }
  }

  async function ada(changes: object = {}) {
    const found = await person(ADA)
    expect((await found.upload(changes)).status).toBe(201)
    return found
  }

  return { person, ada, sent, printed, work, lines }
}

const stored = () => rows(db, "invoice_emails")
const refusal = async (response: Response | Promise<Response>) => {
  const got = await response
  return [got.status, ((await got.json()) as CloudErrorAnswer).error]
}
// Events are read by their business, which has to be found by its session.
const batchOf = (...messages: { body: unknown; attempts?: number }[]) => {
  const done: string[] = []
  const delays: (number | undefined)[] = []
  const batch = {
    queue: "email-events",
    messages: messages.map(({ body, attempts = 1 }, index) => ({
      id: String(index),
      timestamp: new Date(),
      body,
      attempts,
      ack: () => void done.push(`ack ${index}`),
      retry: (options?: { delaySeconds?: number }) => (delays.push(options?.delaySeconds), void done.push(`retry ${index}`)),
    })),
  } as unknown as MessageBatch<unknown>
  return { batch, done, delays }
}
const consume = (batch: MessageBatch<unknown>, database = db) => worker.queue(batch, { DB: database } as never)
const bounced = (messageId: string, type = "hard") => ({
  type: "cf.email.sending.message.bounced",
  payload: { messageId, recipient: CLIENT, bounce: { type } },
})
const complained = (messageId: string) => ({
  type: "cf.email.sending.message.complained",
  payload: { messageId, recipient: CLIENT },
})

describe("emailing an invoice", () => {
  it("sends the client the link and the PDF, with no view counted", async () => {
    const snapshot = { ...invoice.organization_snapshot, email: "billing@acme.example" }
    const { ada, sent, printed } = setup()
    const me = await ada({ due_date: "2026-03-31", organization_snapshot: snapshot })
    await me.as("PUT", `invoices/${DOC}/settled`, { amount: 6000 })
    expect(await me.answer()).toEqual({ status: "sent", pdf: true, error: null })
    const [{ token }] = await rows(db, "invoice_links")
    expect(printed).toEqual([`${ORIGIN}/i/${token}#preview`])
    expect(sent).toHaveLength(1)
    expect(sent[0]).toMatchObject({
      to: CLIENT,
      subject: "Invoice INV-0001 from Acme",
      fromName: "Acme via Open Invoice",
      replyTo: "billing@acme.example",
      attachments: [{ filename: "Invoice INV-0001.pdf", type: "application/pdf", disposition: "attachment" }],
    })
    expect(sent[0].text).toContain("$300.00 due by Mar 31, 2026.")
    expect(sent[0].text).toContain(`See the invoice and pay:\n${ORIGIN}/i/${token}`)
    expect(sent[0].html).toContain(`href="${ORIGIN}/i/${token}"`)
    expect(await me.events()).toEqual([])
    const [row] = await stored()
    expect(row).toMatchObject({ status: "sent", pdf: 1, error: null, document_id: DOC })
    expect(row.message_id).toMatch(/^message-/)
    expect(JSON.stringify(row)).not.toContain(CLIENT)
  })

  it("replies to the account when the invoice has no address", async () => {
    const { ada, sent } = setup()
    await (await ada()).email()
    expect(sent[0].replyTo).toBe(ADA)
  })

  it("goes with the link alone when there's no PDF", async () => {
    for (const print of [null, async () => Promise.reject(new PdfError("timeout"))]) {
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      const { ada, sent, lines } = setup({ print })
      expect(await (await ada()).answer()).toEqual({ status: "sent", pdf: false, error: null })
      expect(sent[0].attachments).toBeUndefined()
      expect(sent[0].text).not.toContain("attached")
      expect(lines).toEqual(print ? [expect.objectContaining({ error: "pdf_failed", code: "timeout" })] : [])
    }
  })

  it("sends one ID once, however often and however close together it's asked", async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const { ada, sent } = setup({ send: async () => (await held, "message-1") })
    const me = await ada()
    const asked = Array.from({ length: 12 }, () => me.answer())
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    release()
    const answers = await Promise.all(asked)
    expect(answers.filter((one) => one.status === "sent")).toHaveLength(1)
    expect(answers.filter((one) => one.status === "sending")).toHaveLength(11)
    expect(await me.answer()).toEqual({ status: "sent", pdf: true, error: null })
    expect(sent).toHaveLength(1)
    expect(await rows(db, "cloud_emails")).toMatchObject([{ count: 1 }])
  })

  it("says unknown once a send has been going too long", async () => {
    const { ada, sent } = setup({ send: () => new Promise(() => {}) })
    const me = await ada()
    void me.email()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const asked = Date.parse((await stored())[0].asked_at as string)
    vi.setSystemTime(asked + UNKNOWN_AFTER - 1)
    expect((await me.answer()).status).toBe("sending")
    vi.setSystemTime(asked + UNKNOWN_AFTER)
    expect(await me.answer()).toEqual({ status: "unknown", pdf: false, error: null })
    expect(sent).toHaveLength(1)
  })

  it("finishes without anyone waiting for the answer", async () => {
    const { ada, work, sent } = setup()
    const me = await ada()
    const before = work.length
    await me.email()
    expect(work).toHaveLength(before + 1)
    expect(sent).toHaveLength(1)
  })

  it("keeps why it failed, as a code of ours, and logs no address", async () => {
    const codes = {
      E_RECIPIENT_SUPPRESSED: "email_refused",
      E_DELIVERY_FAILED: "email_refused",
      E_RECIPIENT_PLAN_RESTRICTED: "email_unverified",
      E_RECIPIENT_NOT_ALLOWED: "email_unverified",
      E_DAILY_LIMIT_EXCEEDED: "email_limit",
      E_SENDER_DOMAIN_NOT_AVAILABLE: "email_setup",
      E_INTERNAL_SERVER_ERROR: "email_failed",
      E_SOMETHING_NEW: "email_failed",
    }
    let code = ""
    const { ada, sent, lines } = setup({
      send: async () => {
        throw Object.assign(new Error(`${CLIENT} ${SECRET}`), { code })
      },
    })
    const me = await ada()
    let n = 0
    for (const [from, to] of Object.entries(codes)) {
      code = from
      // Within one invoice's limit for a day.
      vi.setSystemTime(START + Math.floor(n / EMAILS_PER_INVOICE) * 86_400_000)
      const failed = { status: "failed", pdf: false, error: to }
      expect(await me.answer(++n)).toEqual(failed)
      expect(await me.answer(n)).toEqual(failed)
    }
    expect(sent).toHaveLength(Object.keys(codes).length)
    expect(JSON.stringify(lines)).not.toContain(CLIENT)
    expect(JSON.stringify(lines)).not.toContain(SECRET)
  })

  it("never calls a send failed when Cloudflare gave no code, since it may have gone out", async () => {
    const { ada, sent, lines } = setup({
      send: async () => {
        throw Object.assign(new Error(`${CLIENT} ${SECRET}`), { code: CLIENT })
      },
    })
    const me = await ada()
    expect(await me.answer()).toEqual({ status: "unknown", pdf: false, error: null })
    expect((await me.answer()).status).toBe("sending")
    expect(sent).toHaveLength(1)
    expect(JSON.stringify(lines)).not.toContain(CLIENT)
    expect(JSON.stringify(lines)).not.toContain(SECRET)
  })

  it("refuses a void invoice, a closed link and a stopped business", async () => {
    const { ada, sent } = setup()
    const me = await ada()
    await me.as("DELETE", `invoices/${DOC}/link`)
    expect(await refusal(me.email())).toEqual([409, "link_closed"])
    await me.as("POST", `invoices/${DOC}/void`)
    expect(await refusal(me.email())).toEqual([409, "invoice_void"])
    const [{ business_id }] = await rows(db, "businesses")
    await stopBusiness(db, business_id as string)
    expect(await refusal(me.email())).toEqual([403, "business_stopped"])
    expect(await refusal(me.email(1, uuid(9)))).toEqual([404, "not_found"])
    expect(await refusal(me.email("nope"))).toEqual([400, "invalid_request"])
    expect(sent).toEqual([])
    expect(await stored()).toEqual([])
  })

  it("answers how an earlier one went even after the invoice is void", async () => {
    const { ada, sent } = setup()
    const me = await ada()
    await me.email()
    await me.as("POST", `invoices/${DOC}/void`)
    expect((await me.answer()).status).toBe("sent")
    expect(sent).toHaveLength(1)
  })

  it("sends nothing of an invoice voided, stopped or closed while its PDF is made", async () => {
    type Me = Awaited<ReturnType<ReturnType<typeof setup>["ada"]>>
    const changes: Record<string, (me: Me) => unknown> = {
      invoice_void: (me) => me.as("POST", `invoices/${DOC}/void`),
      link_closed: (me) => me.as("DELETE", `invoices/${DOC}/link`),
      business_stopped: async () => {
        const [{ business_id }] = await rows(db, "businesses")
        await stopBusiness(db, business_id as string)
      },
    }
    for (const [error, change] of Object.entries(changes)) {
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      let during!: () => unknown
      const { ada, sent } = setup({ print: async () => (await during(), PDF) })
      const me = await ada()
      during = () => change(me)
      expect(await me.answer()).toEqual({ status: "failed", pdf: false, error })
      expect(sent).toEqual([])
    }
  })

  it("saves the ID or refuses, when void or stop arrives at the same time", async () => {
    const { ada } = setup()
    const me = await ada()
    await me.upload({ number: "INV-2" }, uuid(2))
    const [results, voided] = await Promise.all([
      Promise.all([1, 2, 3].map((n) => me.email(n))),
      me.as("POST", `invoices/${DOC}/void`),
    ])
    expect(voided.status).toBe(200)
    for (const response of results) expect([200, 409]).toContain(response.status)
    expect(await refusal(me.email(4))).toEqual([409, "invoice_void"])

    const [{ business_id }] = await rows(db, "businesses")
    const [response] = await Promise.all([me.email(5, uuid(2)), stopBusiness(db, business_id as string)])
    expect([200, 403]).toContain(response.status)
    expect(await refusal(me.email(6, uuid(2)))).toEqual([403, "business_stopped"])
  })

  it("holds each invoice to its limit for a day, even at once", async () => {
    const { ada, sent } = setup()
    const me = await ada()
    const responses = await Promise.all(Array.from({ length: EMAILS_PER_INVOICE + 4 }, (_, n) => me.email(n)))
    expect(responses.filter((one) => one.status === 200)).toHaveLength(EMAILS_PER_INVOICE)
    const over = responses.find((one) => one.status === 429)!
    expect(over.headers.get("retry-after")).toBe(String(12 * 3600))
    expect(((await over.json()) as CloudErrorAnswer).error).toBe("email_quota")
    expect(sent).toHaveLength(EMAILS_PER_INVOICE)
    vi.setSystemTime(START + 86_400_000)
    expect((await me.email(100)).status).toBe(200)
  })

  it("holds each business to its limit, which turning the cloud off doesn't restart", async () => {
    const { ada, sent } = setup()
    const me = await ada()
    const [{ business_id }] = await rows(db, "businesses")
    await db
      .prepare("INSERT INTO cloud_emails (business_id, day, count) VALUES (?1, ?2, ?3)")
      .bind(business_id, Math.floor(START / 86_400_000), EMAILS_PER_DAY - 2)
      .run()
    const responses = await Promise.all([1, 2, 3, 4, 5].map((n) => me.email(n)))
    expect(responses.filter((one) => one.status === 200)).toHaveLength(2)
    await me.as("DELETE", "invoices")
    expect(await stored()).toEqual([])
    await me.upload()
    expect(await refusal(me.email(9))).toEqual([429, "email_quota"])
    expect(sent).toHaveLength(2)
  })

  it("says and sends nothing for an ID used for another invoice, or another business's invoice", async () => {
    const { ada, person, sent } = setup()
    const me = await ada()
    await me.upload({ number: "INV-2" }, uuid(2))
    await me.email(1)
    expect(await refusal(me.email(1, uuid(2)))).toEqual([400, "invalid_request"])
    const bob = await person(BOB)
    expect(await refusal(bob.email(1))).toEqual([404, "not_found"])
    expect(sent).toHaveLength(1)
    // The same ID of Bob's own invoice is his own email, and tells nothing of Ada's.
    await bob.upload()
    expect(await bob.answer(1)).toEqual({ status: "sent", pdf: true, error: null })
    const businesses = new Set((await stored()).map((row) => row.business_id))
    expect(businesses.size).toBe(2)
  })

  it("saves one ID once when the database is asked at once", async () => {
    const { ada } = setup()
    await ada()
    const [{ business_id }] = await rows(db, "businesses")
    const claims = await Promise.all(
      Array.from({ length: 20 }, () =>
        claimEmail(db, business_id as string, { emailId: uuid(1), documentId: DOC, time: START }),
      ),
    )
    expect(claims.filter((claim) => claim.claimed)).toHaveLength(1)
  })
})

describe("the queue of bounces", () => {
  async function emailed() {
    const run = setup({ send: async () => "message-1" })
    const me = await run.ada()
    await me.email()
    return me
  }

  it("adds one event for a bounce and one for a complaint, however often they arrive", async () => {
    const me = await emailed()
    const first = batchOf({ body: bounced("message-1") }, { body: bounced("<message-1>") })
    await consume(first.batch)
    await Promise.all([consume(batchOf({ body: bounced("message-1") }).batch), consume(batchOf({ body: complained("message-1") }).batch)])
    expect(first.done).toEqual(["ack 0", "ack 1"])
    const events = await me.events()
    expect(events.map((event) => [event.number, event.type, event.data])).toEqual([
      [1, "bounced", { bounce: "hard" }],
      [2, "complained", {}],
    ])
    expect(JSON.stringify(events)).not.toContain(CLIENT)
  })

  it("acknowledges what isn't ours or is malformed", async () => {
    const me = await emailed()
    const { batch, done } = batchOf(
      { body: null },
      { body: "text" },
      { body: { type: "cf.email.sending.message.delivered", payload: { messageId: "message-1" } } },
      { body: { type: "toString", payload: { messageId: "message-1" } } },
      { body: { type: "cf.email.sending.message.bounced" } },
      { body: { type: "cf.email.sending.message.bounced", payload: { messageId: 5 } } },
    )
    await consume(batch)
    expect(done).toEqual([0, 1, 2, 3, 4, 5].map((n) => `ack ${n}`))
    expect(await me.events()).toEqual([])
  })

  it("tries again a few times for a message ID it doesn't have, then lets it go", async () => {
    await emailed()
    const early = batchOf({ body: bounced("message-2"), attempts: 1 })
    await consume(early.batch)
    expect(early.done).toEqual(["retry 0"])
    expect(early.delays).toEqual([60])
    const last = batchOf({ body: bounced("message-2"), attempts: 4 })
    await consume(last.batch)
    expect(last.done).toEqual(["ack 0"])
  })

  it("finds the email once its ID is saved", async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    const { ada, sent } = setup({ send: async () => (await held, "message-1") })
    const me = await ada()
    const asked = me.email()
    await vi.waitFor(() => expect(sent).toHaveLength(1))
    const early = batchOf({ body: bounced("message-1", "soft") })
    await consume(early.batch)
    expect(early.done).toEqual(["retry 0"])
    release()
    await asked
    await consume(batchOf({ body: bounced("message-1", "soft"), attempts: 2 }).batch)
    expect(await me.events()).toMatchObject([{ number: 1, type: "bounced", data: { bounce: "soft" } }])
  })

  it("is harmless after turning off or leaving", async () => {
    const me = await emailed()
    await me.as("DELETE", "invoices")
    const late = batchOf({ body: bounced("message-1"), attempts: 4 })
    await consume(late.batch)
    expect(late.done).toEqual(["ack 0"])
    expect(await me.events()).toEqual([])
    await me.as("DELETE", "account")
    const later = batchOf({ body: complained("message-1"), attempts: 4 })
    await consume(later.batch)
    expect(later.done).toEqual(["ack 0"])
    expect(await rows(db, "events")).toEqual([])
  })

  it("asks again only when the database fails", async () => {
    const broken = {
      prepare: () => {
        throw new Error(CLIENT)
      },
    } as unknown as D1Database
    const logged = vi.spyOn(console, "log").mockImplementation(() => {})
    const { batch, done } = batchOf({ body: bounced("message-1"), attempts: 9 }, { body: "not ours" })
    await consume(batch, broken)
    expect(done).toEqual(["retry 0", "ack 1"])
    expect(JSON.stringify(logged.mock.calls)).not.toContain(CLIENT)
    logged.mockRestore()
  })
})

describe("reporting", () => {
  it("puts a report link in the email and in the page's answer only when an address is set", async () => {
    for (const report of ["abuse@example.com", undefined]) {
      await db.batch(TABLES.map((table) => db.prepare(`DELETE FROM "${table}"`)))
      const { ada, sent } = setup({ env: { ...ENV, ...(report ? { REPORT_EMAIL: report } : {}) } })
      await (await ada()).email()
      if (report) {
        expect(sent[0].html).toContain("Report this invoice")
        expect(sent[0].text).toContain(report)
      } else expect(sent[0].html + sent[0].text).not.toContain("Report this")
    }
  })
})
