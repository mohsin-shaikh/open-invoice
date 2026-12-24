import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import {
  getDocument,
  issueDocument,
  listDocuments,
  saveDraft,
} from "../../db/repos/documents"
import { recordPayment } from "../../db/repos/payments"
import { routes as invoiceRoutes } from "../invoices"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const text = (name: string | RegExp, inside: HTMLElement = document.body) =>
  within(inside).getByRole<HTMLInputElement>("textbox", { name })
const heading = (name: string) => screen.findByRole("heading", { level: 1, name })

/** An issued invoice for two hours at 120.00, INV-0001. */
async function open(path = "credit-notes/new?invoice=one", { paid = 0, issued = true } = {}) {
  const view = await renderRoutes([...routes, ...invoiceRoutes], "invoices")
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, {
        id: "one",
        type: "invoice",
        party_id: view.client,
        issue_date: "2026-01-01",
        due_date: "2026-02-01",
        po_number: "PO-7",
        lines: [
          { id: "one-1", name: "Design", quantity: "2", unit_price: "120" },
          { id: "one-2", name: "Hosting", quantity: "1", unit_price: "10" },
        ],
      })
      if (issued) issueDocument(db, "one")
      if (paid) {
        const payment = { document_id: "one", amount: paid, paid_on: "2026-01-05" }
        recordPayment(db, { ...payment, method: "Check" })
      }
    }),
  )
  await act(() => view.router.navigate(`/next/${path}`))
  const read = (id: string) => view.store.write((db) => getDocument(db, id)!)
  const notes = () => view.store.write((db) => listDocuments(db, { type: "credit_note" }))
  return { ...view, read, notes }
}

type View = Awaited<ReturnType<typeof open>>

async function issue(view: View, { apply = true } = {}) {
  await view.user.click(await screen.findByRole("button", { name: "Issue…" }))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue CN-0001?" })
  if (!apply) await view.user.click(within(dialog).getByRole("checkbox", { name: /^Apply to/ }))
  await view.user.click(within(dialog).getByRole("button", { name: "Issue credit note" }))
  await heading("Credit note CN-0001")
}

test("a credit note starts from its invoice, is trimmed, and is applied as it's issued", async () => {
  const view = await open()
  const { user } = view
  await screen.findByRole("form", { name: "Credit note" })
  await heading("New credit note")
  expect(screen.queryByRole("combobox", { name: "Client" })).toBeNull()
  expect(screen.queryByRole("textbox", { name: "PO number" })).toBeNull()
  expect(screen.queryByText("Due date")).toBeNull()
  expect(screen.getAllByRole("link", { name: "INV-0001" })[0].getAttribute("href")).toBe(
    "/next/invoices/one",
  )
  expect(await screen.findByText("Left to credit")).toBeTruthy()
  // Nothing is saved until something changes.
  expect(await view.notes()).toHaveLength(0)

  await user.click(button("Remove line 2"))
  await waitFor(async () => expect((await view.notes())[0]?.total).toBe(24000), { timeout: 3000 })
  const [{ id }] = await view.notes()
  expect(view.router.state.location.search).toBe(`?draft=${id}`)

  await user.click(button("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue CN-0001?" })
  const apply = within(dialog).getByRole("checkbox", { name: "Apply to INV-0001" })
  expect(apply.getAttribute("aria-checked")).toBe("true")
  expect(within(dialog).getByText(/will be left/).textContent).toContain("$0.00")
  const confirm = within(dialog).getByRole("button", { name: "Issue credit note" })
  expect(confirm.getAttribute("data-agent-confirm")).toContain("applies it to INV-0001")
  await user.click(confirm)

  await heading("Credit note CN-0001")
  expect(view.router.state.location.pathname).toBe(`/next/credit-notes/${id}`)
  expect((await view.read("one")).balance).toBe(1000)
  expect((await view.read(id)).balance).toBe(0)
  const paper = screen.getByRole("article", { name: "Credit note CN-0001" })
  expect(within(paper).getByText("Credit for")).toBeTruthy()
  expect(within(paper).queryByText("Due")).toBeNull()
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull()

  // Void is blocked while it's applied.
  await user.click(button("Void…"))
  let asked = await screen.findByRole("alertdialog", { name: "CN-0001 has been used" })
  expect(within(asked).queryByRole("button", { name: "Void credit note" })).toBeNull()
  await user.click(within(asked).getByRole("button", { name: "Close" }))

  await user.click(button("Take off INV-0001"))
  asked = await screen.findByRole("alertdialog", { name: /off INV-0001/ })
  await user.click(within(asked).getByRole("button", { name: "Take off" }))
  await waitFor(async () => expect((await view.read("one")).balance).toBe(25000))
  await user.click(await screen.findByRole("button", { name: "Void…" }))
  asked = await screen.findByRole("alertdialog", { name: "Void CN-0001?" })
  await user.click(within(asked).getByRole("button", { name: "Void credit note" }))
  await waitFor(async () => expect((await view.read(id)).status).toBe("void"))
})

test("issued without applying it stays as credit, and is locked", async () => {
  const view = await open()
  await screen.findByRole("form", { name: "Credit note" })
  await issue(view, { apply: false })
  const [{ id }] = await view.notes()
  expect((await view.read("one")).balance).toBe(25000)
  expect((await view.read(id)).balance).toBe(25000)
  expect(button("Apply")).toBeTruthy()
  expect(button("Refund")).toBeTruthy()
  await act(() => view.router.navigate(`/next/credit-notes/${id}/edit`))
  expect(await screen.findByText("Only drafts can be edited.")).toBeTruthy()
  expect(view.router.state.location.pathname).toBe(`/next/credit-notes/${id}`)
})

test("nothing is offered to apply on a paid invoice, and a refund shows where it went", async () => {
  const view = await open(undefined, { paid: 25000 })
  const { user } = view
  await screen.findByRole("form", { name: "Credit note" })
  await user.click(button("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue CN-0001?" })
  expect(within(dialog).queryByRole("checkbox")).toBeNull()
  await user.click(within(dialog).getByRole("button", { name: "Issue credit note" }))
  await heading("Credit note CN-0001")
  const [{ id }] = await view.notes()

  await user.click(button("Refund"))
  const refund = await screen.findByRole("dialog", { name: "Record a refund" })
  await user.click(within(refund).getByRole("button", { name: "Record refund" }))
  await waitFor(async () => expect((await view.read(id)).balance).toBe(0))
  const link = await screen.findByRole("link", { name: "Refund" })
  expect(link.getAttribute("href")).toMatch(/^\/next\/payments\//)

  await user.click(button(/^Reverse refund/))
  const asked = await screen.findByRole("alertdialog", { name: "Reverse this refund?" })
  await user.click(within(asked).getByRole("button", { name: "Reverse refund" }))
  await waitFor(async () => expect((await view.read(id)).balance).toBe(25000))
})

test("more than the invoice has left is refused in words", async () => {
  const view = await open()
  const { user } = view
  const line = await screen.findByRole("group", { name: "Line 1" })
  await user.clear(text("Quantity", line))
  await user.type(text("Quantity", line), "3")
  await user.click(button("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Not ready to issue" })
  expect(
    within(dialog).getByText("Lines come to more than is left to credit on INV-0001"),
  ).toBeTruthy()
  expect(within(dialog).queryByRole("button", { name: "Issue credit note" })).toBeNull()
})

test.each([
  ["", "Choose an invoice first"],
  ["?invoice=nothing", "Invoice not found"],
  ["?invoice=one", "Issue the invoice first"],
])("a new credit note%s says what to do", async (query, title) => {
  const view = await open(`credit-notes/new${query}`, { issued: false })
  expect(await heading(title)).toBeTruthy()
  expect(await view.notes()).toHaveLength(0)
})

test("the list filters, shows what's left, and explains itself when empty", async () => {
  const view = await open("credit-notes")
  expect(await screen.findByRole("heading", { name: "No credit notes yet" })).toBeTruthy()
  expect(screen.getByText(/made from an invoice/)).toBeTruthy()

  await act(() => view.router.navigate("/next/credit-notes/new?invoice=one"))
  await screen.findByRole("form", { name: "Credit note" })
  await issue(view, { apply: false })
  await act(() => view.router.navigate("/next/credit-notes"))
  const table = await screen.findByRole("table", { name: "Credit notes" })
  expect(within(table).getByRole("link", { name: "CN-0001" })).toBeTruthy()
  expect(within(table).getByRole("columnheader", { name: "Remaining" })).toBeTruthy()
  expect(within(table).getByText("Open")).toBeTruthy()
  await view.user.click(screen.getByRole("radio", { name: "Applied" }))
  expect(screen.queryByRole("table")).toBeNull()
})
