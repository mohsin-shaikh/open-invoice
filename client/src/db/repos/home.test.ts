import { expect, test } from "vitest"
import { issueDocument, saveDraft, voidDocument, type DocumentDraft } from "./documents.ts"
import { getHome } from "./home.ts"
import { saveParty } from "./parties.ts"
import { recordPayment, reversePayment } from "./payments.ts"
import { books } from "./testing.ts"

test("figures are per currency, and drafts, voids and quotes are never owed or invoiced", async () => {
  const { db, client } = await books()
  const other = saveParty(db, { name: "Initech", is_client: true })
  expect(getHome(db, "2026-06-15")).toEqual([])

  const make = (issue_date: string, due_date: string | null, values: Partial<DocumentDraft> = {}) =>
    saveDraft(db, {
      type: "invoice",
      party_id: client,
      issue_date,
      due_date,
      lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100" }],
      ...values,
    })
  const issue = (...args: Parameters<typeof make>) => {
    const id = make(...args)
    issueDocument(db, id)
    return id
  }
  // One per aging bucket, at its edges.
  issue("2026-06-01", "2026-06-15")
  issue("2026-05-01", "2026-06-14")
  issue("2026-05-01", "2026-05-16")
  issue("2026-04-01", "2026-05-15")
  issue("2026-03-01", "2026-03-17")
  issue("2025-07-01", "2026-03-16")
  const paid = issue("2025-06-30", null)
  const undated = issue("2026-06-02", null, { party_id: other })
  make("2026-06-03", null)
  voidDocument(db, issue("2026-06-04", null))
  issue("2026-06-05", null, { type: "quote" })
  issue("2026-06-06", null, { currency: "EUR" })

  const pay = (document_id: string, amount: number, paid_on: string) =>
    recordPayment(db, { document_id, amount, paid_on, method: null })
  pay(paid, 10000, "2026-06-10")
  pay(undated, 2500, "2026-06-01")
  reversePayment(db, pay(undated, 1000, "2026-06-02"))
  pay(undated, 500, "2026-05-31")

  const [usd, eur] = getHome(db, "2026-06-15")
  expect(usd).toMatchObject({
    currency: "USD",
    owed: { count: 7, total: 67000 },
    overdue: { count: 5, total: 50000 },
    drafts: { count: 1, total: 10000 },
    received: 12500,
  })
  expect(usd.aging.map((b) => [b.key, b.count, b.total])).toEqual([
    ["current", 1, 10000],
    ["days_1_30", 2, 20000],
    ["days_31_60", 1, 10000],
    ["days_61_90", 1, 10000],
    ["over_90", 1, 10000],
    ["undated", 1, 7000],
  ])
  expect(usd.months).toHaveLength(12)
  expect(usd.months[0]).toEqual({ month: "2025-07", count: 1, total: 10000 })
  expect(usd.months[1]).toEqual({ month: "2025-08", count: 0, total: 0 })
  expect(usd.months[11]).toEqual({ month: "2026-06", count: 2, total: 20000 })
  expect(usd.top_clients).toEqual([
    { party_id: client, name: "Globex", count: 7, total: 70000 },
    { party_id: other, name: "Initech", count: 1, total: 10000 },
  ])
  expect(eur).toMatchObject({ currency: "EUR", owed: { count: 1, total: 10000 }, received: 0 })
})
