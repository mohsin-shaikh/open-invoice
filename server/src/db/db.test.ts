import type { D1Database } from "@cloudflare/workers-types"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { readSentInvoice } from "@open-invoice/shared"
import { testD1 } from "../testD1.ts"
import { checkCanSend, createBusiness, stopBusiness } from "./businesses.ts"
import { DbError, safely } from "./db.ts"
import {
  AmountError,
  BusinessStoppedError,
  InvoiceChangedError,
  InvoiceTooLargeError,
  InvoiceVoidError,
  NotFoundError,
  NumberTakenError,
} from "./errors.ts"
import { addEvent, eventsAfter } from "./events.ts"
import {
  deleteBusinessInvoices,
  getSentInvoice,
  saveSentInvoice,
  setSettledOutside,
  voidSentInvoice,
  type InvoiceToSend,
} from "./invoices.ts"
import { closeLink, invoiceByToken, openLink, replaceLink } from "./links.ts"
import { readWhole } from "./money.ts"
import {
  BIG_LOGO,
  caught,
  changed,
  clearTables,
  DOC,
  invoice,
  rows,
  SECRET,
  SMALL_LOGO,
  TABLES,
  toSend,
} from "./testInvoices.ts"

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

const send = async (what: InvoiceToSend = toSend, to = business) => (await saveSentInvoice(db, to, what)).added
const state = () => Promise.all(TABLES.map((table) => rows(db, table)))

describe("businesses", () => {
  it("are created with their own ids", async () => {
    expect(await createBusiness(db, "Other")).not.toBe(business)
    expect(await caught(createBusiness(db, ""))).toMatchObject({ category: "check" })
  })

  it("can't send or link once stopped, and their links show nothing", async () => {
    await send()
    const token = await openLink(db, business, DOC)
    await checkCanSend(db, business)
    await stopBusiness(db, business)
    const [first] = await rows(db, "businesses")
    await stopBusiness(db, business)
    expect(await rows(db, "businesses")).toEqual([first])

    const before = await state()
    expect(await invoiceByToken(db, token)).toBeNull()
    const refused = [
      () => checkCanSend(db, business),
      () => send(),
      () => send({ ...toSend, client_email: "other@initech.example" }),
      () => send(changed({ document_id: "doc-2", number: "INV-0002", logo: SMALL_LOGO })),
      () => openLink(db, business, DOC),
      () => replaceLink(db, business, DOC),
    ]
    for (const attempt of refused) expect(await caught(attempt())).toBeInstanceOf(BusinessStoppedError)
    expect(await state()).toEqual(before)
    // A bounce can still arrive, and the business can still take its invoices back.
    expect(await addEvent(db, business, { type: "bounced", document_id: DOC })).toBe(1)
    await closeLink(db, business, DOC)
    await deleteBusinessInvoices(db, business)
  })

  it("that aren't there are refused", async () => {
    const none = crypto.randomUUID()
    const refused = [
      () => stopBusiness(db, none),
      () => checkCanSend(db, none),
      () => send(toSend, none),
      () => openLink(db, none, DOC),
    ]
    for (const attempt of refused) expect(await caught(attempt())).toBeInstanceOf(NotFoundError)
  })
})

describe("sent invoices", () => {
  it("are saved and read back whole", async () => {
    expect(await send()).toBe(true)
    expect(await getSentInvoice(db, business, DOC)).toEqual({ ...toSend, settled_outside: 0, status: "open" })
    expect(await getSentInvoice(db, business, "doc-2")).toBeNull()
    expect(await rows(db, "sent_logos")).toEqual([])
    const [{ content }] = await rows(db, "sent_invoices")
    expect(JSON.parse(content as string)).not.toHaveProperty("logo")
  })

  it("take only a new email and payment link when sent again", async () => {
    await send(changed({ logo: SMALL_LOGO }))
    // Another order of keys, which reading puts back.
    const read = readSentInvoice(Object.fromEntries(Object.entries({ ...invoice, logo: SMALL_LOGO }).reverse()))
    if (!read.ok) throw new Error("Not valid.")
    const again = { invoice: read.invoice, client_email: "other@initech.example", payment_link: "https://paypal.me/a" }
    expect(await send(again)).toBe(false)
    expect(await getSentInvoice(db, business, DOC)).toEqual({ ...again, settled_outside: 0, status: "open" })
    expect(await rows(db, "sent_logos")).toHaveLength(1)
  })

  it("refuse other content, the logo included, and change nothing", async () => {
    for (const logo of [null, SMALL_LOGO]) {
      await clearTables(db)
      business = await createBusiness(db, "Acme")
      await send(changed({ logo }))
      const before = await state()
      for (const changes of [
        { notes: null },
        { total: 1 },
        { number: "INV-0002" },
        { books_id: "books-2" },
        { logo: logo ? null : SMALL_LOGO },
        { logo: BIG_LOGO },
      ]) {
        const attempt = send({ ...changed({ logo, ...changes }), client_email: "other@initech.example" })
        expect(await caught(attempt)).toBeInstanceOf(InvoiceChangedError)
      }
      expect(await state()).toEqual(before)
    }
  })

  it("refuse a repeated number in the same books only", async () => {
    await send()
    const second = changed({ document_id: "doc-2", logo: SMALL_LOGO })
    expect(await caught(send(second))).toBeInstanceOf(NumberTakenError)
    expect(await rows(db, "sent_logos")).toEqual([])
    expect(await send(changed({ document_id: "doc-2", books_id: "books-2" }))).toBe(true)
    expect(await send(toSend, await createBusiness(db, "Other"))).toBe(true)
  })

  it("keep a logo of the largest size beside them", async () => {
    const large = changed({ logo: BIG_LOGO })
    expect(await send(large)).toBe(true)
    expect(await send(large)).toBe(false)
    expect((await getSentInvoice(db, business, DOC))?.invoice.logo).toBe(BIG_LOGO)
    expect((await invoiceByToken(db, await openLink(db, business, DOC)))?.invoice).toEqual(large.invoice)
  })

  it("take a row just under D1's limit, and refuse one too large", async () => {
    const nearly = changed({ notes: "é".repeat(940_000), logo: BIG_LOGO })
    expect(await send(nearly)).toBe(true)
    expect(await send(nearly)).toBe(false)
    expect((await getSentInvoice(db, business, DOC))?.invoice).toEqual(nearly.invoice)
    expect((await invoiceByToken(db, await openLink(db, business, DOC)))?.invoice).toEqual(nearly.invoice)

    // Within the limits readSentInvoice sets, yet more than a row holds. Fewer characters than bytes.
    const lines = Array.from({ length: 500 }, () => ({ ...invoice.lines[0], description: "é".repeat(2000) }))
    for (const what of [
      changed({ document_id: "doc-2", number: "2", lines }),
      changed({ document_id: "doc-2", number: "2", notes: SECRET.repeat(70_000) }),
      changed({ document_id: "doc-2", number: "2", logo: `data:image/png;base64,${"A".repeat(2_000_000)}` }),
      { ...changed({ document_id: "doc-2", number: "2" }), client_email: "a".repeat(2_000_000) },
    ])
      expect(await caught(send(what))).toBeInstanceOf(InvoiceTooLargeError)
    expect(await rows(db, "sent_invoices")).toHaveLength(1)
  })

  it("say what is due, never below 0", async () => {
    await send()
    expect(await setSettledOutside(db, business, DOC, 1000)).toBe(35000)
    expect(await setSettledOutside(db, business, DOC, 1000)).toBe(35000)
    expect(await setSettledOutside(db, business, DOC, 99999)).toBe(0)
    expect((await getSentInvoice(db, business, DOC))?.settled_outside).toBe(99999)
  })

  it("can be voided, and the link says so", async () => {
    await send()
    const token = await openLink(db, business, DOC)
    await voidSentInvoice(db, business, DOC)
    await voidSentInvoice(db, business, DOC)
    expect((await invoiceByToken(db, token))?.status).toBe("void")
    expect(await caught(send())).toBeInstanceOf(InvoiceVoidError)
    expect((await getSentInvoice(db, business, DOC))?.status).toBe("void")
  })

  it("are deleted with their logos and links, and the events stay", async () => {
    await send(changed({ logo: SMALL_LOGO }))
    const token = await openLink(db, business, DOC)
    await replaceLink(db, business, DOC)
    await addEvent(db, business, { type: "viewed", document_id: DOC })
    await deleteBusinessInvoices(db, business)
    expect(await getSentInvoice(db, business, DOC)).toBeNull()
    expect(await invoiceByToken(db, token)).toBeNull()
    expect(await rows(db, "sent_logos")).toEqual([])
    expect(await rows(db, "invoice_links")).toEqual([])
    expect(await eventsAfter(db, business, 0, 10)).toHaveLength(1)
    expect(await send()).toBe(true)
  })

  it("refuse amounts that can't be kept exactly", async () => {
    await send()
    for (const amount of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
      const attempt = send(changed({ document_id: "doc-2", number: "2", total: amount }))
      expect(await caught(attempt)).toBeInstanceOf(AmountError)
      expect(await caught(setSettledOutside(db, business, DOC, amount))).toBeInstanceOf(AmountError)
    }
    // The database refuses them too.
    const bad = [
      ["-1", "check"],
      ["9007199254740992", "check"],
      ["1.5", "type"],
      ["'much'", "type"],
    ]
    for (const column of ["total", "settled_outside"])
      for (const [amount, category] of bad) {
        const update = safely(() => db.prepare(`UPDATE sent_invoices SET ${column} = ${amount}`).run())
        expect(await caught(update)).toMatchObject({ name: "DbError", category })
      }
  })

  it("read the largest safe amount exactly", async () => {
    await send(changed({ total: Number.MAX_SAFE_INTEGER }))
    expect((await getSentInvoice(db, business, DOC))?.invoice.total).toBe(Number.MAX_SAFE_INTEGER)
    expect(await setSettledOutside(db, business, DOC, 1)).toBe(Number.MAX_SAFE_INTEGER - 1)
    expect(await setSettledOutside(db, business, DOC, Number.MAX_SAFE_INTEGER)).toBe(0)
    expect(readWhole(36000)).toBe(36000)
    expect(() => readWhole(9007199254740992)).toThrow(AmountError)
    expect(() => readWhole("36000")).toThrow(AmountError)
  })

  it("keep the database's words out of errors", async () => {
    for (const what of [
      { ...toSend, client_email: "" },
      { ...toSend, payment_link: "" },
      changed({ logo: `data:image/svg+xml;base64,${SECRET}` }),
    ])
      expect(await caught(send(what))).toBeInstanceOf(DbError)
    // bind quotes the value it can't take.
    const unbound = safely(async () => db.prepare("SELECT ?1").bind({ toString: () => SECRET, SECRET }).all())
    expect(await caught(unbound)).toBeInstanceOf(DbError)
    const said = new DbError(new Error(`D1_ERROR: no such column: ${SECRET}`))
    expect(said.message).toBe("Database error (unknown).")
    expect(said.cause).toBeUndefined()
  })

  it("leave nothing of a save that fails part way", async () => {
    const before = await state()
    // The invoice goes in, then the logo is refused.
    expect(await caught(send(changed({ logo: SECRET })))).toMatchObject({ category: "check" })
    expect(await state()).toEqual(before)
  })
})

describe("links", () => {
  beforeEach(async () => {
    await send()
  })

  it("give one open link", async () => {
    const token = await openLink(db, business, DOC)
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(await openLink(db, business, DOC)).toBe(token)
    expect(await invoiceByToken(db, token)).toEqual({
      business_id: business,
      business_name: "Acme",
      invoice,
      settled_outside: 0,
      payment_link: null,
      status: "open",
    })
    const insert = (value: string) =>
      safely(() =>
        db
          .prepare("INSERT INTO invoice_links (token, business_id, document_id) VALUES (?1, ?2, ?3)")
          .bind(value, business, DOC)
          .run(),
      )
    expect(await caught(insert("a".repeat(43)))).toMatchObject({ category: "unique" })
    await closeLink(db, business, DOC)
    for (const value of ["a".repeat(42), "a".repeat(44), `${"a".repeat(42)}=`])
      expect(await caught(insert(value))).toMatchObject({ category: "check" })
  })

  it("stop working once closed or replaced", async () => {
    const first = await openLink(db, business, DOC)
    const second = await replaceLink(db, business, DOC)
    expect(second).not.toBe(first)
    expect(await invoiceByToken(db, first)).toBeNull()
    expect(await invoiceByToken(db, second)).not.toBeNull()
    await closeLink(db, business, DOC)
    await closeLink(db, business, DOC)
    expect(await invoiceByToken(db, second)).toBeNull()
    expect(await openLink(db, business, DOC)).not.toBe(second)
    expect(await invoiceByToken(db, "unknown")).toBeNull()
  })
})

describe("events", () => {
  beforeEach(async () => {
    await send()
  })

  const viewed = { type: "viewed", document_id: DOC }

  it("are numbered for each business and read in order", async () => {
    expect(await addEvent(db, business, viewed)).toBe(1)
    expect(await addEvent(db, business, { ...viewed, type: "bounced", data: { kind: "hard" } })).toBe(2)
    const other = await createBusiness(db, "Other")
    await send(toSend, other)
    expect(await addEvent(db, other, viewed)).toBe(1)
    expect(await eventsAfter(db, business, 1, 10)).toEqual([
      { number: 2, type: "bounced", document_id: DOC, data: { kind: "hard" }, created_at: expect.any(Date) },
    ])
    const [first] = await eventsAfter(db, business, 0, 1)
    expect(first.number).toBe(1)
    expect(Math.abs(first.created_at.getTime() - Date.now())).toBeLessThan(60_000)
  })

  it("leave no gap after one that was refused or rolled back", async () => {
    await addEvent(db, business, viewed)
    expect(await caught(addEvent(db, business, { ...viewed, document_id: "doc-9" }))).toBeInstanceOf(NotFoundError)
    // The count goes up, then the event is refused.
    expect(await caught(addEvent(db, business, { ...viewed, type: "" }))).toMatchObject({ category: "check" })
    expect(await caught(addEvent(db, business, { ...viewed, data: [SECRET] }))).toBeInstanceOf(DbError)
    expect(await addEvent(db, business, viewed)).toBe(2)
    expect((await eventsAfter(db, business, 0, 10)).map((event) => event.number)).toEqual([1, 2])
  })
})

describe("one business and another's rows", () => {
  it("can't be read, changed, closed or added to by any function", async () => {
    const other = await createBusiness(db, "Other")
    await send(changed({ logo: SMALL_LOGO }), other)
    const token = await openLink(db, other, DOC)
    await addEvent(db, other, { type: "viewed", document_id: DOC })
    const theirs = () => Promise.all(TABLES.map((table) => rows(db, table, other)))
    const before = await theirs()

    const refused: Record<string, () => Promise<unknown>> = {
      setSettledOutside: () => setSettledOutside(db, business, DOC, 1),
      voidSentInvoice: () => voidSentInvoice(db, business, DOC),
      openLink: () => openLink(db, business, DOC),
      closeLink: () => closeLink(db, business, DOC),
      replaceLink: () => replaceLink(db, business, DOC),
      addEvent: () => addEvent(db, business, { type: "viewed", document_id: DOC }),
    }
    for (const [name, attempt] of Object.entries(refused))
      await expect(attempt(), name).rejects.toThrow(NotFoundError)
    expect(await getSentInvoice(db, business, DOC)).toBeNull()
    expect(await eventsAfter(db, business, 0, 10)).toEqual([])

    // The same ids under this business make its own rows, and every function stays on them.
    expect(await send(changed({ total: 1 }))).toBe(true)
    expect((await getSentInvoice(db, business, DOC))?.invoice.logo).toBeNull()
    await checkCanSend(db, business)
    await setSettledOutside(db, business, DOC, 1)
    const own = await openLink(db, business, DOC)
    expect(own).not.toBe(token)
    await replaceLink(db, business, DOC)
    await voidSentInvoice(db, business, DOC)
    await closeLink(db, business, DOC)
    expect(await addEvent(db, business, { type: "viewed", document_id: DOC })).toBe(1)
    expect(await eventsAfter(db, business, 0, 10)).toHaveLength(1)
    await deleteBusinessInvoices(db, business)
    await stopBusiness(db, business)

    expect(await theirs()).toEqual(before)
    expect((await invoiceByToken(db, token))?.business_id).toBe(other)
  })

  it("can't be pointed at", async () => {
    const other = await createBusiness(db, "Other")
    await send(toSend, other)
    for (const [sql, value] of [
      ["INSERT INTO invoice_links (token, business_id, document_id) VALUES (?3, ?1, ?2)", "a".repeat(43)],
      ["INSERT INTO sent_logos (business_id, document_id, logo) VALUES (?1, ?2, ?3)", SMALL_LOGO],
    ]) {
      const insert = safely(() => db.prepare(sql).bind(business, DOC, value).run())
      expect(await caught(insert)).toMatchObject({ category: "foreign_key" })
    }
  })
})
