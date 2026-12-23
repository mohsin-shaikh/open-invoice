import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { categoriesQuery, saveExpense } from "../../db/repos/expenses"
import { getParty, listParties, saveParty } from "../../db/repos/parties"
import { setModule } from "../../db/repos/settings"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

const button = (name: string) => screen.getByRole("button", { name })
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const heading = (name: string) => screen.findByRole("heading", { level: 1, name })
const rows = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getByRole("link").textContent)

async function open(path: string) {
  const view = await renderRoutes(routes, "nowhere")
  const supplier = await act(() =>
    view.store.write((db) => saveParty(db, { name: "Initech", is_supplier: true })),
  )
  const go = (to: string) => act(() => view.router.navigate(`/next/${to}`))
  await go(path)
  return { ...view, supplier, go }
}

test("each list has only its own role", async () => {
  const view = await open("suppliers")
  await heading("Suppliers")
  expect(rows()).toEqual(["Initech"])
  expect(screen.queryByRole("link", { name: "Purchase orders" })).toBeNull()
  await view.go("clients")
  await heading("Clients")
  expect(rows()).toEqual(["Globex"])

  await view.go(`clients/${view.supplier}`)
  await heading("Client not found")
  await view.go(`suppliers/${view.client}/edit`)
  await heading("Supplier not found")
})

test("a supplier has no client fields, and can be made a client too", async () => {
  const view = await open("suppliers/new")
  const { user, store } = view
  await user.type(await screen.findByRole("textbox", { name: "Supplier name" }), "Hooli")
  expect(screen.queryByRole("textbox", { name: "Payment terms (days)" })).toBeNull()
  expect(screen.queryByRole("button", { name: "Add exemption" })).toBeNull()
  await user.click(screen.getByRole("checkbox", { name: "1099 contractor" }))
  await user.click(button("Save"))
  await heading("Hooli")
  const id = view.router.state.location.pathname.split("/").pop()!
  const read = () => store.write((db) => getParty(db, id)!)
  expect(await read()).toMatchObject({
    is_supplier: true,
    is_client: false,
    is_contractor_1099: true,
  })

  await user.click(screen.getByRole("link", { name: "Edit" }))
  await user.click(await screen.findByRole("checkbox", { name: "Also a client" }))
  await user.type(field("Payment terms (days)"), "15")
  await user.click(button("Save"))
  await heading("Hooli")
  expect(await read()).toMatchObject({ is_client: true, is_supplier: true, terms_days: 15 })

  await user.click(screen.getByRole("link", { name: "See client page" }))
  await screen.findByRole("link", { name: "See supplier page" })
  expect(view.router.state.location.pathname).toBe(`/next/clients/${id}`)
})

test("a client made a supplier keeps what they had as a client", async () => {
  const view = await open("nowhere")
  const { user, store, client } = view
  const before = await store.write((db) => getParty(db, client)!)
  await view.go(`clients/${client}/edit`)
  await user.click(await screen.findByRole("checkbox", { name: "Also a supplier" }))
  await user.click(button("Save"))
  await heading("Globex")
  const after = await store.write((db) => getParty(db, client)!)
  expect(after.is_supplier).toBe(true)
  expect(after.exemptions).toEqual(before.exemptions)
  expect(after.addresses).toEqual(before.addresses)
  expect((await store.write((db) => listParties(db, { role: "supplier" }))).length).toBe(2)
})

test("a supplier's page shows orders and expenses while their modules are on", async () => {
  const view = await open("nowhere")
  const { store, supplier } = view
  await act(() =>
    store.write((db) => {
      saveDraft(db, {
        id: "po",
        type: "purchase_order",
        party_id: supplier,
        issue_date: "2026-01-01",
        lines: [{ id: "l1", name: "Freight", quantity: "1", unit_price: "20" }],
      })
      issueDocument(db, "po")
      saveExpense(db, {
        expense_date: "2026-01-02",
        amount: 500,
        currency: "USD",
        miles: null,
        mileage_rate: null,
        category_id: categoriesQuery().read(db)[0].id,
        supplier_id: supplier,
        client_id: null,
        project_id: null,
        description: "Boxes",
        payment_method: null,
        receipt_path: null,
        is_billable: false,
      })
    }),
  )
  await view.go(`suppliers/${supplier}`)
  await heading("Initech")
  expect(screen.queryByRole("heading", { name: "Purchase orders" })).toBeNull()
  expect(screen.queryByRole("heading", { name: "Expenses" })).toBeNull()

  await act(() =>
    store.write((db) => {
      setModule(db, "stock", true)
      setModule(db, "expenses", true)
    }),
  )
  expect(await screen.findByRole("link", { name: "PO-0001" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "Boxes" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "New purchase order" }).getAttribute("href")).toBe(
    `/next/purchase-orders/new?supplier=${supplier}`,
  )
  await view.go("suppliers")
  expect(await screen.findByRole("link", { name: "Purchase orders" })).toBeTruthy()
})

test("a role stays while records use it", async () => {
  const view = await open("nowhere")
  const { store, supplier, user } = view
  await act(() =>
    store.write((db) => {
      saveParty(db, { id: supplier, is_client: true })
      saveDraft(db, { type: "invoice", party_id: supplier, lines: [] })
    }),
  )
  await view.go(`suppliers/${supplier}/edit`)
  const box = await screen.findByRole("checkbox", { name: "Also a client" })
  await user.click(box)
  await user.click(button("Save"))
  await waitFor(() => expect(box.getAttribute("aria-invalid")).toBe("true"))
  expect(screen.getAllByText("Also a client can't be turned off while records use it").length).toBeGreaterThan(0)
  expect(await store.write((db) => getParty(db, supplier)!.is_client)).toBe(true)
})

test("a supplier is archived with undo", async () => {
  const view = await open("nowhere")
  await view.go(`suppliers/${view.supplier}`)
  await view.user.click(await screen.findByRole("button", { name: "Archive" }))
  await screen.findByRole("button", { name: "Restore" })
  expect(document.activeElement).toBe(button("Restore"))
  await view.user.click(button("Undo"))
  await waitFor(() => expect(screen.getByRole("button", { name: "Archive" })).toBeTruthy())
})

test("a supplier's page shows their tax ID", async () => {
  const { store, router } = await renderRoutes(routes, "suppliers")
  const id = await store.write((db) =>
    saveParty(db, { name: "Paper Co", is_supplier: true, tax_id: "12-0000001" }),
  )
  await act(() => router.navigate(`/next/suppliers/${id}`))
  expect((await screen.findByText("Tax ID")).nextElementSibling!.textContent).toBe("12-0000001")
})
