import { screen, within } from "@testing-library/react"
import initSqlJs from "sql.js"
import { beforeAll, describe, expect, test } from "vitest"
import { openInvoiceDb } from "../../storage/db"
import { disk } from "../../test/disk"
import { renderApp, seed } from "../../test/app"

let SQL: Awaited<ReturnType<typeof initSqlJs>>
beforeAll(async () => {
  SQL = await initSqlJs()
})
const paymentsTable = () =>
  openInvoiceDb(SQL, disk.bytes!).exec("SELECT amount, payment_method, notes FROM payments")[0].values

describe("recording payments", () => {
  test("a part payment leaves a balance due and a Partly paid pill", async () => {
    await seed({
      number: "INV-0001",
      toName: "Globex",
      status: "sent",
      items: [{ id: crypto.randomUUID(), description: "Work", quantity: 1, rate: 1000 }],
    })
    const { user } = await renderApp("/invoices")

    await user.click(screen.getByRole("link", { name: "View INV-0001" }))
    const payments = await screen.findByRole("region", { name: "Payments" })
    expect(payments.textContent).toContain("No payments recorded yet.")
    expect(within(payments).getByTestId("balance-due").textContent).toBe("$1,000.00")

    await user.type(within(payments).getByRole("spinbutton", { name: "Payment amount" }), "400")
    await user.click(within(payments).getByRole("button", { name: "Add payment" }))

    expect((await screen.findAllByText("Payment recorded")).length).toBeGreaterThan(0)
    expect(within(payments).getByTestId("balance-due").textContent).toBe("$600.00")
    expect(payments.textContent).toContain("$400.00")
  })

  test("a payment is written to the saved file", async () => {
    await seed({
      number: "INV-0002",
      toName: "Initech",
      status: "sent",
      items: [{ id: crypto.randomUUID(), description: "Work", quantity: 2, rate: 250 }],
    })
    const { user } = await renderApp("/invoices")
    await user.click(screen.getByRole("link", { name: "View INV-0002" }))
    const payments = await screen.findByRole("region", { name: "Payments" })
    await user.type(within(payments).getByRole("spinbutton", { name: "Payment amount" }), "500")
    await user.click(within(payments).getByRole("button", { name: "Add payment" }))
    expect((await screen.findAllByText("Payment recorded")).length).toBeGreaterThan(0)

    const rows = paymentsTable()
    // In cents.
    expect(rows).toEqual([[50000, "bank_transfer", ""]])
  })

  test("the list shows partly paid as its own state", async () => {
    await seed({
      number: "INV-0003",
      toName: "Umbrella",
      status: "sent",
      items: [{ id: crypto.randomUUID(), description: "Work", quantity: 1, rate: 800 }],
    })
    const { user } = await renderApp("/invoices")
    await user.click(screen.getByRole("link", { name: "View INV-0003" }))
    const payments = await screen.findByRole("region", { name: "Payments" })
    await user.type(within(payments).getByRole("spinbutton", { name: "Payment amount" }), "300")
    await user.click(within(payments).getByRole("button", { name: "Add payment" }))
    await screen.findAllByText("Payment recorded")

    await user.click(screen.getByRole("link", { name: /Invoices/ }))
    const row = within(screen.getByRole("table"))
      .getAllByRole("row")
      .find((entry) => entry.textContent?.includes("INV-0003")) as HTMLTableRowElement
    expect(row.querySelector('[data-status="partial"]')?.textContent).toBe("Partly paid")
    expect(row.cells[5].textContent).toContain("$500.00")
    expect(row.cells[5].textContent).toContain("$800.00")
  })
})