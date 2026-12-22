import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import {
  getDocument,
  issueDocument,
  listDocuments,
  saveDraft,
  type DocumentDraft,
} from "../../db/repos/documents"
import { saveItem } from "../../db/repos/items"
import { saveParty } from "../../db/repos/parties"
import { listPayments } from "../../db/repos/payments"
import { setModule } from "../../db/repos/settings"
import { adjustStock, stockQuery } from "../../db/repos/stock"
import { routes as creditRoutes } from "../credits"
import { today } from "../read"
import { renderRoutes } from "../test-utils"
import {
  EditPurchaseOrderPage,
  EditSalesReceiptPage,
  NewPurchaseOrderPage,
  NewSalesReceiptPage,
} from "./EditorPage"
import { routes as invoiceRoutes } from "."

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const routes = [
  ...invoiceRoutes,
  ...creditRoutes,
  { path: "sales-receipts/new", element: <NewSalesReceiptPage /> },
  { path: "sales-receipts/:id/edit", element: <EditSalesReceiptPage /> },
  { path: "sales-receipts/:id", element: <h1>Receipt page</h1> },
  { path: "purchase-orders/new", element: <NewPurchaseOrderPage /> },
  { path: "purchase-orders/:id/edit", element: <EditPurchaseOrderPage /> },
  { path: "purchase-orders/:id", element: <h1>Order page</h1> },
]

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const line = (n: number) => screen.getByRole("group", { name: `Line ${n}` })
const field = (name: string | RegExp, inside: HTMLElement = document.body) =>
  within(inside).getByRole<HTMLInputElement>("textbox", { name })
const scanner = () => screen.findByRole<HTMLInputElement>("textbox", { name: "Scan or add" })

async function open({ stock = true } = {}) {
  const view = await renderRoutes(routes, "invoices")
  const made = await act(() =>
    view.store.write((db) => {
      setModule(db, "stock", stock)
      const mug = saveItem(db, {
        type: "product",
        name: "Mug",
        sku: "MUG-1",
        barcode: "4006381333931",
        cost: "4",
        tracks_stock: true,
        prices: [
          { currency: "USD", unit_price: "10" },
          { currency: "EUR", unit_price: "9" },
        ],
      })
      adjustStock(db, { item_id: mug, quantity: "3", note: "Opening" })
      const supplier = saveParty(db, { name: "Initech", is_supplier: true })
      return { mug, supplier }
    }),
  )
  const go = (path: string) => act(() => view.router.navigate(`/next/${path}`))
  const documents = () =>
    view.store.write((db) => listDocuments(db).map(({ id }) => getDocument(db, id)!))
  const onHand = async () => (await view.store.query(stockQuery()))[0].on_hand
  const payments = () => view.store.write((db) => listPayments(db))
  return { ...view, ...made, go, documents, onHand, payments }
}

type View = Awaited<ReturnType<typeof open>>

const receipt = (view: View, values: Partial<DocumentDraft> = {}): DocumentDraft => ({
  id: "sr",
  type: "sales_receipt",
  issue_date: today(),
  lines: [{ id: "sr-1", item_id: view.mug, name: "Mug", quantity: "2", unit_price: "10" }],
  ...values,
})

test("two fast scans both count, on the line the first one made", async () => {
  const view = await open()
  await view.go("invoices/new")
  const input = await scanner()
  await view.user.click(input)
  await view.user.keyboard("4006381333931{Enter}mug-1{Enter}")
  await waitFor(() => expect(field("Quantity", line(1)).value).toBe("2"))
  // The empty line was used, not left above.
  expect(screen.queryByRole("group", { name: "Line 2" })).toBeNull()
  expect(field("Name", line(1)).value).toBe("Mug")
  expect(field("Unit price", line(1)).value).toBe("10")
  expect(screen.getByText("Mug, 2")).toBeTruthy()
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe("")
})

test("a scan adds exactly one to what's there, without floats", async () => {
  const view = await open()
  await view.go("invoices/new")
  await view.user.type(await screen.findByDisplayValue("1"), "{Backspace}0.2")
  await view.user.type(field("Name", line(1)), "Something else")
  await view.user.type(await scanner(), "MUG-1{Enter}")
  await waitFor(() => expect(field("Name", line(2)).value).toBe("Mug"))
  const quantity = field("Quantity", line(2))
  await view.user.clear(quantity)
  await view.user.type(quantity, "1.1")
  await view.user.type(await scanner(), "MUG-1{Enter}")
  await waitFor(() => expect(quantity.value).toBe("2.1"))
  expect(field("Quantity", line(1)).value).toBe("0.2")
})

test("an unknown code says so and stays selected, without submitting the form", async () => {
  const view = await open()
  await view.go("invoices/new")
  const input = await scanner()
  await view.user.type(input, "nope{Enter}")
  expect(await screen.findByText("No item has the code nope.")).toBeTruthy()
  expect(input.value).toBe("nope")
  expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4])
  expect(document.activeElement).toBe(input)
  expect(await view.documents()).toHaveLength(0)
  await view.user.keyboard("MUG-1{Enter}")
  expect(await screen.findByText("Mug, 1")).toBeTruthy()
})

test("there's nothing to scan into while Stock is off", async () => {
  const view = await open({ stock: false })
  await view.go("invoices/new")
  await screen.findByRole("form", { name: "Invoice" })
  expect(screen.queryByRole("textbox", { name: "Scan or add" })).toBeNull()
})

test("a purchase order pays the cost, only in the business's currency, and is ordered", async () => {
  const view = await open()
  await view.go(`purchase-orders/new?supplier=${view.supplier}&items=${view.mug}`)
  await screen.findByRole("form", { name: "Purchase order" })
  expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Supplier" }).value).toBe("Initech")
  expect(field("Unit price", line(1)).value).toBe("4")
  expect(field("Quantity", line(1)).value).toBe("")
  expect(screen.getByText("Deliver by")).toBeTruthy()
  expect(screen.queryByText("Due date")).toBeNull()
  expect(screen.queryByRole("checkbox", { name: "Tax exempt" })).toBeNull()

  await view.user.type(await scanner(), "MUG-1{Enter}")
  await waitFor(() => expect(field("Quantity", line(1)).value).toBe("1"))

  const currency = () => screen.getByRole("combobox", { name: "Currency" })
  const choose = async (code: string) => {
    await view.user.click(currency())
    await view.user.click(await screen.findByRole("option", { name: new RegExp(code) }))
  }
  await choose("EUR")
  // Never the selling price.
  await waitFor(() => expect(field("Unit price", line(1)).value).toBe(""))
  await choose("USD")
  await waitFor(() => expect(field("Unit price", line(1)).value).toBe("4"))

  await view.user.click(button("Order…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Order PO-0001?" })
  expect(within(dialog).getByText("Supplier")).toBeTruthy()
  expect(within(dialog).getByText("Deliver by")).toBeTruthy()
  await view.user.click(within(dialog).getByRole("button", { name: "Order" }))
  await screen.findByRole("heading", { name: "Order page" })
  expect((await view.documents())[0]).toMatchObject({ status: "issued", total: 400 })
  expect(await view.onHand()).toBe("3")
})

test("a receipt is paid as it's issued, once, after its stock warning", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) =>
      saveDraft(db, receipt(view, { lines: [{ ...receipt(view).lines[0], quantity: "5" }] })),
    ),
  )
  await view.go("sales-receipts/sr/edit")
  await screen.findByRole("form", { name: "Sales receipt" })
  expect(screen.getByRole("combobox", { name: "Customer" })).toBeTruthy()
  expect(screen.queryByRole("textbox", { name: "PO number" })).toBeNull()
  expect(screen.queryByText("Due date")).toBeNull()

  await view.user.click(button("Take payment…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Take payment for SR-0001?" })
  expect(within(dialog).getByText("No customer")).toBeTruthy()
  const warning = within(dialog).getByRole("link", {
    name: "Line 1 quantity is more than the 3 of Mug on hand",
  })
  expect(warning.getAttribute("href")).toBe("#f-line-sr-1-quantity")
  await view.user.type(field("Reference", dialog), "4242")
  await view.user.dblClick(within(dialog).getByRole("button", { name: "Take payment" }))
  await screen.findByRole("heading", { name: "Receipt page" })
  const paid = await view.payments()
  expect(paid).toHaveLength(1)
  expect(paid[0]).toMatchObject({ method: "Check", reference: "4242", amount: 5000 })
  expect(await view.onHand()).toBe("-2")
})

test("a receipt for nothing takes no payment and says so", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) =>
      saveDraft(db, receipt(view, { lines: [{ ...receipt(view).lines[0], unit_price: "0" }] })),
    ),
  )
  await view.go("sales-receipts/sr/edit?issue")
  const dialog = await screen.findByRole("alertdialog", { name: "Issue SR-0001?" })
  expect(within(dialog).getByText(/no payment is recorded/)).toBeTruthy()
  expect(within(dialog).queryByRole("textbox", { name: "Reference" })).toBeNull()
  await view.user.click(within(dialog).getByRole("button", { name: "Issue receipt" }))
  await screen.findByRole("heading", { name: "Receipt page" })
  expect(await view.payments()).toHaveLength(0)
})

test("a receipt's tax is the shop's, whoever the customer is, unless they're exempt", async () => {
  const view = await open()
  await view.go("sales-receipts/new")
  await screen.findByRole("form", { name: "Sales receipt" })
  const tax = () => within(line(1)).getByRole("combobox", { name: "Tax" }).textContent
  // The only tax there is.
  expect(tax()).toContain("Austin")
  const customer = () => screen.getByRole<HTMLInputElement>("combobox", { name: "Customer" })
  const choose = async (name: string) => {
    await view.user.click(customer())
    await view.user.click(await screen.findByRole("option", { name: new RegExp(name) }))
  }
  // Globex is exempt in Texas.
  await choose("Globex")
  await waitFor(() => expect(tax()).toContain("No tax"))
  await view.user.clear(customer())
  await view.user.tab()
  await waitFor(() => expect(tax()).toContain("Austin"))
  expect(customer().value).toBe("")
  expect(screen.getByRole("checkbox", { name: "Tax exempt" }).getAttribute("aria-checked")).toBe(
    "false",
  )
})

test("a credit note asks whether the goods go back, ticked at first", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, { ...receipt(view), id: "inv", type: "invoice", party_id: view.client })
      issueDocument(db, "inv")
    }),
  )
  await view.go("credit-notes/new?invoice=inv")
  await view.user.click(await screen.findByRole("button", { name: "Issue…" }))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue CN-0001?" })
  const restock = within(dialog).getByRole("checkbox", { name: "Put the goods back in stock" })
  expect(restock.getAttribute("aria-checked")).toBe("true")
  expect(within(dialog).getByText("Damaged goods shouldn't go back.")).toBeTruthy()
  await view.user.click(within(dialog).getByRole("button", { name: "Issue credit note" }))
  await screen.findByRole("heading", { level: 1, name: "Credit note CN-0001" })
  expect(await view.onHand()).toBe("3")
})

test("damaged goods stay out", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, { ...receipt(view), id: "inv", type: "invoice", party_id: view.client })
      issueDocument(db, "inv")
    }),
  )
  await view.go("credit-notes/new?invoice=inv")
  await view.user.click(await screen.findByRole("button", { name: "Issue…" }))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue CN-0001?" })
  await view.user.click(within(dialog).getByRole("checkbox", { name: "Put the goods back in stock" }))
  await view.user.click(within(dialog).getByRole("button", { name: "Issue credit note" }))
  await screen.findByRole("heading", { level: 1, name: "Credit note CN-0001" })
  expect(await view.onHand()).toBe("1")
})
