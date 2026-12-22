import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { getDocument, issueDocument, newCreditNote, saveDraft } from "../../db/repos/documents"
import {
  getPayment,
  listClientCredit,
  listPayments,
  receivePayment,
  recordRefund,
} from "../../db/repos/payments"
import { routes as clientRoutes } from "../clients"
import { routes as invoiceRoutes } from "../invoices"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => void toast.dismiss())

const all = [...routes, ...invoiceRoutes, ...clientRoutes]

/** Two issued invoices of 240.00, the first due first. */
async function seeded() {
  const view = await renderRoutes(all, "payments")
  const { store, client, item } = view
  await act(() =>
    store.write((db) => {
      for (const [id, due_date] of [
        ["one", "2026-02-01"],
        ["two", "2026-03-01"],
      ]) {
        saveDraft(db, {
          id,
          type: "invoice",
          party_id: client,
          issue_date: "2026-01-01",
          due_date,
          lines: [{ id: `${id}-1`, item_id: item, quantity: "2", unit_price: "120" }],
        })
        issueDocument(db, id)
      }
    }),
  )
  const go = (path: string) => act(() => view.router.navigate(`/next/${path}`))
  const balance = async (id: string) => (await store.write((db) => getDocument(db, id)))!.balance
  const payments = () => store.write((db) => listPayments(db))
  const receive = (amount: number, allocations: [string, number][]) =>
    act(() =>
      store.write((db) =>
        receivePayment(db, {
          party_id: client,
          currency: "USD",
          amount,
          paid_on: "2026-01-05",
          method: "Check",
          allocations: allocations.map(([document_id, part]) => ({ document_id, amount: part })),
        }),
      ),
    )
  return { ...view, go, balance, payments, receive }
}

const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const press = (name: string | RegExp) => screen.getByRole("button", { name })

test("a payment fills the oldest first, can be split by hand and keeps the rest", async () => {
  const { user, go, balance, payments, router, client } = await seeded()
  await go(`payments/new?client=${client}`)
  await user.type(await screen.findByRole("textbox", { name: "Amount (USD)" }), "300")
  expect(field("Amount for INV-0001").value).toBe("240.00")
  expect(field("Amount for INV-0002").value).toBe("60.00")
  expect(screen.getByText("Applied $300.00 · $0.00 kept as credit")).toBeTruthy()

  await user.clear(field("Amount for INV-0001"))
  await user.type(field("Amount for INV-0001"), "100.10")
  await user.clear(field("Amount for INV-0002"))
  await user.type(field("Amount for INV-0002"), "240")
  expect(screen.getByText("Over by $40.10")).toBeTruthy()
  await user.click(press("Record payment"))
  expect(screen.getByRole("heading", { name: "1 problem to fix" })).toBeTruthy()
  expect(await payments()).toHaveLength(0)

  await user.click(press("Fill oldest first"))
  expect(field("Amount for INV-0001").value).toBe("240.00")
  expect(document.activeElement).toBe(field("Amount for INV-0001"))
  await user.clear(field("Amount for INV-0001"))
  await user.type(field("Amount for INV-0001"), "100.10")
  expect(screen.getByText("Applied $160.10 · $139.90 kept as credit")).toBeTruthy()
  await user.click(press("Record payment"))

  await screen.findByRole("heading", { level: 1, name: "Payment of $300.00" })
  expect(router.state.location.pathname).toMatch(/\/next\/payments\/[^/]+$/)
  expect(await balance("one")).toBe(13990)
  expect(await balance("two")).toBe(18000)
  expect((await payments())[0]).toMatchObject({ applied: 16010, remaining: 13990, method: "Check" })
})

test("an invoice's own row is first, and leaving with changes asks", async () => {
  const { user, go, router } = await seeded()
  await go("payments/new?invoice=two")
  const amount = await screen.findByRole<HTMLInputElement>("textbox", { name: "Amount (USD)" })
  expect(amount.value).toBe("240.00")
  expect(field("Amount for INV-0002").value).toBe("240.00")
  expect(field("Amount for INV-0001").value).toBe("")
  await user.clear(amount)
  await user.type(amount, "500")
  expect(field("Amount for INV-0001").value).toBe("240.00")
  expect(screen.getByText("Applied $480.00 · $20.00 kept as credit")).toBeTruthy()

  await user.click(press("Cancel"))
  const dialog = await screen.findByRole("alertdialog", { name: "Leave without saving?" })
  await user.click(within(dialog).getByRole("button", { name: "Stay" }))
  expect(router.state.location.pathname).toBe("/next/payments/new")
})

test("an overpayment from an invoice needs a tick, and the rest is credit", async () => {
  const { user, go, balance, payments } = await seeded()
  await go("invoices/one")
  const amount = await screen.findByRole("textbox", { name: "Amount" })
  await user.clear(amount)
  await user.type(amount, "250.05")
  const form = screen.getByRole("form", { name: "Record a payment" })
  await user.click(within(form).getByRole("checkbox", { name: "Keep the extra as credit" }))
  await user.click(within(form).getByRole("button", { name: "Record payment" }))
  await waitFor(async () => expect(await balance("one")).toBe(0))
  expect(await payments()).toMatchObject([{ amount: 25005, applied: 24000, remaining: 1005 }])
})

test("credit is applied from an invoice, taken off again and refunded", async () => {
  const { user, go, balance, payments, receive, store, client } = await seeded()
  await receive(30000, [["one", 24000]])
  await go("invoices/two")
  await user.click(await screen.findByRole("button", { name: "Apply credit" }))
  let dialog = await screen.findByRole("dialog", { name: "Apply credit" })
  const row = await within(dialog).findByRole<HTMLInputElement>("textbox", {
    name: "Amount for INV-0002",
  })
  expect(row.value).toBe("60.00")
  await user.clear(row)
  await user.type(row, "70")
  await user.click(within(dialog).getByRole("button", { name: "Apply credit" }))
  expect(within(dialog).getByText("Over by $10.00")).toBeTruthy()
  await user.clear(row)
  await user.type(row, "50")
  await user.click(within(dialog).getByRole("button", { name: "Apply credit" }))
  await waitFor(async () => expect(await balance("two")).toBe(19000))
  const heading = screen.getByRole("heading", { name: "Payments" })
  await waitFor(() => expect(document.activeElement).toBe(heading))

  await user.click(press("Take off $50.00 of the payment of Jan 5, 2026"))
  dialog = await screen.findByRole("alertdialog", { name: "Take $50.00 off INV-0002?" })
  const confirm = within(dialog).getByRole("button", { name: "Take off" })
  expect(confirm.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(confirm)
  await waitFor(async () => expect(await balance("two")).toBe(24000))

  await go(`clients/${client}`)
  await user.click(await screen.findByRole("button", { name: /^Refund \$60\.00 from/ }))
  dialog = await screen.findByRole("dialog", { name: "Record a refund" })
  const amount = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Amount" })
  expect(amount.value).toBe("60.00")
  await user.clear(amount)
  await user.type(amount, "60.01")
  await user.click(within(dialog).getByRole("button", { name: "Record refund" }))
  expect(within(dialog).getByText("That is more than what's left.")).toBeTruthy()
  expect(document.activeElement).toBe(amount)
  await user.clear(amount)
  await user.type(amount, "60")
  const record = within(dialog).getByRole("button", { name: "Record refund" })
  expect(record.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(record)
  await waitFor(async () => expect(await payments()).toHaveLength(2))
  expect(await store.write((db) => listClientCredit(db, client))).toEqual([])
  const credit = screen.getByRole("heading", { name: "Unused credit" })
  await waitFor(() => expect(document.activeElement).toBe(credit))
})

test("with several sources, one is chosen and focus comes back to the choice", async () => {
  const { user, go, receive } = await seeded()
  await receive(1000, [])
  await receive(2000, [])
  await go("invoices/one")
  const trigger = await screen.findByRole("button", { name: "Apply credit" })
  await user.click(trigger)
  await user.click(await screen.findByRole("menuitem", { name: /^\$20\.00 from/ }))
  const dialog = await screen.findByRole("dialog", { name: "Apply credit" })
  expect(within(dialog).getByText(/\$20\.00 left from/)).toBeTruthy()
  await user.click(within(dialog).getByRole("button", { name: "Cancel" }))
  await waitFor(() => expect(document.activeElement).toBe(trigger))
})

test("a refunded payment can't be reversed until the refund is", async () => {
  const { user, go, balance, receive, store } = await seeded()
  const id = await receive(30000, [
    ["one", 24000],
    ["two", 1000],
  ])
  const refund = await act(() =>
    store.write((db) =>
      recordRefund(db, {
        source: { kind: "payment", id },
        amount: 5000,
        paid_on: "2026-01-06",
        method: null,
      }),
    ),
  )
  await go(`payments/${id}`)
  await user.click(await screen.findByRole("button", { name: "Reverse…" }))
  let dialog = await screen.findByRole("alertdialog", { name: "Reverse the refund first" })
  expect(within(dialog).queryByRole("button", { name: "Reverse payment" })).toBeNull()
  await user.click(within(dialog).getByRole("button", { name: "Close" }))

  await go(`payments/${refund}`)
  await user.click(await screen.findByRole("button", { name: "Reverse…" }))
  dialog = await screen.findByRole("alertdialog", { name: "Reverse this refund?" })
  await user.click(within(dialog).getByRole("button", { name: "Reverse refund" }))
  await waitFor(async () =>
    expect((await store.write((db) => getPayment(db, refund)))!.reversed).toBe(true),
  )

  await go(`payments/${id}`)
  await user.click(await screen.findByRole("button", { name: "Reverse…" }))
  dialog = await screen.findByRole("alertdialog", { name: "Reverse this payment?" })
  expect(within(dialog).getByText(/It covers 2 invoices/)).toBeTruthy()
  await user.click(within(dialog).getByRole("button", { name: "Reverse payment" }))
  await waitFor(async () => expect(await balance("one")).toBe(24000))
  expect(await balance("two")).toBe(24000)
  // Its button is gone, so the page's heading takes the focus.
  const title = screen.getByRole("heading", { level: 1 })
  await waitFor(() => expect(document.activeElement).toBe(title))
})

test("an issued credit note blocks voiding its invoice", async () => {
  const { user, go, store } = await seeded()
  await act(() =>
    store.write((db) => {
      const draft = newCreditNote(db, { document_id: "one", today: "2026-01-10" })
      issueDocument(db, saveDraft(db, { ...draft, id: "note" }))
    }),
  )
  await go("invoices/one")
  // All of it is credited, so there is nothing left for another note.
  await screen.findByRole("heading", { name: "Credit notes" })
  expect(screen.queryByRole("link", { name: "Credit note" })).toBeNull()
  await user.click(press("Void…"))
  const dialog = await screen.findByRole("alertdialog", { name: "INV-0001 can't be voided yet" })
  expect(within(dialog).getByRole("link", { name: /^Credit note / })).toBeTruthy()
  expect(within(dialog).queryByRole("button", { name: "Void invoice" })).toBeNull()
})

test("the list filters payments, refunds and those with credit", async () => {
  const { user, go, receive, store } = await seeded()
  await go("payments")
  await screen.findByRole("heading", { name: "No payments yet" })
  await receive(24000, [["one", 24000]])
  const id = await receive(5000, [])
  await act(() =>
    store.write((db) =>
      recordRefund(db, {
        source: { kind: "payment", id },
        amount: 1000,
        paid_on: "2026-01-06",
        method: null,
      }),
    ),
  )
  const rows = () => screen.getAllByRole("row").length - 1
  await waitFor(() => expect(rows()).toBe(3))
  for (const [filter, count] of [
    ["Received", 2],
    ["Refunds", 1],
    ["With credit", 1],
  ] as const) {
    await user.click(screen.getByRole("radio", { name: filter }))
    expect(rows()).toBe(count)
  }
})
