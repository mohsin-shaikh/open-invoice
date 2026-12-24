import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import {
  getDocument,
  issueDocument,
  listDocuments,
  saveDraft,
} from "../../db/repos/documents"
import { listDocumentPayments, recordPayment } from "../../db/repos/payments"
import { saveLogo } from "../../db/repos/settings"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="

const button = (name: string | RegExp) => screen.getByRole("button", { name })

async function open(path: string, { issued = true, paid = 0 } = {}) {
  const view = await renderRoutes(routes, "invoices")
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, {
        id: "one",
        type: "invoice",
        party_id: view.client,
        issue_date: "2026-01-01",
        due_date: "2026-02-01",
        lines: [{ id: "one-1", item_id: view.item, quantity: "2", unit_price: "120" }],
      })
      if (issued) issueDocument(db, "one")
      if (paid) {
        const payment = { document_id: "one", amount: paid, paid_on: "2026-01-05" }
        recordPayment(db, { ...payment, method: "Check" })
      }
    }),
  )
  await act(() => view.router.navigate(`/next/${path}`))
  const read = () => view.store.write((db) => getDocument(db, "one"))
  const payments = () => view.store.write((db) => listDocumentPayments(db, "one"))
  return { ...view, read, payments }
}

test("payments are recorded in exact amounts and reversed after asking", async () => {
  const { user, read, payments } = await open("invoices/one")
  const form = await screen.findByRole("form", { name: "Record a payment" })
  const amount = within(form).getByRole<HTMLInputElement>("textbox", { name: "Amount" })
  expect(amount.value).toBe("240.00")

  await user.clear(amount)
  await user.type(amount, "500")
  await user.click(within(form).getByRole("button", { name: "Record payment" }))
  const keep = within(form).getByRole("checkbox", { name: "Keep the extra as credit" })
  expect(screen.getByText("Tick this to keep the extra as credit.")).toBeTruthy()
  expect(screen.getByText(/\$260\.00 will be kept/)).toBeTruthy()
  expect(document.activeElement).toBe(keep)
  expect(await payments()).toHaveLength(0)
  await user.clear(amount)
  await user.type(amount, "0.005")
  await user.click(within(form).getByRole("button", { name: "Record payment" }))
  expect(screen.getByText("Use at most 2 decimals.")).toBeTruthy()
  expect(document.activeElement).toBe(amount)

  await user.clear(amount)
  await user.type(amount, "100.10")
  await user.type(within(form).getByRole("textbox", { name: "Reference" }), "1042")
  await user.click(within(form).getByRole("button", { name: "Record payment" }))
  await waitFor(async () => expect(await payments()).toHaveLength(1))
  expect(await payments()).toMatchObject([{ amount: 10010, method: "Check", reference: "1042" }])
  await waitFor(() => expect(amount.value).toBe("139.90"))
  expect(await screen.findByText("Payment of $100.10 recorded")).toBeTruthy()

  await user.click(button(/^Reverse payment of 100.10/))
  const dialog = await screen.findByRole("alertdialog", { name: "Reverse this payment?" })
  const confirm = within(dialog).getByRole("button", { name: "Reverse payment" })
  expect(confirm.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(confirm)
  await waitFor(async () => expect((await read())!.balance).toBe(24000))
  expect(await screen.findByText("Reversal")).toBeTruthy()
  expect(screen.queryByRole("button", { name: /^Reverse payment of/ })).toBeNull()
  expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Payments" }))
})

test("mark paid records the balance", async () => {
  const { user, payments } = await open("invoices/one", { paid: 4000 })
  await user.click(await screen.findByRole("button", { name: "Mark paid" }))
  await waitFor(async () => expect((await payments()).map((p) => p.amount)).toEqual([4000, 20000]))
  await waitFor(() => expect(screen.queryByRole("button", { name: "Mark paid" })).toBeNull())
})

test("an invoice with payments can't be voided until they're reversed", async () => {
  const { user, read } = await open("invoices/one", { paid: 4000 })
  await user.click(await screen.findByRole("button", { name: "Void…" }))
  let dialog = await screen.findByRole("alertdialog", { name: "INV-0001 can't be voided yet" })
  expect(within(dialog).getByText(/Take a payment off to keep it/)).toBeTruthy()
  expect(within(dialog).getByRole("link", { name: /^payment of/ })).toBeTruthy()
  expect(within(dialog).queryByRole("button", { name: "Void invoice" })).toBeNull()
  await user.click(within(dialog).getByRole("button", { name: "Close" }))

  await user.click(button(/^Reverse payment of/))
  await user.click(await screen.findByRole("button", { name: "Reverse payment" }))
  await waitFor(async () => expect((await read())!.paid).toBe(0))
  await user.click(button("Void…"))
  dialog = await screen.findByRole("alertdialog", { name: "Void INV-0001?" })
  const confirm = within(dialog).getByRole("button", { name: "Void invoice" })
  expect(confirm.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(confirm)
  await waitFor(async () => expect((await read())!.status).toBe("void"))
  expect(await screen.findByText("Voided")).toBeTruthy()
})

test("copy makes a new draft with today's dates and opens it", async () => {
  const { user, router, store } = await open("invoices/one")
  await user.click(await screen.findByRole("button", { name: "Copy" }))
  await screen.findByRole("heading", { level: 1, name: "Edit draft" })
  const all = await store.write((db) => listDocuments(db))
  const copy = all.find((row) => row.id !== "one")!
  expect(router.state.location.pathname).toBe(`/next/invoices/${copy.id}/edit`)
  expect(copy).toMatchObject({ status: "draft", total: 24000 })
  expect(copy.issue_date).not.toBe("2026-01-01")
})

test("a draft is deleted at once and can be brought back", async () => {
  const { user, router, store } = await open("invoices/one", { issued: false })
  const remove = await screen.findByRole("button", { name: "Delete" })
  expect(remove.getAttribute("data-agent-confirm")).toBeTruthy()
  await user.click(remove)
  await screen.findByRole("heading", { level: 1, name: "Invoices" })
  expect(router.state.location.pathname).toBe("/next/invoices")
  expect(await store.write((db) => listDocuments(db))).toHaveLength(0)
  await user.click(await screen.findByRole("button", { name: "Undo" }))
  await waitFor(async () =>
    expect(await store.write((db) => listDocuments(db))).toMatchObject([
      { status: "draft", total: 24000 },
    ]),
  )
})

test("issue from a draft's page opens the editor's dialog", async () => {
  const { user, router } = await open("invoices/one", { issued: false })
  await user.click(await screen.findByRole("link", { name: "Issue…" }))
  expect(await screen.findByRole("alertdialog", { name: "Issue INV-0001?" })).toBeTruthy()
  expect(router.state.location.search).toBe("")
})

test("an issued invoice keeps the logo it was issued with", async () => {
  const view = await renderRoutes(routes, "invoices")
  await act(() =>
    view.store.write((db) => {
      saveLogo(db, PIXEL)
      saveDraft(db, {
        id: "logo",
        type: "invoice",
        party_id: view.client,
        issue_date: "2026-01-01",
        lines: [{ id: "logo-1", name: "Work", quantity: "1", unit_price: "1" }],
      })
      issueDocument(db, "logo")
      saveLogo(db, null)
    }),
  )
  await act(() => view.router.navigate("/next/invoices/logo"))
  const paper = await screen.findByRole("article", { name: "Invoice INV-0001" })
  await waitFor(() => expect(paper.querySelector("img")?.getAttribute("src")).toBe(PIXEL))
})

test("the print page holds one paper, prints once and names the file", async () => {
  const titles: string[] = []
  const print = vi.fn(() => void titles.push(document.title))
  window.print = print
  document.title = "Open Invoice"
  const { router, store } = await open("invoices/one/print")
  await waitFor(() => expect(print).toHaveBeenCalledTimes(1))
  expect(titles).toEqual(["Invoice INV-0001"])
  expect(document.querySelectorAll(".nx-paper")).toHaveLength(1)
  await act(() =>
    store.write((db) =>
      recordPayment(db, {
        document_id: "one",
        amount: 100,
        paid_on: "2026-01-05",
        method: null,
      }),
    ),
  )
  await screen.findByText("Amount paid")
  expect(print).toHaveBeenCalledTimes(1)
  await act(() => router.navigate("/next/invoices"))
  expect(document.title).toBe("Open Invoice")
})
