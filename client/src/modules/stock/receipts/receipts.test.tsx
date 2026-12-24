import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import {
  getDocument,
  issueDocument,
  listDocuments,
  newCreditNote,
  saveDraft,
} from "../../../db/repos/documents"
import { saveItem } from "../../../db/repos/items"
import { listPayments, reversePayment } from "../../../db/repos/payments"
import { invoiceQuote } from "../../../db/repos/quotes"
import { issueReceipt, issueReturn } from "../../../db/repos/sales"
import { setModule } from "../../../db/repos/settings"
import { adjustStock, stockQuery } from "../../../db/repos/stock"
import { routes as creditRoutes } from "../../../core/credits"
import { routes as invoiceRoutes } from "../../../core/invoices"
import { routes as paymentRoutes } from "../../../core/payments"
import { today } from "../../../core/read"
import { renderRoutes } from "../../../core/test-utils"
import { quotes } from "../../quotes"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const all = [...routes, ...invoiceRoutes, ...creditRoutes, ...paymentRoutes, ...quotes.routes]
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const heading = (name: string) => screen.findByRole("heading", { level: 1, name })

/** SR-0001: two mugs at 10.00, no customer, paid by check. A draft receipt beside it. */
async function open() {
  const view = await renderRoutes(all, "invoices")
  const mug = await act(() =>
    view.store.write((db) => {
      setModule(db, "stock", true)
      setModule(db, "quotes", true)
      const mug = saveItem(db, {
        type: "product",
        name: "Mug",
        tracks_stock: true,
        prices: [{ currency: "USD", unit_price: "10" }],
      })
      adjustStock(db, { item_id: mug, quantity: "9", note: "Opening" })
      for (const id of ["sr", "draft"]) {
        saveDraft(db, {
          id,
          type: "sales_receipt",
          issue_date: today(),
          lines: [{ id: `${id}-1`, item_id: mug, name: "Mug", quantity: "2", unit_price: "10" }],
        })
      }
      issueReceipt(db, "sr", { method: "Check" })
      return mug
    }),
  )
  const go = (path: string) => act(() => view.router.navigate(`/next/${path}`))
  const read = (id: string) => view.store.write((db) => getDocument(db, id)!)
  const onHand = async () => (await view.store.query(stockQuery()))[0].on_hand
  return { ...view, mug, go, read, onHand }
}

type View = Awaited<ReturnType<typeof open>>

/** CN-0001, one mug back, put in stock and refunded in cash. */
const giveBack = (view: View) =>
  act(() =>
    view.store.write((db) => {
      const note = newCreditNote(db, { document_id: "sr", today: today() })
      saveDraft(db, { ...note, id: "cn", lines: [{ ...note.lines[0], quantity: "1" }] })
      issueReturn(db, "cn", { restock: true, refund: { method: "Cash", paid_on: today() } })
    }),
  )

test("the list shows who paid and how, and filters by state", async () => {
  const view = await open()
  await view.go("sales-receipts")
  const table = await screen.findByRole("table", { name: "Sales receipts" })
  const paid = within(table).getByRole("link", { name: "SR-0001" }).closest("tr")!
  expect(paid.textContent).toContain("No customer")
  expect(paid.textContent).toContain("Check")
  expect(paid.textContent).toContain("Paid")
  expect(table.textContent).not.toMatch(/balance|due/i)

  await view.user.click(within(paid).getByRole("button", { name: "Actions for SR-0001" }))
  const items = screen.getAllByRole("menuitem").map((item) => item.textContent)
  expect(items).toEqual(["Open", "Return…", "Print / Save PDF", "Copy", "Void…"])
  await view.user.keyboard("{Escape}")

  await view.user.click(screen.getByRole("radio", { name: "Draft" }))
  expect(screen.queryByRole("link", { name: "SR-0001" })).toBeNull()
  await view.user.click(
    screen.getByRole("button", { name: "Actions for draft for no customer" }),
  )
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Open",
    "Edit",
    "Take payment…",
    "Print / Save PDF",
    "Copy",
    "Delete",
  ])
})

test("a receipt's page says how it was paid and what moved, with nothing owed", async () => {
  const view = await open()
  await view.go("sales-receipts/sr")
  await heading("Sales receipt SR-0001")
  const paper = await screen.findByRole("article", { name: "Sales receipt SR-0001" })
  expect(paper.textContent).toContain("Paid with Check")
  const moved = screen.getByRole("region", { name: "Stock moved" })
  expect(within(moved).getByRole("link", { name: "Mug" }).getAttribute("href")).toBe(
    `/next/stock/${view.mug}`,
  )
  expect(moved.textContent).toContain("-2 Sold")
  expect(screen.getByRole("link", { name: "Return…" }).getAttribute("href")).toBe(
    "/next/credit-notes/new?receipt=sr",
  )
  expect(screen.queryByText(/balance|remind|due/i)).toBeNull()
})

test("voiding says the payment is reversed and the goods go back", async () => {
  const view = await open()
  await view.go("sales-receipts/sr")
  await view.user.click(await screen.findByRole("button", { name: "Void…" }))
  const dialog = await screen.findByRole("alertdialog", { name: "Void SR-0001?" })
  expect(dialog.textContent).toContain("Its payment is reversed. Its goods go back into stock.")
  await view.user.click(within(dialog).getByRole("button", { name: "Void receipt" }))
  await waitFor(async () => expect((await view.read("sr")).status).toBe("void"))
  expect(await view.onHand()).toBe("9")
})

test("a receipt with a credit note can't be voided, and says why", async () => {
  const view = await open()
  await giveBack(view)
  await view.go("sales-receipts/sr")
  await heading("Sales receipt SR-0001")
  const returns = screen.getByRole("region", { name: "Returns" })
  expect(within(returns).getByRole("link", { name: "CN-0001" })).toBeTruthy()
  expect(within(returns).getByText("Refunded")).toBeTruthy()
  await view.user.click(button("Void…"))
  const dialog = await screen.findByRole("alertdialog", { name: "SR-0001 can't be voided yet" })
  expect(within(dialog).getByRole("link", { name: "Credit note CN-0001" })).toBeTruthy()
  expect(within(dialog).queryByRole("button", { name: "Void receipt" })).toBeNull()
})

test("a return is refunded as it's issued, with nothing to apply", async () => {
  const view = await open()
  await view.go("credit-notes/new?receipt=sr")
  await screen.findByRole("form", { name: "Credit note" })
  expect(await screen.findByText("Left to credit")).toBeTruthy()
  expect(screen.getByRole("link", { name: "SR-0001" }).getAttribute("href")).toBe(
    "/next/sales-receipts/sr",
  )
  expect(screen.queryByRole("textbox", { name: "Scan or add" })).toBeNull()

  await view.user.click(button("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue CN-0001?" })
  expect(within(dialog).queryByRole("checkbox", { name: /^Apply/ })).toBeNull()
  expect(within(dialog).getByRole("combobox", { name: "Refund method" })).toBeTruthy()
  await view.user.type(within(dialog).getByRole("textbox", { name: "Reference" }), "R1")
  await view.user.click(within(dialog).getByRole("button", { name: "Issue and refund" }))
  await heading("Credit note CN-0001")
  const refund = (await view.store.write((db) => listPayments(db))).find((p) => p.kind === "refund")
  expect(refund).toMatchObject({ amount: 2000, method: "Check", reference: "R1", paid_on: today() })
  expect(await view.onHand()).toBe("9")
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Refund" })).toBeNull()
})

test("a reversed return refund can be given again, and leaves the goods in stock", async () => {
  const view = await open()
  await giveBack(view)
  await view.go("credit-notes/cn")
  await view.user.click(await screen.findByRole("button", { name: /^Reverse refund/ }))
  const dialog = await screen.findByRole("alertdialog", { name: "Reverse this refund?" })
  expect(dialog.textContent).toContain("This doesn't move stock")
  await view.user.click(within(dialog).getByRole("button", { name: "Reverse refund" }))
  expect(await screen.findByRole("button", { name: "Refund" })).toBeTruthy()
  expect(screen.queryByRole("button", { name: "Apply" })).toBeNull()
  expect(await view.onHand()).toBe("8")
})

test("a receipt's payment is taken back only through the receipt", async () => {
  const view = await open()
  await view.go("payments")
  const table = await screen.findByRole("table", { name: "Payments" })
  expect(table.textContent).toContain("No customer")
  const [payment] = await view.store.write((db) => listPayments(db))
  await view.go(`payments/${payment.id}`)
  await heading("Payment of $20.00")
  expect(screen.getByRole("link", { name: "Sales receipt SR-0001" }).getAttribute("href")).toBe(
    "/next/sales-receipts/sr",
  )
  expect(screen.getByText(/void the receipt/)).toBeTruthy()
  for (const name of [/Reverse/, /Refund/, /Apply/, /^Take/]) {
    expect(screen.queryByRole("button", { name })).toBeNull()
  }
  await expect(view.store.write((db) => reversePayment(db, payment.id))).rejects.toThrow()
})

test("a part of a quote says it takes nothing out of stock", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, {
        id: "q",
        type: "quote",
        party_id: view.client,
        issue_date: today(),
        lines: [{ id: "q-1", item_id: view.mug, name: "Mug", quantity: "4", unit_price: "10" }],
      })
    }),
  )
  await act(() => view.store.write((db) => issueDocument(db, "q")))
  await view.go("quotes/q")
  await view.user.click(await screen.findByRole("button", { name: "Create invoice…" }))
  const dialog = await screen.findByRole("dialog", { name: "Create invoice" })
  const note = () => within(dialog).queryByText(/doesn't take products out of stock/)
  expect(note()).toBeNull()
  await view.user.click(within(dialog).getByRole("radio", { name: "A percentage" }))
  expect(note()).toBeTruthy()
  // With something already invoiced, what's left is a part too.
  await act(() =>
    view.store.write((db) => invoiceQuote(db, "q", { type: "percent", value: "50" }, today())),
  )
  expect(await view.store.write((db) => listDocuments(db, { type: "invoice" }))).toHaveLength(1)
})

test("voiding an invoice says its goods go back", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, {
        id: "inv",
        type: "invoice",
        party_id: view.client,
        issue_date: today(),
        due_date: today(),
        lines: [{ id: "inv-1", item_id: view.mug, name: "Mug", quantity: "1", unit_price: "10" }],
      })
      issueDocument(db, "inv")
    }),
  )
  await view.go("invoices/inv")
  expect((await screen.findByRole("region", { name: "Stock moved" })).textContent).toContain("-1")
  await view.user.click(button("Void…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Void INV-0001?" })
  expect(dialog.textContent).toContain("Its goods go back into stock.")
})
