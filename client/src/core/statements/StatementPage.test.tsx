import { act, screen, waitFor, within } from "@testing-library/react"
import { afterEach, expect, test, vi } from "vitest"
import { issueDocument, saveDraft } from "../../db/repos/documents"
import { receivePayment } from "../../db/repos/payments"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => vi.restoreAllMocks())

async function seeded(search = "") {
  const view = await renderRoutes(routes, "clients/none/statement")
  const { store, client, item } = view
  await screen.findByRole("heading", { name: "Client not found" })
  const open = () => act(() => view.router.navigate(`/next/clients/${client}/statement${search}`))
  const invoice = (id: string, issue_date: string, currency = "USD") =>
    store.write((db) => {
      saveDraft(db, {
        id,
        type: "invoice",
        party_id: client,
        currency,
        issue_date,
        due_date: issue_date,
        lines: [{ id: `${id}-1`, item_id: item, quantity: "1", unit_price: "100" }],
      })
      issueDocument(db, id)
    })
  const pay = (amount: number, paid_on: string, reference: string) =>
    store.write((db) =>
      receivePayment(db, {
        party_id: client,
        currency: "USD",
        amount,
        paid_on,
        method: "Check",
        reference,
        allocations: [],
      }),
    )
  return { ...view, open, invoice, pay }
}

const rows = (name: string) =>
  within(screen.getByRole("table", { name }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => [...row.children].map((cell) => cell.textContent))

test("a client with nothing says so", async () => {
  const { open } = await seeded()
  await open()
  expect(
    await screen.findByRole("heading", { name: "Nothing to put on a statement yet" }),
  ).toBeTruthy()
})

test("lines run from the opening balance, and money over reads as credit", async () => {
  const { open, invoice, pay } = await seeded("?period=custom&from=2020-02-01")
  await invoice("a", "2020-01-10")
  await pay(25000, "2020-02-05", "=1+1")
  await open()
  await screen.findByRole("article", { name: "Statement for Globex" })
  expect(rows("Activity")).toEqual([
    ["Opening balance", "$100.00"],
    ["Feb 5, 2020", expect.stringContaining("Ref. =1+1"), "", "$250.00", "$150.00 credit"],
    ["Closing balance", "$150.00 credit"],
  ])
  expect(rows("Open invoices")).toHaveLength(1)
  expect(screen.getByText("Credit in your favor")).toBeTruthy()
  expect(screen.getAllByRole("link", { name: "Payment" })[0].getAttribute("href")).toContain(
    "/next/payments/",
  )
  expect(document.title).toMatch(/^Statement Globex 2020-02-01 to \d{4}-\d{2}-\d{2}$/)

  let blob: Blob | undefined
  URL.createObjectURL = vi.fn((value: Blob | MediaSource) => {
    blob = value as Blob
    return "blob:csv"
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  screen.getByRole("button", { name: "Export CSV" }).click()
  const text = await blob!.text()
  expect(text).toContain("2020-02-05,Payment,,'=1+1,,250.00,-150.00,USD")
  expect(text).toContain("Closing balance,,,,,-150.00,USD")
})

test("period and currency come from the address and are written back to it", async () => {
  const { open, invoice, router, user } = await seeded("?period=all_time&currency=EUR")
  await invoice("a", "2020-01-10")
  await invoice("b", "2020-01-11")
  await invoice("c", "2020-01-12", "EUR")
  await open()
  await screen.findByRole("article")
  expect(rows("Activity")[1]).toContain("€100.00")

  await user.click(screen.getByRole("combobox", { name: "Currency" }))
  expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
    "USD",
    "EUR",
  ])
  await user.click(screen.getByRole("option", { name: "USD" }))
  await waitFor(() => expect(router.state.location.search).toContain("currency=USD"))
  await waitFor(() => expect(rows("Activity")).toHaveLength(4))

  await user.click(screen.getByRole("combobox", { name: "Period" }))
  await user.click(await screen.findByRole("option", { name: "This month" }))
  await waitFor(() => expect(router.state.location.search).toContain("period=this_month"))
  expect(await screen.findByText("No invoices or payments in this period.")).toBeTruthy()
})

test("an end date before the start is explained instead of drawn", async () => {
  const { open, invoice } = await seeded("?period=custom&from=2020-05-01&to=2020-04-01")
  await invoice("a", "2020-01-10")
  await open()
  expect(await screen.findByText("Choose a date on or after From.")).toBeTruthy()
  expect(screen.queryByRole("article")).toBeNull()
})
