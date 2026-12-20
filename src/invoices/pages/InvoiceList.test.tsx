import { screen, within } from "@testing-library/react"
import { describe, expect, test } from "vitest"
import { renderApp, seed } from "../../test/app"

const numbers = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[0].textContent)

describe("invoice list", () => {
  test("lists invoices and searches by number, client or status", async () => {
    await seed(
      { number: "INV-0001", toName: "Globex Corporation", toEmail: "accounts@globex.example", status: "paid" },
      { number: "INV-0002", toName: "Initech LLC", toEmail: "ap@initech.example", status: "sent" },
      { number: "INV-0003", toName: "Umbrella Health", toEmail: "finance@umbrella.example", status: "draft" },
    )
    const { user } = await renderApp()

    expect([...numbers()].sort()).toEqual(["INV-0001", "INV-0002", "INV-0003"])

    await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "umbrella")
    expect(numbers()).toEqual(["INV-0003"])

    await user.clear(screen.getByRole("searchbox", { name: "Search invoices" }))
    await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "initech.example")
    expect(numbers()).toEqual(["INV-0002"])

    await user.clear(screen.getByRole("searchbox", { name: "Search invoices" }))
    await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "paid")
    expect(numbers()).toEqual(["INV-0001"])

    await user.type(screen.getByRole("searchbox", { name: "Search invoices" }), "zzz")
    expect(screen.getByText("No invoice matches “paidzzz”.").textContent).toBeTruthy()
    expect(screen.queryByRole("table")).toBeNull()
  })

  test("filters by status and flags overdue invoices", async () => {
    const overdueDate = new Date(Date.now() - 5 * 86_400_000).toISOString().slice(0, 10)
    await seed(
      { number: "INV-0001", toName: "Globex", status: "paid" },
      { number: "INV-0002", toName: "Initech", status: "sent", dueDate: overdueDate },
      { number: "INV-0003", toName: "Umbrella", status: "draft" },
    )
    const { user } = await renderApp()

    const control = screen.getByRole("radiogroup", { name: "Filter by status" })
    await user.click(within(control).getByRole("radio", { name: "Paid" }))
    expect(numbers()).toEqual(["INV-0001"])

    await user.click(within(control).getByRole("radio", { name: "Sent" }))
    const table = screen.getByRole("table")
    const row = within(table).getAllByRole("row")[1] as HTMLTableRowElement
    expect(row.cells[0].textContent).toBe("INV-0002")
    expect(row.querySelector(".status-pill")?.getAttribute("data-status")).toBe("overdue")
    expect(row.textContent).toContain("Overdue")

    await user.click(within(control).getByRole("radio", { name: "All" }))
    expect(numbers().sort()).toEqual(["INV-0001", "INV-0002", "INV-0003"])
  })
})