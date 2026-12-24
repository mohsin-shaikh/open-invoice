import { screen, within } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { renderApp, seed } from "../../test/app"

describe("invoice view", () => {
  test("shows the invoice as a clean printable page", async () => {
    await seed({
      number: "INV-0007",
      fromName: "Studio North",
      toName: "Globex",
      toEmail: "ap@globex.example",
      status: "sent",
      currency: "EUR",
      items: [
        { id: crypto.randomUUID(), description: "Design", quantity: 2, rate: 100 },
        { id: crypto.randomUUID(), description: "Build", quantity: 1, rate: 500 },
      ],
      taxRate: 0.2,
      notes: "Wire to account 123.",
    })
    const { user } = await renderApp()

    await user.click(screen.getByRole("link", { name: "View INV-0007" }))

    expect(await screen.findByRole("heading", { level: 2, name: "Invoice INV-0007" })).toBeTruthy()
    const paper = screen.getByRole("article", { name: "Invoice preview" })
    expect(paper.textContent).toContain("Studio North")
    expect(paper.textContent).toContain("Globex")
    expect(paper.textContent).toContain("Design")
    expect(paper.textContent).toContain("Wire to account 123.")
    expect(within(paper).getByTestId("total").textContent).toBeTruthy()

    // Print uses window.print; stub it to prove the button is wired.
    const print = vi.spyOn(window, "print").mockImplementation(() => {})
    try {
      await user.click(screen.getByRole("button", { name: "Print / Save as PDF" }))
      expect(print).toHaveBeenCalledTimes(1)
    } finally {
      print.mockRestore()
    }

    expect(screen.getByRole("link", { name: /Edit/ }).getAttribute("href")).toContain("/invoices/")
  })

  test("a missing invoice gets a way back", async () => {
    await seed({ number: "INV-0001" })
    const { user } = await renderApp("/invoices/does-not-exist/view")
    expect(await screen.findByRole("heading", { level: 2, name: "Invoice not found" })).toBeTruthy()
    await user.click(screen.getByRole("link", { name: "Back to invoices" }))
    expect(await screen.findByRole("heading", { level: 2, name: "Invoices" })).toBeTruthy()
  })
})