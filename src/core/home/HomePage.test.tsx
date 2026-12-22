import { act, screen, within } from "@testing-library/react"
import { expect, test } from "vitest"
import { issueDocument, saveDraft, voidDocument } from "../../db/repos/documents"
import { saveItem } from "../../db/repos/items"
import { receivePayment, recordPayment } from "../../db/repos/payments"
import { setModule } from "../../db/repos/settings"
import type { Store } from "../../db/store"
import { today } from "../read"
import { renderRoutes } from "../test-utils"
import { routes } from "."
import { compactMoney, niceMax } from "./scale"

function invoice(
  store: Store,
  party_id: string,
  { price = "100", currency = "USD", issue = true, due = today(), paid = 0 } = {},
) {
  return act(() =>
    store.write((db) => {
      const id = saveDraft(db, {
        type: "invoice",
        party_id,
        currency,
        issue_date: today(),
        due_date: due,
        lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: price }],
      })
      if (issue) issueDocument(db, id)
      if (paid) recordPayment(db, { document_id: id, amount: paid, paid_on: today(), method: "ACH" })
    }),
  )
}

const tile = (name: string) => screen.getByRole("group", { name }).textContent

test("with no invoices it offers to make one", async () => {
  const { user, router } = await renderRoutes(routes, "")
  await screen.findByRole("heading", { name: "No invoices yet" })
  await user.click(screen.getByRole("link", { name: "New invoice" }))
  expect(router.state.location.pathname).toBe("/next/invoices/new")
})

test("shows the figures of one currency, linked to the list", async () => {
  const { store, client } = await renderRoutes(routes, "")
  await invoice(store, client, { price: "100", paid: 4000 })
  await invoice(store, client, { price: "50", due: "2020-01-01" })
  await invoice(store, client, { price: "7", issue: false })
  await screen.findByRole("group", { name: "Owed to you" })

  expect(tile("Owed to you")).toContain("$110.00")
  expect(tile("Overdue")).toContain("$50.00")
  expect(tile("Drafts")).toContain("$7.00")
  expect(tile("Received this month")).toContain("$40.00")
  expect(screen.getByRole("link", { name: "Owed to you" }).getAttribute("href")).toBe(
    "/next/invoices?show=unpaid",
  )
  expect(screen.getByRole("link", { name: "Overdue" }).getAttribute("href")).toBe(
    "/next/invoices?show=overdue",
  )
  expect(screen.getByRole("link", { name: "Drafts" }).getAttribute("href")).toBe(
    "/next/invoices?show=draft",
  )
  expect(screen.queryByRole("radiogroup", { name: "Currency" })).toBeNull()

  const aging = within(screen.getByRole("region", { name: "Aging" }))
  expect(aging.getByText("Over 90 days late")).toBeTruthy()
  const top = within(screen.getByRole("region", { name: "Top clients" }))
  expect(top.getByRole("link", { name: "Globex" }).getAttribute("href")).toBe(
    `/next/clients/${client}`,
  )
  expect(top.getByText("$150.00")).toBeTruthy()
  const due = within(screen.getByRole("region", { name: "Coming due" }))
  expect(due.getByText("$60.00")).toBeTruthy()
  expect(screen.getByRole("region", { name: "Totals" }).textContent).toContain("$75.00")
})

test("recent invoices leave out void ones", async () => {
  const { store, client } = await renderRoutes(routes, "")
  await invoice(store, client, { price: "10" })
  await invoice(store, client, { price: "20" })
  const recent = within(await screen.findByRole("region", { name: "Recent invoices" }))
  const ids = await store.query({
    key: "ids",
    areas: [],
    read: (db) => db.exec("SELECT id FROM documents WHERE number = 'INV-0001'")[0].values,
  })
  expect(recent.getByRole("link", { name: "INV-0001" })).toBeTruthy()
  await act(() => store.write((db) => voidDocument(db, String(ids[0][0]))))
  expect(recent.queryByRole("link", { name: "INV-0001" })).toBeNull()
  expect(recent.getByRole("link", { name: "INV-0002" })).toBeTruthy()
})

test("the chart reads as bars with names, or as a table", async () => {
  const { store, client, user } = await renderRoutes(routes, "")
  await invoice(store, client, { price: "1200" })
  const chart = within(await screen.findByRole("region", { name: "Sales by month" }))
  // Months with sales link to their report; the others are only pictures.
  expect(chart.getAllByRole("img")).toHaveLength(11)
  expect(chart.getByRole("link").getAttribute("aria-label")).toMatch(/: \$1,200\.00, 1 sale$/)
  await user.click(chart.getByRole("button", { name: "Show table" }))
  expect(chart.getByRole("table", { name: "Sales by month in USD" })).toBeTruthy()
  expect(chart.getAllByRole("row")).toHaveLength(13)
})

test("unused credit shows once there is some, without a link", async () => {
  const { store, client } = await renderRoutes(routes, "")
  await invoice(store, client, { price: "100" })
  await screen.findByRole("group", { name: "Owed to you" })
  expect(screen.queryByRole("group", { name: "Client credit" })).toBeNull()
  await act(() =>
    store.write((db) =>
      receivePayment(db, {
        party_id: client,
        currency: "USD",
        amount: 1234,
        paid_on: today(),
        method: null,
        allocations: [],
      }),
    ),
  )
  expect(tile("Client credit")).toContain("$12.34")
  expect(screen.queryByRole("link", { name: "Client credit" })).toBeNull()
})

test("never adds currencies, and starts with the most used", async () => {
  const { store, client, user } = await renderRoutes(routes, "")
  await invoice(store, client, { price: "10", currency: "EUR" })
  await invoice(store, client, { price: "20", currency: "EUR" })
  await invoice(store, client, { price: "500" })
  const picker = await screen.findByRole("radiogroup", { name: "Currency" })
  const options = within(picker).getAllByRole("radio")
  expect(options.map((option) => option.textContent)).toEqual(["EUR", "USD"])
  expect(tile("Owed to you")).toContain("€30.00")
  await user.click(options[1])
  expect(tile("Owed to you")).toContain("$500.00")
  expect(tile("Owed to you")).not.toContain("€")
})

test("the axis is a round amount in any currency", () => {
  expect(niceMax(0, 100)).toBe(100)
  expect(niceMax(123_45, 100)).toBe(200_00)
  expect(niceMax(3_100_00, 100)).toBe(4_000_00)
  expect(niceMax(48_000, 1)).toBe(50_000)
  expect(compactMoney(200_00, "USD")).toBe("$200")
  expect(compactMoney(1_200_00, "USD")).toBe("$1.2K")
})

test("while Stock is on, it says how many items to reorder", async () => {
  const { store } = await renderRoutes(routes, "")
  await act(() =>
    store.write((db) => {
      saveItem(db, { type: "product", name: "Screw", tracks_stock: true, reorder_level: "5" })
    }),
  )
  await screen.findByRole("heading", { name: "No invoices yet" })
  expect(screen.queryByRole("group", { name: "To reorder" })).toBeNull()
  await act(() => store.write((db) => setModule(db, "stock", true)))
  const found = await screen.findByRole("group", { name: "To reorder" })
  expect(found.textContent).toContain("1item is at or below the reorder level")
  expect(screen.getByRole("link", { name: "To reorder" }).getAttribute("href")).toBe(
    "/next/stock?show=low",
  )
})
