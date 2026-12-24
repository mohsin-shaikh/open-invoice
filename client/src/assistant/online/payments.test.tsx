// The payment and credit tools on the real app, read back from the books.

import { screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { today } from "../../core/read"
import { getDocument, issueDocument, listDocuments, newCreditNote, saveDraft } from "../../db/repos/documents"
import { listParties } from "../../db/repos/parties"
import { listPayments, receivePayment, recordRefund } from "../../db/repos/payments"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { answer, ask, call, leave } from "../../test/online"

afterEach(leave)

const two = { clients: [{ name: "Initech" }], issued: [{ client: "Initech" }, { client: "Initech" }] }

const balances = () =>
  readBooks((db) =>
    Object.fromEntries(
      listDocuments(db, { type: "invoice" }).map(({ id }) => {
        const found = getDocument(db, id)!
        return [found.number!, found.balance]
      }),
    ),
  )
const payments = () => readBooks((db) => listPayments(db))

/** Money from the only client, with `spare` left over as credit unless it's applied. */
function receive(amount: number, paid_on = "2026-01-05", on?: { number: string; amount: number }) {
  return changeBooks((db) => {
    const invoice = on && listDocuments(db, { type: "invoice" }).find((found) => found.number === on.number)!.id
    return receivePayment(db, {
      party_id: listParties(db, { role: "client" })[0].id,
      currency: "USD",
      amount,
      paid_on,
      method: "Check",
      allocations: invoice ? [{ document_id: invoice, amount: on!.amount }] : [],
    })
  })
}

function creditNote(number = "INV-0001") {
  return changeBooks((db) => {
    const invoice = listDocuments(db, { type: "invoice" }).find((found) => found.number === number)!.id
    const id = saveDraft(db, { ...newCreditNote(db, { document_id: invoice, today: today() }), id: crypto.randomUUID() }) as unknown as string
    issueDocument(db, id)
    return { id, number: getDocument(db, id)!.number! }
  })
}

/** Runs the command and answers the question it ends in. */
async function answered(button: "Allow" | "Don't allow", name: string, args: Record<string, unknown>) {
  const pending = ask(name.replaceAll("_", " "), call(name, args))
  const asked = await answer(button)
  return { ...(await pending), asked }
}

async function allowed(name: string, args: Record<string, unknown>) {
  const result = await answered("Allow", name, args)
  expect(result.status, result.message).toBe("done")
  return result
}

/** The command stops with this, and no money has moved. */
async function stops(words: string | RegExp, name: string, args: Record<string, unknown>) {
  const before = [await payments(), await balances()]
  const result = await ask(name.replaceAll("_", " "), call(name, args))
  expect(result.status, result.message).not.toBe("done")
  expect(result.message).toMatch(words)
  expect([await payments(), await balances()]).toEqual(before)
}

async function refused(name: string, args: Record<string, unknown>) {
  const before = [await payments(), await balances()]
  const result = await answered("Don't allow", name, args)
  expect(result.status).toBe("failed")
  expect([await payments(), await balances()]).toEqual(before)
  return result
}

describe("record_payment", () => {
  test("on an invoice, with every detail", async () => {
    await seedBooks(two)
    await renderBooks("/clients")
    const result = await allowed("record_payment", {
      invoice: "INV-0002",
      amount: 40.25,
      date: "2026-03-04",
      method: "ach",
      reference: "TX-9",
      notes: "First half",
    })
    expect(result.asked).toContain("Records a payment of 40.25 USD on INV-0002")
    await waitFor(async () => expect((await balances())["INV-0002"]).toBe(5975))
    expect(await payments()).toMatchObject([
      { amount: 4025, paid_on: "2026-03-04", method: "ACH", reference: "TX-9", notes: "First half" },
    ])
  })

  test("from a client, the page spreads it over their invoices", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    await allowed("record_payment", { client: "initech", amount: 150 })
    await waitFor(async () => expect(await balances()).toEqual({ "INV-0001": 0, "INV-0002": 5000 }))
  })

  test("in a currency they owe nothing in, kept as credit", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    const result = await allowed("record_payment", { client: "Initech", amount: 80, currency: "eur", date: "2026-03-04" })
    expect(result.asked).toContain("Records a payment of 80.00 EUR from Initech")
    await waitFor(async () => expect(await payments()).toMatchObject([{ currency: "EUR", amount: 8000, remaining: 8000 }]))
    expect(await balances()).toEqual({ "INV-0001": 10000, "INV-0002": 10000 })
  })

  test("on the open invoice, all that's owed when no amount is said", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    await ask("open INV-0001", call("open_record", { kind: "invoice", number: "INV-0001" }))
    await allowed("record_payment", {})
    await waitFor(async () => expect((await balances())["INV-0001"]).toBe(0))
  })

  test("more than is owed needs to be told to keep it", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    await stops(/more than the 100\.00 owed.*keep the extra/, "record_payment", { invoice: "1", amount: 120 })
    await allowed("record_payment", { invoice: "1", amount: 120, keep_extra: true })
    await waitFor(async () => expect(await payments()).toMatchObject([{ amount: 12000, remaining: 2000 }]))
  })

  test("says why it can't", async () => {
    await seedBooks({ clients: [{ name: "Acme Corp" }, { name: "Acme Ltd" }], issued: [{ client: "Acme Corp" }] })
    await renderBooks("/invoices")
    await stops("I couldn't find an invoice for “INV-0009”.", "record_payment", { invoice: "INV-0009" })
    await stops(/More than one client matches “Acme”/, "record_payment", { client: "Acme", amount: 5 })
    await stops("INV-0001 is for Acme Corp, not Globex.", "record_payment", { invoice: "1", client: "Globex" })
    await stops(/is in USD, not EUR/, "record_payment", { invoice: "1", currency: "eur" })
    await stops(/no payment method “Barter”/, "record_payment", { invoice: "1", method: "Barter" })
    await stops(/at most 2 decimals/, "record_payment", { invoice: "1", amount: 1.005 })
    await stops(/isn't a date/, "record_payment", { invoice: "1", date: "2026-02-30" })
    await stops(/more than zero/, "record_payment", { invoice: "1", amount: -5 })
  })

  test("a paid invoice takes no more", async () => {
    await seedBooks(two)
    await receive(10000, "2026-01-05", { number: "INV-0001", amount: 10000 })
    await renderBooks("/invoices")
    await stops("INV-0001 has nothing owed on it: it's paid.", "record_payment", { invoice: "INV-0001", amount: 5 })
  })

  test("refused, nothing is recorded", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    await refused("record_payment", { invoice: "INV-0001" })
    await refused("record_payment", { client: "Initech", amount: 30 })
  })
})

describe("refund_payment", () => {
  test("out of a client's payment", async () => {
    await seedBooks(two)
    await receive(3000)
    await renderBooks("/invoices")
    const result = await allowed("refund_payment", {
      client: "Initech",
      amount: 10,
      date: "2026-02-01",
      method: "Card",
      reference: "R1",
      notes: "Sorry",
    })
    expect(result.asked).toContain("Records a refund of 10 USD")
    await waitFor(async () => expect(await payments()).toHaveLength(2))
    expect((await payments()).find((found) => found.kind === "refund")).toMatchObject({
      amount: 1000,
      paid_on: "2026-02-01",
      method: "Card",
      reference: "R1",
      notes: "Sorry",
    })
  })

  test("all of a credit note's, and of a payment found by its date", async () => {
    await seedBooks(two)
    const note = await creditNote()
    await receive(700, "2026-01-07")
    await renderBooks("/invoices")
    await allowed("refund_payment", { credit_note: note.number })
    await waitFor(async () => expect((await payments()).filter((found) => found.kind === "refund")).toMatchObject([{ amount: 10000 }]))
    await allowed("refund_payment", { payment_date: "2026-01-07" })
    await waitFor(async () => expect((await payments()).filter((found) => found.kind === "refund")).toHaveLength(2))
  })

  test("says which when there are two, and when there's none", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    await stops("Initech has no unused credit.", "refund_payment", { client: "Initech" })
    await leave()
    await receive(1000, "2026-01-05")
    await receive(2000, "2026-01-06")
    await renderBooks("/invoices")
    await stops(/more than one: .*Jan 5, 2026/, "refund_payment", { client: "Initech" })
    await stops(/more than the 10\.00 left/, "refund_payment", { client: "Initech", payment_date: "2026-01-05", amount: 11 })
    await stops("I couldn't find a client for “Globex”.", "refund_payment", { client: "Globex" })
    await stops("I couldn't find a payment like that.", "refund_payment", { payment_date: "2025-01-01" })
  })

  test("refused, nothing is refunded", async () => {
    await seedBooks(two)
    await receive(3000)
    await renderBooks("/invoices")
    await refused("refund_payment", { client: "Initech" })
  })
})

describe("reverse_payment", () => {
  test("found by client, date and amount in the payments list", async () => {
    await seedBooks(two)
    await receive(10000, "2026-01-05", { number: "INV-0001", amount: 10000 })
    await receive(2000, "2026-01-06")
    await renderBooks("/invoices")
    const result = await allowed("reverse_payment", { client: "Initech", payment_date: "2026-01-05", amount: 100 })
    expect(result.asked).toContain("Reverses a payment of 100.00 USD")
    await waitFor(async () => expect((await balances())["INV-0001"]).toBe(10000))
  })

  test("on an invoice", async () => {
    await seedBooks(two)
    await receive(4000, "2026-01-05", { number: "INV-0002", amount: 4000 })
    await renderBooks("/invoices")
    await allowed("reverse_payment", { invoice: "INV-0002" })
    await waitFor(async () => expect((await balances())["INV-0002"]).toBe(10000))
  })

  test("a refund, and then the payment it came from", async () => {
    await seedBooks(two)
    const id = await receive(3000)
    await changeBooks((db) =>
      recordRefund(db, { source: { kind: "payment", id }, amount: 500, paid_on: "2026-01-09", method: null }),
    )
    await renderBooks("/invoices")
    await stops(/Reverse the refund, then the payment/, "reverse_payment", { client: "Initech", payment_date: "2026-01-05" })
    await allowed("reverse_payment", { kind: "refund", client: "Initech" })
    await waitFor(async () => expect((await payments()).some((found) => found.reversed)).toBe(true))
    await allowed("reverse_payment", { client: "Initech", payment_date: "2026-01-05" })
  })

  test("never picks between two, or makes one up", async () => {
    await seedBooks(two)
    await receive(1000)
    await receive(1000)
    await renderBooks("/invoices")
    await stops(/More than one payment matches/, "reverse_payment", { client: "Initech", amount: 10 })
    await stops("I couldn't find a payment like that.", "reverse_payment", { client: "Initech", amount: 11 })
    await stops(/no payment like that/, "reverse_payment", { invoice: "INV-0001" })
    await stops("Say which payment to reverse.", "reverse_payment", {})
  })

  test("refused, it stays", async () => {
    await seedBooks(two)
    await receive(4000, "2026-01-05", { number: "INV-0001", amount: 4000 })
    await renderBooks("/invoices")
    await refused("reverse_payment", { invoice: "INV-0001" })
  })
})

describe("apply_credit", () => {
  test("to the invoice named, and no other", async () => {
    await seedBooks(two)
    await receive(15000)
    await renderBooks("/invoices")
    const result = await allowed("apply_credit", { invoice: "INV-0002" })
    expect(result.asked).toContain("to INV-0002")
    expect(result.asked).not.toContain("INV-0001")
    await waitFor(async () => expect(await balances()).toEqual({ "INV-0001": 10000, "INV-0002": 0 }))
  })

  test("a part of one of two sources", async () => {
    await seedBooks(two)
    await receive(3000, "2026-01-05")
    await receive(2000, "2026-01-06")
    await renderBooks("/invoices")
    await stops(/more than one/, "apply_credit", { invoice: "INV-0001" })
    await allowed("apply_credit", { invoice: "INV-0001", payment_date: "2026-01-06", amount: 7.5 })
    await waitFor(async () => expect((await balances())["INV-0001"]).toBe(9250))
  })

  test("from a client, the page chooses the invoices", async () => {
    await seedBooks(two)
    await receive(15000)
    await renderBooks("/invoices")
    await stops("Say which invoice the amount is for.", "apply_credit", { client: "Initech", amount: 5 })
    await allowed("apply_credit", { client: "Initech" })
    await waitFor(async () => expect(await balances()).toEqual({ "INV-0001": 0, "INV-0002": 5000 }))
  })

  test("from a credit note", async () => {
    await seedBooks(two)
    const note = await creditNote("INV-0001")
    await renderBooks("/invoices")
    await allowed("apply_credit", { credit_note: note.number, invoice: "INV-0002" })
    await waitFor(async () => expect((await balances())["INV-0002"]).toBe(0))
  })

  test("says why it can't", async () => {
    await seedBooks(two)
    await renderBooks("/invoices")
    await stops("There's no credit to apply to INV-0001.", "apply_credit", { invoice: "INV-0001" })
    await stops("I couldn't find an invoice for “INV-0007”.", "apply_credit", { invoice: "INV-0007" })
    await leave()
    await receive(1000)
    await renderBooks("/invoices")
    await stops(/invalid|more than|Over/, "apply_credit", { invoice: "INV-0001", amount: 11 })
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
  })

  test("refused, nothing is applied", async () => {
    await seedBooks(two)
    await receive(15000)
    await renderBooks("/invoices")
    await refused("apply_credit", { invoice: "INV-0001" })
  })
})
