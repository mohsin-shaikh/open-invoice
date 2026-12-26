// The same things asked for at once. No function reads first and then writes, so one of each wins.

import type { D1Database } from "@cloudflare/workers-types"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { testD1 } from "../testD1.ts"
import { createBusiness } from "./businesses.ts"
import { InvoiceChangedError, NumberTakenError } from "./errors.ts"
import { addEvent, eventsAfter } from "./events.ts"
import { saveSentInvoice, type InvoiceToSend } from "./invoices.ts"
import { invoiceByToken, openLink, replaceLink } from "./links.ts"
import { changed, clearTables, DOC, rows, SMALL_LOGO, toSend } from "./testInvoices.ts"

let db: D1Database
let close: () => Promise<void>
let business: string

beforeAll(async () => {
  ;({ db, close } = await testD1())
})
afterAll(() => close())
beforeEach(async () => {
  await clearTables(db)
  business = await createBusiness(db, "Acme")
})

const times = <T>(count: number, work: (index: number) => Promise<T>) =>
  Promise.all(Array.from({ length: count }, (_, index) => work(index)))

const openRows = async () => (await rows(db, "invoice_links")).filter((row) => row.closed_at === null)

describe("at once", () => {
  it("saves identical requests once", async () => {
    const what = changed({ logo: SMALL_LOGO })
    const sent = await times(20, () => saveSentInvoice(db, business, what))
    expect(sent.filter((one) => one.added)).toHaveLength(1)
    expect(new Set(sent.map((one) => one.token)).size).toBe(1)
    expect(await rows(db, "sent_invoices")).toHaveLength(1)
    expect(await rows(db, "sent_logos")).toHaveLength(1)
  })

  it("lets one of two different contents or repeated numbers win", async () => {
    const race = async (first: InvoiceToSend, other: InvoiceToSend) => {
      const results = await Promise.allSettled([
        saveSentInvoice(db, business, first),
        saveSentInvoice(db, business, other),
      ])
      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1)
      return results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []))[0]
    }
    for (let round = 0; round < 10; round++) {
      const id = { document_id: `changed-${round}`, number: `changed-${round}` }
      expect(await race(changed(id), changed({ ...id, logo: SMALL_LOGO }))).toBeInstanceOf(InvoiceChangedError)
      const number = `taken-${round}`
      expect(
        await race(changed({ document_id: `a-${round}`, number }), changed({ document_id: `b-${round}`, number })),
      ).toBeInstanceOf(NumberTakenError)
    }
    expect(await rows(db, "sent_invoices")).toHaveLength(20)
  })

  it("numbers events without gaps or repeats", async () => {
    await saveSentInvoice(db, business, toSend)
    const numbers = await times(50, () => addEvent(db, business, { type: "viewed", document_id: DOC }))
    const expected = Array.from({ length: 50 }, (_, index) => index + 1)
    expect(numbers.sort((a, b) => a - b)).toEqual(expected)
    expect((await eventsAfter(db, business, 0, 100)).map((event) => event.number)).toEqual(expected)
  })

  it("opens one link", async () => {
    await saveSentInvoice(db, business, toSend)
    const tokens = await times(20, () => openLink(db, business, DOC))
    expect(new Set(tokens).size).toBe(1)
    expect(await rows(db, "invoice_links")).toHaveLength(1)
  })

  it("leaves one link open however opening and replacing cross", async () => {
    await saveSentInvoice(db, business, toSend)
    const first = await openLink(db, business, DOC)
    const tokens = await times(20, (index) => (index % 2 ? openLink : replaceLink)(db, business, DOC))
    const open = await openRows()
    expect(open).toHaveLength(1)
    expect(tokens).toContain(open[0].token)
    const working = await Promise.all([...new Set([first, ...tokens])].map((token) => invoiceByToken(db, token)))
    expect(working.filter(Boolean)).toHaveLength(1)
  })
})
