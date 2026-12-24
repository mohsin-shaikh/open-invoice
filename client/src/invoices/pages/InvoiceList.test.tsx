import { screen, waitFor, within } from "@testing-library/react"
import { describe, expect, test, vi } from "vitest"
import { renderApp, savedInvoices, seed } from "../../test/app"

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

  test("moves invoices through the lifecycle: draft, sent, paid, unpay", async () => {
    await seed(
      { number: "INV-0001", toName: "Globex", status: "draft" },
      { number: "INV-0002", toName: "Initech", status: "sent" },
      { number: "INV-0003", toName: "Umbrella", status: "paid" },
    )
    const { user } = await renderApp()

    const rowFor = (number: string) =>
      [...screen.getByRole("table").querySelectorAll("tbody tr")].find((row) =>
        row.textContent?.includes(number),
      ) as HTMLTableRowElement
    const pill = (number: string) => rowFor(number).querySelector(".status-pill")?.textContent

    // Draft offers Mark sent and Mark paid; sent keeps Mark paid; paid offers Unpay.
    expect(within(rowFor("INV-0001")).queryByRole("button", { name: "Mark sent INV-0001" })).toBeTruthy()
    expect(pill("INV-0002")).toBe("Sent")
    expect(within(rowFor("INV-0002")).queryByRole("button", { name: /Mark sent/ })).toBeNull()
    expect(within(rowFor("INV-0003")).getByRole("button", { name: "Unpay INV-0003" })).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "Mark sent INV-0001" }))
    expect((await screen.findAllByText("Invoice marked sent")).length).toBeGreaterThan(0)
    expect(pill("INV-0001")).toBe("Sent")

    await user.click(screen.getByRole("button", { name: "Unpay INV-0003" }))
    await waitFor(() => expect(pill("INV-0003")).toBe("Sent"))

    await user.click(screen.getByRole("button", { name: "Mark paid INV-0001" }))
    await waitFor(() => expect(pill("INV-0001")).toBe("Paid"))
  })

  test("copies an invoice into a new draft", async () => {
    await seed(
      {
        number: "INV-0001",
        toName: "Globex",
        toEmail: "ap@globex.example",
        currency: "EUR",
        status: "sent",
        items: [
          { id: crypto.randomUUID(), description: "Design", quantity: 2, rate: 100 },
          { id: crypto.randomUUID(), description: "Build", quantity: 1, rate: 500 },
        ],
        taxRate: 0.2,
        discount: 20,
        notes: "Net 30",
      },
      { number: "INV-0002", toName: "Initech", status: "draft" },
    )
    const { user } = await renderApp()

    await user.click(screen.getByRole("link", { name: "Copy INV-0001" }))

    expect(await screen.findByRole("heading", { level: 2, name: "Copy invoice INV-0001" })).toBeTruthy()
    expect((screen.getByRole("textbox", { name: "Invoice number" }) as HTMLInputElement).value).toBe("INV-0003")

    await user.click(screen.getByRole("button", { name: "Create copy" }))
    expect(await screen.findByText("Invoice copied")).toBeTruthy()

    const saved = await savedInvoices()
    expect(saved.map((invoice) => invoice.number).sort()).toEqual(["INV-0001", "INV-0002", "INV-0003"])
    const copy = saved.find((invoice) => invoice.number === "INV-0003")!
    expect(copy.status).toBe("draft")
    expect(copy.toName).toBe("Globex")
    expect(copy.currency).toBe("EUR")
    expect(copy.notes).toBe("Net 30")
    expect(copy.items.map((item) => item.description)).toEqual(["Design", "Build"])
  })

  test("exports the invoices on screen as CSV", async () => {
    await seed(
      { number: "INV-0001", toName: "Globex", status: "paid" },
      { number: "INV-0002", toName: 'Initech, "LLC"', status: "sent" },
    )
    const { user } = await renderApp()

    const clicks: string[] = []
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicks.push(this.download)
      })
    const blobs: Blob[] = []
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockImplementation((blob) => {
        blobs.push(blob as Blob)
        return "blob:test"
      })

    const read = async (blob: Blob) =>
      new TextDecoder().decode(await blob.arrayBuffer()).replace(/^\uFEFF/, "")

    try {
      await user.click(screen.getByRole("button", { name: "Export CSV" }))
      expect(await screen.findByText("CSV exported")).toBeTruthy()
      expect(clicks).toEqual([`invoices-${new Date().toLocaleDateString("en-CA")}.csv`])
      const text = await read(blobs[0])
      expect(text).toMatch(/^Number,Status,Client name/)
      expect(text).toContain("INV-0001,paid,Globex")
      expect(text).toContain('"Initech, ""LLC"""')

      // The filter narrows the export: only Sent invoices are written.
      await user.click(
        within(screen.getByRole("radiogroup", { name: "Filter by status" })).getByRole("radio", {
          name: "Sent",
        }),
      )
      await user.click(screen.getByRole("button", { name: "Export CSV" }))
      const filtered = await read(blobs[1])
      expect(filtered).toContain("INV-0002")
      expect(filtered).not.toContain("INV-0001")
    } finally {
      click.mockRestore()
      createObjectURL.mockRestore()
    }
  })
})