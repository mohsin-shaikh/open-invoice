import { act, screen, within } from "@testing-library/react"
import { expect, test } from "vitest"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { saveItem } from "../../db/repos/items"
import { archiveParty, saveParty } from "../../db/repos/parties"
import { renderWithStore } from "../test-utils"
import { ClientsPage, InvoicesPage, ItemsPage } from "./lists"

const cells = () =>
  screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent))

test("invoices show their number, client, due date, state and balance, and filter", async () => {
  const { store, client, item, user } = await renderWithStore(<InvoicesPage />)
  expect(await screen.findByRole("heading", { name: "No invoices yet" })).toBeTruthy()

  const draft = (id: string, due_date: string) => ({
    id,
    type: "invoice" as const,
    party_id: client,
    issue_date: "2020-01-01",
    due_date,
    lines: [{ id: `${id}-1`, item_id: item, quantity: "2", unit_price: "120" }],
  })
  await act(() =>
    store.write((db) => {
      saveDraft(db, draft("late", "2020-02-01"))
      issueDocument(db, "late")
      saveDraft(db, draft("later", "2999-01-01"))
    }),
  )
  await screen.findByRole("table", { name: "Invoices" })
  expect(cells()).toEqual(
    expect.arrayContaining([
      ["INV-0001", "Globex", "Feb 1, 2020", "Overdue", "$240.00"],
      ["Draft", "Globex", "Jan 1, 2999", "Draft", "$240.00"],
    ]),
  )
  await user.click(screen.getByRole("radio", { name: "Overdue" }))
  expect(cells()).toHaveLength(1)
  expect(screen.queryByRole("button", { name: /New|Actions/ })).toBeNull()
})

test("clients leaves out suppliers and archived ones", async () => {
  const { store } = await renderWithStore(<ClientsPage />)
  await screen.findByRole("table", { name: "Clients" })
  await act(() =>
    store.write((db) => {
      saveParty(db, { name: "Paper Co", is_supplier: true })
      archiveParty(db, saveParty(db, { name: "Gone", is_client: true }))
      saveParty(db, { name: "Initech", is_client: true })
    }),
  )
  await screen.findByRole("cell", { name: "Initech" })
  expect(cells().map((row) => row[0])).toEqual(["Globex", "Initech"])
})

test("items show each price exactly", async () => {
  const { store } = await renderWithStore(<ItemsPage />)
  await screen.findByRole("table", { name: "Items" })
  await act(() =>
    store.write((db) => {
      saveItem(db, {
        type: "product",
        name: "Screw",
        prices: [{ currency: "USD", unit_price: "0.125" }],
      })
    }),
  )
  await screen.findByRole("cell", { name: "Screw" })
  expect(cells()).toEqual([
    ["Consulting", "Service", "hour", "$120.00"],
    ["Screw", "Product", "–", "$0.125"],
  ])
})
