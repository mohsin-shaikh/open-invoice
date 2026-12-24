import { screen, within } from "@testing-library/react"
import initSqlJs from "sql.js"
import { beforeAll, beforeEach, describe, expect, test } from "vitest"
import { openInvoiceDb, putRecurring } from "../../storage/db"
import { renderApp, savedInvoices, seed } from "../../test/app"
import { blankRecurring } from "../recurring"
import type { Invoice } from "../invoice"

let SQL: Awaited<ReturnType<typeof initSqlJs>>
beforeAll(async () => {
  SQL = await initSqlJs()
})

import { disk } from "../../test/disk"

async function seedSchedule(
  template: Invoice,
  start: Parameters<typeof blankRecurring>[1],
  nextDate: string,
) {
  const db = openInvoiceDb(SQL, disk.bytes!)
  putRecurring(db, { ...blankRecurring(template, start), nextDate })
  disk.put(db.export())
}

const recurringTable = () =>
  within(screen.getByRole("table"))
    .getAllByRole("row")
    .slice(1)
    .map((row) => row.textContent)

describe("recurring invoices page", () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test("creates a schedule from an invoice and shows it in the table", async () => {
    await seed({ number: "INV-0001", toName: "Globex", items: [{ id: "a", description: "Work", quantity: 1, rate: 1000 }] })
    const { user } = await renderApp("/invoices/recurring")
    expect(screen.getByText(/No schedules yet/)).toBeTruthy()

    await user.click(screen.getByRole("button", { name: "New schedule" }))
    const form = screen.getByRole("region", { name: "New schedule" })
    await user.click(within(form).getByRole("combobox", { name: /Repeat invoice/i }))
    await user.click(await screen.findByRole("option", { name: /INV-0001/ }))
    const dates = within(form).getByRole("group", { name: "First occurrence" })
    await user.type(within(dates).getAllByRole("spinbutton")[0], "01")
    await user.type(within(dates).getAllByRole("spinbutton")[1], "02")
    await user.type(within(dates).getAllByRole("spinbutton")[2], "2027")
    await user.click(within(form).getByRole("button", { name: "Add schedule" }))

    await screen.findByText("Schedule added")
    expect(recurringTable()[0]).toContain("INV-0001")
    expect(recurringTable()[0]).toContain("Globex")
    expect(recurringTable()[0]).toContain("Every monthly")
    // Next occurrence rolled past today, since January 1 was already here.
    expect(recurringTable()[0]).not.toContain("Never 2027")
  })

  test("generates a draft for a schedule due today and advances the schedule", async () => {
    const [template] = await seed({
      number: "INV-0005",
      toName: "Initech",
      items: [{ id: "a", description: "Retainer", quantity: 1, rate: 500 }],
    })
    await seedSchedule(template, "monthly", "2020-01-01")
    const { user } = await renderApp("/invoices/recurring")

    const due = await screen.findByRole("region", { name: "Due now" })
    expect(due.textContent).toContain("Initech")
    expect(due.textContent).toContain("$500.00")
    await user.click(within(due).getByRole("button", { name: "Create draft" }))

    await screen.findByText("Invoice created")
    // The draft exists in the saved file with the next free number.
    const saved = await savedInvoices()
    expect(saved.map((entry) => entry.number)).toContain("INV-0006")
    expect(saved.find((entry) => entry.number === "INV-0006")?.status).toBe("draft")
    const row = recurringTable()[0]
    expect(row).toContain("Every monthly")
    expect(row).not.toContain("2020")
  })

  test("deletes a schedule from the edit section", async () => {
    const [template] = await seed({
      number: "INV-0007",
      toName: "Umbrella",
      items: [{ id: "a", description: "Work", quantity: 1, rate: 100 }],
    })
    await seedSchedule(template, "weekly", "2027-06-01")
    const { user } = await renderApp("/invoices/recurring")

    await user.click(screen.getByRole("button", { name: "Edit" }))
    await user.click(screen.getByRole("button", { name: "Delete schedule" }))
    await screen.findByText("Schedule deleted")
    expect(screen.getByText(/No schedules yet/)).toBeTruthy()
  })
})