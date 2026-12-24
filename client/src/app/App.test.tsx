import { render, screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { describe, expect, test } from "vitest"
import App from "./App"
import { blankInvoice } from "../invoices/invoice"
import { renderApp, savedInvoices, seed } from "../test/app"
import { disk } from "../test/disk"

let approve = false
const agent = createAgent({ allow: (step) => !step.confirm || approve })

const fieldLabels = [
  "Invoice number",
  "Currency",
  "Issue date",
  "Due date",
  "Business name",
  "Your email",
  "Your address",
  "Client name",
  "Client email",
  "Client address",
  "Item 1 description",
  "Item 1 quantity",
  "Item 1 rate",
  "Discount",
  "Tax rate",
  "Notes",
  "Status",
]

const total = () => screen.getByTestId("total").textContent
const field = (name: string) => screen.getByRole<HTMLInputElement>("textbox", { name })
const heading = () => document.querySelector("main .page-head h2, main .empty h2")?.textContent
const rows = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .slice(0, 6)
        .map((cell) => cell.textContent),
    )

function named(entries: ReturnType<typeof agent.snapshot>) {
  const shown = entries.filter(
    (entry) => !entry.offPage && entry.component !== "more" && entry.component !== "closed",
  )
  for (const entry of shown) {
    expect(entry.label, `${entry.component} ${entry.ref} has no name`).toBeTruthy()
  }
  return shown.map((entry) => entry.label)
}

describe("invoice list", () => {
  test("a new database starts with an empty list", async () => {
    await renderApp()
    expect(window.location.pathname).toBe("/invoices")
    expect(heading()).toBe("Invoices")
    expect(screen.getByText("No invoices in invoices.db yet.")).toBeTruthy()
  })

  test("lists every invoice, newest first, with its total", async () => {
    await seed(
      {
        number: "INV-0001",
        toName: "Globex",
        issueDate: "2026-12-01",
        items: [{ id: "a", description: "Design", quantity: 3, rate: 100 }],
      },
      {
        number: "INV-0002",
        currency: "EUR",
        taxRate: 0.1,
        items: [{ id: "b", description: "Hosting", quantity: 1, rate: 50 }],
      },
    )
    await renderApp()

    expect(rows().map((row) => [row[0], row[1], row[4], row[5]])).toEqual([
      ["INV-0002", "No client yet", "Draft", "€55.00"],
      ["INV-0001", "Globex", "Draft", "$300.00"],
    ])
    const labels = named(agent.snapshot())
    for (const label of ["New invoice", "Edit INV-0001", "Delete INV-0001", "Mark paid INV-0001", "Theme"]) {
      expect(labels, `${label} is missing from the snapshot`).toContain(label)
    }
  })

  test("marks an invoice paid from the list, and drops it from coming due", async () => {
    await seed({
      number: "INV-0001",
      toName: "Globex",
      dueDate: "2027-01-19",
      items: [{ id: "a", description: "Design", quantity: 1, rate: 100 }],
    })
    const { user } = await renderApp()
    await user.click(screen.getByRole("button", { name: "Mark paid INV-0001" }))
    expect(await screen.findByText("Invoice marked paid")).toBeTruthy()
    expect(rows()[0][4]).toBe("Paid")
    expect(screen.queryByRole("button", { name: "Mark paid INV-0001" })).toBeNull()
    await waitFor(async () => expect((await savedInvoices())[0].status).toBe("paid"))
  })

  test("Delete asks first, and Keep it keeps the invoice", async () => {
    await seed({ number: "INV-0001", toName: "Globex" }, { number: "INV-0002", toName: "Initech" })
    const { user } = await renderApp()

    const trigger = screen.getByRole("button", { name: "Delete INV-0002" })
    await user.click(trigger)
    const dialog = await screen.findByRole("alertdialog", { name: "Delete invoice INV-0002?" })
    await user.click(within(dialog).getByRole("button", { name: "Keep it" }))
    expect(rows()).toHaveLength(2)
    expect(document.activeElement).toBe(trigger)

    await user.click(trigger)
    await user.click(await screen.findByRole("button", { name: "Delete" }))
    expect(rows().map((row) => row[0])).toEqual(["INV-0001"])
    expect(await screen.findByText("Invoice deleted")).toBeTruthy()
    await waitFor(async () =>
      expect((await savedInvoices()).map((invoice) => invoice.number)).toEqual(["INV-0001"]),
    )
  })

  test("an agent needs a person to delete an invoice", async () => {
    await seed({ number: "INV-0001", toName: "Globex" })
    await renderApp()
    const remove = { steps: [{ ref: "Delete INV-0001", action: "press", args: ["Delete"] }] }

    approve = false
    expect((await agent.act(remove)).ok).toBe(false)
    expect(rows()).toHaveLength(1)

    approve = true
    expect((await agent.act(remove)).ok).toBe(true)
    approve = false
    expect(screen.getByText("No invoices in invoices.db yet.")).toBeTruthy()
  })
})

describe("create page", () => {
  test("an agent can find and fill every field, then create the invoice", async () => {
    const { user } = await renderApp()
    await user.click(screen.getByRole("link", { name: "New invoice" }))
    expect(window.location.pathname).toBe("/invoices/new")

    const labels = named(agent.snapshot())
    for (const label of [
      ...fieldLabels,
      "Add line item",
      "Remove item 1",
      "Create invoice",
      "Cancel",
    ]) {
      expect(labels, `${label} is missing from the snapshot`).toContain(label)
    }

    const result = await agent.act({
      steps: [
        { ref: "Invoice number", action: "setValue", args: ["INV-0042"] },
        { ref: "Currency", action: "setValue", args: ["Euro (EUR)"] },
        { ref: "Issue date", action: "setValue", args: ["2026-12-01"] },
        { ref: "Due date", action: "setValue", args: ["2026-12-31"] },
        { ref: "Business name", action: "setValue", args: ["Acme Studio"] },
        { ref: "Your email", action: "setValue", args: ["billing@acme.test"] },
        { ref: "Your address", action: "setValue", args: ["1 Main St"] },
        { ref: "Client name", action: "setValue", args: ["Globex"] },
        { ref: "Client email", action: "setValue", args: ["ap@globex.test"] },
        { ref: "Client address", action: "setValue", args: ["9 Side Rd"] },
        { ref: "Item 1 description", action: "setValue", args: ["Design work"] },
        { ref: "Item 1 quantity", action: "setValue", args: [3] },
        { ref: "Item 1 rate", action: "setValue", args: [100] },
        { ref: "Discount", action: "setValue", args: [50] },
        { ref: "Tax rate", action: "setValue", args: [0.1] },
        { ref: "Notes", action: "setValue", args: ["Thanks!"] },
        { ref: "Status", action: "setValue", args: ["Sent"] },
      ],
    })
    expect(result.ok, result.error?.message).toBe(true)

    const preview = within(screen.getByRole("article", { name: "Invoice preview" }))
    expect(preview.getByText("Acme Studio")).toBeTruthy()
    expect(total()).toBe("€275.00")

    const created = await agent.act({ steps: [{ ref: "Create invoice", action: "press" }] })
    expect(created.ok, created.error?.message).toBe(true)
    await waitFor(() => expect(window.location.pathname).toBe("/invoices"))
    expect(rows()).toEqual([
      ["INV-0042", "Globex", expect.any(String), expect.any(String), "Sent", "€275.00"],
    ])

    const [saved] = await savedInvoices()
    expect(saved).toMatchObject({
      number: "INV-0042",
      currency: "EUR",
      status: "sent",
      taxRate: 0.1,
      notes: "Thanks!",
    })
    expect(saved.items).toMatchObject([{ description: "Design work", quantity: 3, rate: 100 }])
  })

  test("counts up and keeps your business details", async () => {
    await seed({ number: "INV-0007", fromName: "Acme Studio", toName: "Globex", currency: "GBP" })
    await renderApp("/invoices/new")

    expect(field("Invoice number").value).toBe("INV-0008")
    expect(field("Business name").value).toBe("Acme Studio")
    expect(field("Client name").value).toBe("")
    expect(screen.getByRole("combobox", { name: "Currency" }).textContent).toContain("GBP")
  })

  test("adds and removes line items, and keeps the last one", async () => {
    const { user } = await renderApp("/invoices/new")

    const removeFirst = screen.getByRole("button", { name: "Remove item 1" })
    expect(removeFirst).toHaveProperty("disabled", true)

    await user.click(screen.getByRole("button", { name: "Add line item" }))
    expect(field("Item 2 description")).toBeTruthy()
    expect(removeFirst).toHaveProperty("disabled", false)

    await user.type(field("Item 2 description"), "Hosting")
    await user.click(screen.getByRole("button", { name: "Remove item 1" }))
    expect(screen.queryByRole("textbox", { name: "Item 2 description" })).toBeNull()
    expect(field("Item 1 description").value).toBe("Hosting")
  })

  test("typing updates the line amount and total", async () => {
    const { user } = await renderApp("/invoices/new")

    const quantity = field("Item 1 quantity")
    const rate = field("Item 1 rate")
    await user.clear(quantity)
    await user.type(quantity, "2{Enter}")
    await user.clear(rate)
    await user.type(rate, "40{Enter}")
    expect(total()).toBe("$80.00")
  })

  test("refuses a number another invoice already uses", async () => {
    await seed({ number: "INV-0001" })
    const { user } = await renderApp("/invoices/new")
    await user.clear(field("Invoice number"))
    await user.type(field("Invoice number"), "INV-0001")
    await user.click(screen.getByRole("button", { name: "Create invoice" }))

    expect(await screen.findByText("INV-0001 is already used")).toBeTruthy()
    expect(window.location.pathname).toBe("/invoices/new")
    expect(await savedInvoices()).toHaveLength(1)
  })

  test("Cancel with no changes goes straight back to the list", async () => {
    const { user } = await renderApp("/invoices/new")
    await user.click(screen.getByRole("link", { name: "Cancel" }))
    expect(heading()).toBe("Invoices")
  })
})

describe("edit page", () => {
  test("saves changes to an invoice", async () => {
    await seed({ number: "INV-0001", toName: "Globex" })
    const { user } = await renderApp()
    await user.click(screen.getByRole("link", { name: "Edit INV-0001" }))
    expect(heading()).toBe("Edit INV-0001")

    const save = screen.getByRole("button", { name: "Save changes" })
    expect(save).toHaveProperty("disabled", true)
    await user.clear(field("Client name"))
    await user.type(field("Client name"), "Initech")
    expect(save).toHaveProperty("disabled", false)
    await user.click(save)

    expect(await screen.findByText("Changes saved")).toBeTruthy()
    expect(save).toHaveProperty("disabled", true)
    expect((await savedInvoices())[0].toName).toBe("Initech")

    await user.click(screen.getByRole("link", { name: "Back to invoices" }))
    expect(rows()[0][1]).toBe("Initech")
  })

  test("asks before leaving with unsaved changes", async () => {
    await seed({ number: "INV-0001", toName: "Globex" })
    const { user } = await renderApp()
    await user.click(screen.getByRole("link", { name: "Edit INV-0001" }))
    await user.type(field("Client name"), " Corp")

    await user.click(screen.getByRole("link", { name: "Back to invoices" }))
    await user.click(await screen.findByRole("button", { name: "Stay" }))
    expect(field("Client name").value).toBe("Globex Corp")

    await user.click(screen.getByRole("link", { name: "Back to invoices" }))
    await user.click(await screen.findByRole("button", { name: "Leave" }))
    expect(heading()).toBe("Invoices")
    expect(rows()[0][1]).toBe("Globex")
  })

  test("deletes the invoice and goes back to the list", async () => {
    const [invoice] = await seed({ number: "INV-0001" }, { number: "INV-0002" })
    const { user } = await renderApp(`/invoices/${invoice.id}`)

    await user.click(screen.getByRole("button", { name: "Delete invoice" }))
    await user.click(await screen.findByRole("button", { name: "Delete" }))
    await waitFor(() => expect(heading()).toBe("Invoices"))
    expect(rows().map((row) => row[0])).toEqual(["INV-0002"])
  })

  test("says so when the invoice doesn't exist", async () => {
    await seed({ number: "INV-0001" })
    await renderApp("/invoices/nope")
    expect(heading()).toBe("Invoice not found")
  })

  test("a reload reopens the file on the same page", async () => {
    const [invoice] = await seed({ number: "INV-0001", toName: "Umbrella" })
    const { unmount } = await renderApp(`/invoices/${invoice.id}`)
    unmount()

    render(<App />)
    expect(
      (await screen.findByRole<HTMLInputElement>("textbox", { name: "Client name" })).value,
    ).toBe("Umbrella")
    expect(heading()).toBe("Edit INV-0001")
  })
})

describe("files", () => {
  test("moves the draft from browser storage into a new database", async () => {
    localStorage.setItem(
      "invoice-builder:draft",
      JSON.stringify({
        ...blankInvoice({ number: "INV-0300", toName: "Old draft" }),
        id: undefined,
      }),
    )
    await renderApp()

    expect(rows()[0].slice(0, 2)).toEqual(["INV-0300", "Old draft"])
    expect(localStorage.getItem("invoice-builder:draft")).toBeNull()
    expect((await savedInvoices())[0].toName).toBe("Old draft")
  })

  test("says so when a file isn't an invoice database", async () => {
    disk.put(new TextEncoder().encode("hello"))
    render(<App />)

    expect(await screen.findByText("Couldn't reopen your database")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Open database…" })).toBeTruthy()
  })
})
