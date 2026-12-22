import { act, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import type { AppModule } from "../core/modules"
import { issueDocument, saveDraft } from "../db/repos/documents"
import { saveParty } from "../db/repos/parties"
import type { Store } from "../db/store"
import { disk } from "../test/disk"
import { createDatabase, renderNext } from "./testing"

afterEach(() => vi.restoreAllMocks())

const links = () =>
  within(screen.getByRole("navigation", { name: "Main" }))
    .getAllByRole("link")
    .map((link) => link.textContent)

const heading = (name: string) => screen.findByRole("heading", { level: 1, name })

test("a module switch updates the nav at once and survives a close and reopen", async () => {
  const { user, router } = renderNext()
  await createDatabase(user, "Shop", router)
  expect(links()).toEqual(["Home", "Invoices", "Sales receipts", "Payments", "Clients", "Items", "Expenses", "Stock", "Reports", "Settings"])

  await user.click(screen.getByRole("link", { name: "Settings" }))
  await user.click(await screen.findByRole("link", { name: "Modules" }))
  await user.click(await screen.findByRole("switch", { name: "Stock" }))
  await waitFor(() => expect(links()).not.toContain("Stock"))
  await user.click(screen.getByRole("switch", { name: "Quotes" }))
  await waitFor(() => expect(links()).toContain("Quotes"))

  await user.click(screen.getByRole("button", { name: "Close file" }))
  await user.click(await screen.findByRole("button", { name: "Reopen books.db" }))
  await screen.findByRole("navigation", { name: "Main" })
  await waitFor(() => expect(links()).toContain("Quotes"))
  expect(links()).not.toContain("Stock")
})

test("the pages under Stock keep it current in the sidebar", async () => {
  const { user, router } = renderNext("/next/suppliers")
  await createDatabase(user, "Shop", router)
  await heading("Suppliers")
  const nav = screen.getByRole("navigation", { name: "Main" })
  expect(nav.querySelector("[aria-current]")?.textContent).toBe("Stock")
})

test("a page whose module is off says so and links to Settings", async () => {
  const { user, router } = renderNext("/next/time")
  await createDatabase(user, "Shop", router)
  await heading("Time is off")
  await user.click(screen.getByRole("link", { name: "Go to Settings" }))
  expect(router.state.location.pathname).toBe("/next/settings/modules")
  await user.click(await screen.findByRole("switch", { name: "Time" }))
  await waitFor(() => expect(links()).toContain("Time"))
  await user.click(screen.getByRole("link", { name: "Time" }))
  await heading("Time")
})

test.each([
  ["/next", "Home"],
  ["/next/reports", "Reports"],
  ["/next/nothing/here", "Page not found"],
])("%s shows %s", async (path, title) => {
  const { user, router } = renderNext(path)
  await createDatabase(user, "Services", router)
  await heading(title)
})

test("lists show what the repositories saved", async () => {
  let store!: Store
  const { user, router } = renderNext("/next/clients", { onStore: (next) => next && (store = next) })
  await createDatabase(user, "Services", router)
  await screen.findByRole("heading", { name: "No clients yet" })
  await act(() => store.write((db) => saveParty(db, { name: "Globex", is_client: true })))
  expect(await screen.findByRole("cell", { name: "Globex" })).toBeTruthy()
})

test("a failed save shows in the footer, keeps the file open, and can be retried", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const { user, router } = renderNext("/next/settings/modules")
  await createDatabase(user, "Services", router)
  const file = (await (await import("../storage/dbFile")).openFile("books"))!
  const write = vi.spyOn(file, "write").mockRejectedValue(new Error("disk full"))

  await user.click(await screen.findByRole("switch", { name: "Stock" }))
  const footer = () => within(document.querySelector<HTMLElement>(".nx-file")!)
  await waitFor(() => expect(footer().queryByRole("button", { name: "Retry save" })).toBeTruthy())
  await user.click(screen.getByRole("button", { name: "Close file" }))
  expect(await screen.findByText("Couldn't close books.db")).toBeTruthy()
  expect(screen.getByText(/^Still open/)).toBeTruthy()
  expect(screen.getByRole("navigation", { name: "Main" })).toBeTruthy()

  write.mockRestore()
  await user.click(footer().getByRole("button", { name: "Retry save" }))
  await waitFor(() => expect(screen.queryByRole("button", { name: "Retry save" })).toBeNull())
  await user.click(screen.getByRole("button", { name: "Close file" }))
  await screen.findByRole("button", { name: "Reopen books.db" })
  expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull()
})

test("a failed save raises one toast, however often it fails again, and retries from it", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  let store!: Store
  const { user, router } = renderNext("/next", { onStore: (next) => next && (store = next) })
  await createDatabase(user, "Services", router)
  await act(() => store.flush())
  const file = (await (await import("../storage/dbFile")).openFile("books"))!
  const write = vi.spyOn(file, "write").mockRejectedValue(new Error("disk full"))
  const add = (name: string) =>
    act(async () => {
      await store.write((db) => saveParty(db, { name, is_client: true }))
      await store.flush()
    })
  const toasts = () => document.querySelectorAll('[data-slot="toast"]')

  await add("A")
  await screen.findByText("Couldn't save books.db")
  await add("B")
  await user.click(within(toasts()[0] as HTMLElement).getByRole("button", { name: "Retry save" }))
  expect(toasts()).toHaveLength(1)

  await user.click(screen.getByRole("button", { name: "Close file" }))
  await screen.findByText("Couldn't close books.db")
  expect(toasts()).toHaveLength(1)
  expect(screen.queryByText("Couldn't save books.db")).toBeNull()

  write.mockRestore()
  await user.click(within(toasts()[0] as HTMLElement).getByRole("button", { name: "Retry save" }))
  await waitFor(() => expect(toasts()).toHaveLength(0))
})

async function command(user: ReturnType<typeof renderNext>["user"], name: string) {
  await user.keyboard("{Control>}k{/Control}")
  const input = await screen.findByRole("combobox", { name: "Search commands" })
  await waitFor(() => expect(document.activeElement).toBe(input))
  await user.click(screen.getByRole("option", { name }))
}

test("commands go to each visible page and close the file", async () => {
  const { user, router } = renderNext()
  await createDatabase(user, "Services", router)
  await waitFor(() => expect(links()).toContain("Time"))
  for (const [name, path] of [
    ["Invoices", "/next/invoices"],
    ["Quotes", "/next/quotes"],
    ["Clients", "/next/clients"],
    ["Home", "/next"],
  ]) {
    await command(user, name)
    await waitFor(() => expect(router.state.location.pathname).toBe(path))
  }
  await user.keyboard("{Control>}k{/Control}")
  await screen.findByRole("combobox", { name: "Search commands" })
  expect(screen.queryByRole("option", { name: "Stock" })).toBeNull()
  await user.keyboard("{Escape}")

  await command(user, "Close file")
  await screen.findByRole("button", { name: "Reopen books.db" })
  expect(disk.read("books")).toBeTruthy()
})

test("one broken page leaves the shell usable", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {})
  const Broken = (): never => {
    throw new Error("boom")
  }
  const broken: AppModule = {
    id: "stock",
    name: "Stock",
    description: "Breaks.",
    nav: [{ id: "stock", label: "Stock", path: "stock" }],
    routes: [{ path: "stock", element: <Broken /> }],
  }
  const { user, router } = renderNext("/next/stock", { modules: [broken] })
  await createDatabase(user, "Shop", router)
  await heading("This page hit a problem")
  await user.click(screen.getByRole("link", { name: "Reports" }))
  await heading("Reports")
})

test("coming back to the route finds the file still open", async () => {
  const first = renderNext()
  await createDatabase(first.user, "Services", first.router)
  first.unmount()
  renderNext("/next", { books: first.books })
  expect(await screen.findByRole("navigation", { name: "Main" })).toBeTruthy()
})

test("commands start things and find clients and issued documents as they're typed", async () => {
  let store: Store | null = null
  const { user, router } = renderNext("/next", { onStore: (next) => (store = next) })
  await createDatabase(user, "Services", router)
  await act(async () => {
    await store!.write((db) => {
      const party_id = saveParty(db, { name: "Globex", is_client: true })
      const lines = [{ id: "found-1", name: "Work", quantity: "1", unit_price: "5" }]
      saveDraft(db, { id: "found", type: "invoice", party_id, issue_date: "2026-01-01", lines })
      issueDocument(db, "found")
    })
  })

  for (const [name, path] of [
    ["New invoice", "/next/invoices/new"],
    ["Record payment", "/next/payments/new"],
    ["Credit notes", "/next/credit-notes"],
  ]) {
    await command(user, name)
    await waitFor(() => expect(router.state.location.pathname).toBe(path))
  }

  const type = async (text: string) => {
    await user.keyboard("{Control>}k{/Control}")
    const input = await screen.findByRole("combobox", { name: "Search commands" })
    await waitFor(() => expect(document.activeElement).toBe(input))
    expect((input as HTMLInputElement).value).toBe("")
    await user.type(input, text)
  }
  await type("inv-0001")
  await user.click(await screen.findByRole("option", { name: /Invoice INV-0001/ }))
  await waitFor(() => expect(router.state.location.pathname).toBe("/next/invoices/found"))
  await type("glob")
  await user.click(await screen.findByRole("option", { name: /^Globex/ }))
  await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/next\/clients\//))
})

test("Stock's commands and pages are there only while it's on", async () => {
  const { user, router } = renderNext()
  await createDatabase(user, "Shop", router)
  const commands = async () => {
    await user.click(screen.getByRole("button", { name: /^Commands/ }))
    const names = (await screen.findAllByRole("option")).map((option) => option.textContent)
    await user.keyboard("{Escape}")
    return names
  }
  const stockCommands = ["New sales receipt", "New purchase order", "Count stock", "Add supplier"]
  expect(await commands()).toEqual(expect.arrayContaining(stockCommands))
  await act(() => router.navigate("/next/stock"))
  await screen.findByRole("navigation", { name: "Stock sections" })

  await act(() => router.navigate("/next/settings/modules"))
  await user.click(await screen.findByRole("switch", { name: "Stock" }))
  await waitFor(() => expect(links()).not.toContain("Stock"))
  expect(links()).not.toContain("Sales receipts")
  const left = await commands()
  for (const name of stockCommands) expect(left).not.toContain(name)
  await act(() => router.navigate("/next/stock/count"))
  await heading("Stock is off")
})
