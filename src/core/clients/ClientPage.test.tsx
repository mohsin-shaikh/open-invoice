import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { getParty, saveParty } from "../../db/repos/parties"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

test("a client's page shows their invoices, what they owe and expired certificates", async () => {
  const { store, client, item, router } = await renderRoutes(routes, "clients")
  const draft = (id: string) => ({
    id,
    type: "invoice" as const,
    party_id: client,
    issue_date: "2020-01-01",
    due_date: "2020-02-01",
    lines: [{ id: `${id}-1`, item_id: item, quantity: "2", unit_price: "120" }],
  })
  await act(() =>
    store.write((db) => {
      saveDraft(db, draft("issued"))
      issueDocument(db, "issued")
      saveDraft(db, draft("unsent"))
      saveParty(db, {
        id: client,
        exemptions: [
          { state: "TX", certificate_number: "OLD", expires_on: "2020-01-31" },
          { state: "CA", certificate_number: "NEW", expires_on: "2999-01-01" },
        ],
      })
    }),
  )
  await act(() => router.navigate(`/next/clients/${client}`))

  const table = await screen.findByRole("table", { name: "Invoices" })
  expect(within(table).getByRole("link", { name: "INV-0001" }).getAttribute("href")).toBe(
    "/next/invoices/issued",
  )
  expect(within(table).getAllByRole("row")).toHaveLength(3)
  const owed = screen.getByRole("complementary", { name: "What they owe" })
  expect(within(owed).getByRole("listitem").textContent).toBe("$240.00")
  expect(screen.getByText("Texas").parentElement!.textContent).toContain("Expired")
  expect(screen.getByText("California").parentElement!.textContent).not.toContain("Expired")
  expect(screen.getByRole("link", { name: "New invoice" }).getAttribute("href")).toBe(
    `/next/invoices/new?client=${client}`,
  )
})

test("archiving from the page keeps focus and can be undone", async () => {
  const { user, store, client, router } = await renderRoutes(routes, "clients")
  await act(() => router.navigate(`/next/clients/${client}`))
  const archive = await screen.findByRole("button", { name: "Archive" })
  await user.click(archive)
  await screen.findByRole("button", { name: "Restore" })
  expect(document.activeElement).toBe(screen.getByRole("button", { name: "Restore" }))
  await user.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByRole("button", { name: "Archive" })
  expect((await store.write((db) => getParty(db, client)))!.archived_at).toBeNull()
})

test("the list archives with an undo, restores, and starts an invoice", async () => {
  const { user, store, client, router } = await renderRoutes(routes, "clients")
  await act(() =>
    store.write((db) => {
      saveParty(db, { name: "Initech", is_client: true })
    }),
  )
  const menu = async (name: string, action: string) => {
    await user.click(await screen.findByRole("button", { name: `Actions for ${name}` }))
    await user.click(await screen.findByRole("menuitem", { name: action }))
  }

  await menu("Globex", "Archive")
  await waitFor(() => expect(screen.queryByRole("link", { name: "Globex" })).toBeNull())
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Actions for Initech" }),
    ),
  )
  await user.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByRole("link", { name: "Globex" })

  await menu("Globex", "Archive")
  await user.click(screen.getByRole("radio", { name: "Archived" }))
  await menu("Globex", "Restore")
  await screen.findByRole("heading", { name: "No matches" })
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }))

  await user.click(screen.getByRole("radio", { name: "Active" }))
  await menu("Globex", "New invoice")
  expect(router.state.location.pathname + router.state.location.search).toBe(
    `/next/invoices/new?client=${client}`,
  )
})

test("an empty client list offers to add one", async () => {
  const { store, router, user } = await renderRoutes(routes, "clients/nope")
  await act(() =>
    store.write((db) => {
      for (const table of ["contacts", "addresses", "exemptions", "parties"]) {
        db.run(`DELETE FROM ${table}`)
      }
      saveParty(db, { name: "Paper Co", is_supplier: true })
    }),
  )
  await act(() => router.navigate("/next/clients"))
  await screen.findByRole("heading", { name: "No clients yet" })
  await user.click(screen.getAllByRole("link", { name: "New client" })[1])
  expect(router.state.location.pathname).toBe("/next/clients/new")
})

test("shows the tax ID only when there is one, and an address's country only abroad", async () => {
  const { store, client, router } = await renderRoutes(routes, "clients")
  await act(() => router.navigate(`/next/clients/${client}`))
  await screen.findByRole("heading", { level: 1, name: "Globex" })
  expect(screen.queryByText("Tax ID")).toBeNull()
  expect(screen.queryByText("United States")).toBeNull()

  await act(() =>
    store.write((db) => {
      saveParty(db, {
        id: client,
        tax_id: "98-7654321",
        addresses: [{ kind: "billing", city: "Toronto", country_code: "CA" }],
      })
    }),
  )
  expect((await screen.findByText("Tax ID")).nextElementSibling!.textContent).toBe("98-7654321")
  expect(screen.getByText("Canada")).toBeTruthy()
})
