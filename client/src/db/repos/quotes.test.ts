import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { row, rows } from "../query.ts"
import { readChanges } from "../replay.ts"
import { ValidationError } from "./common.ts"
import {
  checkIssue,
  copyDocument,
  declineQuote,
  deleteDraft,
  documentEventsQuery,
  draftOf,
  getDocument,
  issueDocument,
  newCreditNote,
  restoreDraft,
  saveDraft,
  StatusError,
  voidDocument,
  type DocumentDraft,
} from "./documents.ts"
import { saveParty } from "./parties.ts"
import {
  getQuoteProgress,
  invoiceQuote,
  newQuote,
  quoteInvoice,
  type QuotePart,
} from "./quotes.ts"
import { setSetting } from "./settings.ts"
import { saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

type Books = Awaited<ReturnType<typeof books>>

const today = "2026-03-01"

function quote({ db, client, item, tax }: Books, values: Partial<DocumentDraft> = {}, issue = true) {
  const id = saveDraft(db, {
    type: "quote",
    party_id: client,
    issue_date: today,
    expires_on: "2026-03-31",
    lines: [{ id: crypto.randomUUID(), item_id: item, quantity: "1", unit_price: "100", tax_group_id: tax }],
    ...values,
  })
  if (issue) issueDocument(db, id)
  return id
}

const line = (unit_price: string, values: object = {}) => ({
  id: crypto.randomUUID(),
  name: "Work",
  quantity: "1",
  unit_price,
  ...values,
})

const net = (db: Database, id: string) => {
  const { total, tax_total } = getDocument(db, id)!
  return total - tax_total
}

function refused(db: Database, run: () => unknown, expected: string[]) {
  const seq = readChanges(db).at(-1)!.seq
  try {
    run()
    expect.unreachable("should have been refused")
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    expect(error.problems.map(({ field }) => field)).toEqual(expected)
    expect(readChanges(db, seq)).toEqual([])
    return error.message
  }
}

test("a new quote takes the client's defaults and the quote settings, and isn't saved", async () => {
  const set = await books()
  const { db, client } = set
  setSetting(db, "notes", "Invoice note")
  setSetting(db, "quote_notes", "Quote note")
  const seq = readChanges(db).at(-1)!.seq
  expect(newQuote(db, { party_id: client, today })).toMatchObject({
    type: "quote",
    party_id: client,
    issue_date: today,
    expires_on: "2026-03-31",
    notes: "Quote note",
    terms: null,
    is_exempt: true,
  })
  setSetting(db, "quote_valid_days", 0)
  expect(newQuote(db, { today })).toMatchObject({ party_id: null, expires_on: today })
  expect(readChanges(db, seq + 1)).toEqual([])
})

test("invoicing everything keeps the lines and discounts, accepts the quote, and keeps its net", async () => {
  const set = await books()
  const { db, client, tax } = set
  saveParty(db, { id: client, exemptions: [], terms_days: 7 })
  const id = quote(set, {
    discount: { type: "percent", value: "7.5" },
    po_number: "PO 4",
    lines: [
      line("33.33", { quantity: "3", tax_group_id: tax, discount: { type: "fixed", value: "1.01" } }),
      line("19.99", { name: "Other" }),
      line("12", { kind: "shipping", name: "Post" }),
    ],
  })
  // The rates changing moves the tax, never the net.
  saveTaxRate(db, { id: set.rates[0], name: "State", rate: "9", jurisdiction: "state" })
  const seq = readChanges(db).at(-1)!.seq
  const preview = quoteInvoice(db, id, { type: "all" }, today)
  expect(readChanges(db, seq)).toEqual([])
  expect(preview).toMatchObject({
    type: "invoice",
    party_id: client,
    source_document_id: id,
    issue_date: today,
    due_date: "2026-03-08",
    po_number: "PO 4",
    discount: { type: "percent", value: "7.5" },
  })

  const invoice = invoiceQuote(db, id, { type: "all" }, today, "sam")
  expect(getDocument(db, invoice)!.status).toBe("draft")
  expect(net(db, invoice)).toBe(net(db, id))
  expect(getDocument(db, invoice)!.lines.map((l) => l.id)).not.toContain(getDocument(db, id)!.lines[0].id)
  expect(getDocument(db, id)!.status).toBe("accepted")
  expect(documentEventsQuery(id).read(db).map((e) => [e.type, e.data?.invoice_id])).toEqual([
    ["issued", undefined],
    ["accepted", undefined],
    ["invoiced", invoice],
  ])
  expect(documentEventsQuery(invoice).read(db)).toMatchObject([
    { type: "created_from_quote", actor: "sam", data: { quote_id: id, number: "QUO-0001" } },
  ])
  expect(getQuoteProgress(db, id)).toMatchObject({
    net: net(db, id),
    invoiced: 0,
    drafted: net(db, id),
    left: 0,
    invoices: [{ id: invoice }],
  })
  refused(db, () => invoiceQuote(db, id, { type: "all" }, today), ["part.type"])
  refused(db, () => invoiceQuote(db, id, { type: "amount", value: 1 }, today), ["part.value"])
  issueDocument(db, invoice)
  expect(getDocument(db, id)!.state).toBe("invoiced")
})

test("a part is shared over the lines to the cent, leaving out what comes to nothing", async () => {
  const set = await books()
  const { db, tax } = set
  const id = quote(set, {
    lines: [
      line("66.67", { name: "Design", tax_group_id: tax }),
      line("33.32"),
      line("0.01", { kind: "shipping", name: "Stamp" }),
      line("0", { name: "Free" }),
    ],
  })
  const half = quoteInvoice(db, id, { type: "percent", value: " 30 " }, today)
  expect(half.lines).toMatchObject([
    { name: "Design", description: "30% of $100.00 quoted", quantity: "1", unit_price: "20.00", tax_group_id: tax },
    { name: "Work", unit_price: "10.00", tax_group_id: null },
  ])
  expect(half.discount).toBeUndefined()
  expect(half.lines[0]).not.toHaveProperty("item_id")
  const fixed = quoteInvoice(db, id, { type: "amount", value: 10_000 }, today)
  expect(fixed.lines.map((l) => [l.kind, l.description])).toEqual([
    ["item", "Part of $100.00 quoted"],
    ["item", "Part of $100.00 quoted"],
    ["shipping", "Part of $100.00 quoted"],
  ])
})

test("percentages are exact, and only rounding can't take them past what's left", async () => {
  const set = await books()
  const { db } = set
  const id = quote(set, { lines: [line("1.01")] })
  for (const value of ["0", "100.0001", "-1", "a", ""]) {
    refused(db, () => invoiceQuote(db, id, { type: "percent", value }, today), ["part.value"])
  }
  expect(refused(db, () => invoiceQuote(db, id, { type: "percent", value: "0.1" }, today), ["part.value"])).toMatch(
    /nothing/
  )
  for (const value of [0, -1, 1.5, 102]) {
    refused(db, () => invoiceQuote(db, id, { type: "amount", value }, today), ["part.value"])
  }
  // Half of 101 cents is 50.5: 51, then the 50 that are left.
  const first = invoiceQuote(db, id, { type: "percent", value: "50" }, today)
  expect(net(db, first)).toBe(51)
  const over = refused(db, () => invoiceQuote(db, id, { type: "percent", value: "51" }, today), ["part.value"])
  expect(over).toMatch(/\$0\.50 left of QUO-0001.*own invoice/)
  const second = invoiceQuote(db, id, { type: "percent", value: "50" }, today)
  expect(net(db, second)).toBe(50)
  expect(getQuoteProgress(db, id)!.left).toBe(0)

  const whole = quote(set, { lines: [line("0.07")] })
  expect(net(db, invoiceQuote(db, whole, { type: "percent", value: "100.000" }, today))).toBe(7)
})

test("only an issued or accepted quote can be invoiced, expired or not", async () => {
  const set = await books()
  const { db } = set
  const draft = quote(set, {}, false)
  refused(db, () => invoiceQuote(db, draft, { type: "all" }, today), ["quote_id"])
  const declined = quote(set)
  declineQuote(db, declined)
  refused(db, () => invoiceQuote(db, declined, { type: "all" }, today), ["quote_id"])
  const gone = quote(set)
  voidDocument(db, gone)
  refused(db, () => invoiceQuote(db, gone, { type: "all" }, today), ["quote_id"])
  const invoice = invoiceQuote(db, quote(set, { expires_on: "2000-01-01" }), { type: "all" }, today)
  refused(db, () => invoiceQuote(db, invoice, { type: "all" }, today), ["quote_id"])
  const open = quote(set)
  refused(db, () => invoiceQuote(db, open, { type: "all" }, "soon"), ["today"])
  expect(getQuoteProgress(db, invoice)).toBeNull()
})

test("issuing holds an invoice to the quote's net, client and currency", async () => {
  const set = await books()
  const { db, client, tax } = set
  const id = quote(set)
  const first = invoiceQuote(db, id, { type: "percent", value: "60" }, today)
  const second = invoiceQuote(db, id, { type: "percent", value: "40" }, today)
  const grow = (invoice: string, unit_price: string) => {
    const draft = draftOf(getDocument(db, invoice)!)
    saveDraft(db, { ...draft, lines: [{ ...draft.lines[0], unit_price, tax_group_id: tax }] })
  }
  // Drafts don't block each other at issue: only what has been issued counts.
  grow(second, "60")
  expect(getQuoteProgress(db, id)).toMatchObject({ drafted: 12_000, left: 0 })
  issueDocument(db, second)
  expect(checkIssue(db, first)).toMatchObject([{ field: "lines", level: "error" }])
  expect(refused(db, () => issueDocument(db, first), ["lines"])).toMatch(
    /\$40\.00 left of QUO-0001; work beyond the quote goes on its own invoice/
  )
  grow(first, "40")
  const other = saveParty(db, { name: "Other", is_client: true })
  saveDraft(db, { ...draftOf(getDocument(db, first)!), party_id: other, currency: "EUR" })
  refused(db, () => issueDocument(db, first), ["party_id", "currency"])
  saveDraft(db, { ...draftOf(getDocument(db, first)!), party_id: client, currency: "USD" })
  issueDocument(db, first)

  // A credit note doesn't free anything.
  const note = saveDraft(db, newCreditNote(db, { document_id: first, today }))
  issueDocument(db, note)
  expect(getQuoteProgress(db, id)).toMatchObject({ invoiced: 10_000, left: 0 })
})

test("a quote can't be voided or declined while an invoice from it isn't void", async () => {
  const set = await books()
  const { db } = set
  const id = quote(set)
  const invoice = invoiceQuote(db, id, { type: "all" }, today)
  expect(refused(db, () => voidDocument(db, id), ["invoices"])).toMatch(/draft invoice/)
  issueDocument(db, invoice)
  expect(refused(db, () => voidDocument(db, id), ["invoices"])).toMatch(/INV-0001/)
  expect(() => declineQuote(db, id)).toThrow(StatusError)
  voidDocument(db, invoice)
  expect(getQuoteProgress(db, id)).toMatchObject({ invoiced: 0, drafted: 0, left: 10_000 })
  const again = invoiceQuote(db, id, { type: "all" }, today)
  const kept = draftOf(getDocument(db, again)!)
  deleteDraft(db, again)
  voidDocument(db, id)
  // Undoing the delete afterwards gives a draft that can't be issued.
  const restored = restoreDraft(db, kept)
  refused(db, () => issueDocument(db, restored), ["source_document_id"])

  const copy = copyDocument(db, id, today)
  expect(getDocument(db, copy)).toMatchObject({ status: "draft", source_document_id: null })
})

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test("random parts, drafts, voids and deletions never pass a quote's net", { timeout: 30_000 }, async () => {
  const set = await books()
  const { db, tax } = set
  const next = random(1)
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(values: T[]) => values[int(values.length)]
  const money = () => String((1 + int(3000)) / 100)
  const quotes = Array.from({ length: 4 }, () =>
    quote(set, {
      discount: pick([null, { type: "percent", value: "12.5" }, { type: "fixed", value: "3.33" }]),
      lines: Array.from({ length: 1 + int(4) }, () =>
        line(money(), {
          quantity: pick(["1", "3", "0.333"]),
          tax_group_id: pick([null, tax]),
          kind: pick(["item", "item", "shipping"]),
        })
      ),
    })
  )
  const invoices = (status: string) =>
    rows<{ id: string }>(db, "SELECT id FROM documents WHERE type = 'invoice' AND status = ?", [status])
      .map(({ id }) => id)
  const any = (status: string) => pick(invoices(status)) ?? "none"
  let rests = 0

  const operations: Record<string, () => unknown> = {
    part: () => {
      const part: QuotePart = pick<QuotePart>([
        { type: "all" },
        { type: "percent", value: pick(["10", "33.333", "50", "100"]) },
        { type: "amount", value: int(3000) },
      ])
      return invoiceQuote(db, pick(quotes), part, today)
    },
    rest: () => {
      const id = pick(quotes)
      const { left, net: quoted } = getQuoteProgress(db, id)!
      invoiceQuote(db, id, { type: "amount", value: left }, today)
      const after = getQuoteProgress(db, id)!
      expect(after.invoiced + after.drafted).toBe(quoted)
      rests++
    },
    issue: () => issueDocument(db, any("draft")),
    grow: () => {
      const found = getDocument(db, any("draft"))
      if (!found) throw new Error("No document to grow")
      const draft = draftOf(found)
      draft.lines[0].unit_price = money()
      return saveDraft(db, draft)
    },
    void: () => voidDocument(db, any("issued")),
    delete: () => deleteDraft(db, any("draft")),
  }

  const done = new Map<string, number>()
  let turnedDown = 0
  const names = Object.keys(operations)
  for (let i = 0; i < 300; i++) {
    const name = pick(names)
    const seq = row(db, "SELECT max(seq) AS n FROM changes")!.n
    try {
      operations[name]()
      done.set(name, (done.get(name) ?? 0) + 1)
    } catch (error) {
      if (!/ValidationError|StatusError|No (row|document)/.test(String(error))) throw error
      turnedDown++
      expect(row(db, "SELECT max(seq) AS n FROM changes")!.n).toBe(seq)
    }
    for (const id of quotes) {
      const { net: quoted, invoiced, drafted, left } = getQuoteProgress(db, id)!
      expect(invoiced).toBeLessThanOrEqual(quoted)
      expect(left).toBe(Math.max(0, quoted - invoiced - drafted))
    }
  }
  expect([...done.keys()].sort()).toEqual([...names].sort())
  expect(rests).toBeGreaterThan(5)
  expect(turnedDown).toBeGreaterThan(30)
})
