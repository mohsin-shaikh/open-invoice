import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import type { Database } from "sql.js"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { renderRoutes } from "../../core/test-utils"
import { saveDraft, newInvoice, listDocuments } from "../../db/repos/documents"
import { archiveParty } from "../../db/repos/parties"
import {
  listSchedules,
  newSchedule,
  saveSchedule,
  type ScheduleInput,
} from "../../db/repos/schedules"
import { setModule } from "../../db/repos/settings"
import { recurring } from "."

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 2, 15, 12))
})

afterEach(() => {
  toast.dismiss()
  vi.useRealTimers()
})

type View = Awaited<ReturnType<typeof open>>

async function open(path: string, seed?: (db: Database, set: Awaited<Seeded>) => void) {
  const view = await renderRoutes(recurring.routes, "recurring")
  await view.store.write((db) => {
    setModule(db, "recurring", true)
    seed?.(db, view)
  })
  await act(() => view.router.navigate(`/next/${path}`))
  return view
}

type Seeded = ReturnType<typeof renderRoutes>

const input = (db: Database, set: Awaited<Seeded>, values: Partial<ScheduleInput> = {}) => ({
  ...newSchedule(db, { party_id: set.client, today: "2026-03-15" }),
  name: "Retainer",
  lines: [{ id: crypto.randomUUID(), name: "Support", quantity: "1", unit_price: "100" }],
  ...values,
})

const stored = (view: View) => view.store.write((db) => listSchedules(db))
const text = (name: string | RegExp) => screen.getByRole<HTMLInputElement>("textbox", { name })
const button = (name: string | RegExp) => screen.getByRole("button", { name })
// A line has a "Name" too; the schedule's own comes first.
const nameField = () => screen.getAllByRole<HTMLInputElement>("textbox", { name: "Name" })[0]
const form = () => screen.findByRole("form", { name: "Recurring invoice" })

async function retype(view: View, name: string, value: string) {
  await view.user.clear(text(name))
  if (value) await view.user.type(text(name), value)
}

async function typeDate(view: View, label: string, value: string) {
  const [year, month, day] = value.split("-")
  const group = screen.getByRole("group", { name: label })
  await view.user.click(within(group).getAllByRole("spinbutton")[0])
  await view.user.keyboard(`${month}${day}${year}`)
}

test("an empty list says what recurring invoices are for", async () => {
  await open("recurring")
  await screen.findByRole("heading", { level: 2, name: "No recurring invoices yet" })
  expect(screen.getAllByRole("link", { name: "New recurring invoice" })).not.toHaveLength(0)
})

test("lists how often, the next date and the amount, with filters by state", async () => {
  const view = await open("recurring", (db, set) => {
    saveSchedule(db, input(db, set, { start_date: "2026-04-01", interval_count: 2, frequency: "weekly" }), "2026-03-15")
  })
  const row = (await screen.findByRole("link", { name: "Retainer" })).closest("tr")!
  expect(row.textContent).toContain("Every 2 weeks")
  expect(row.textContent).toContain("Apr 1, 2026")
  expect(row.textContent).toContain("$100.00")
  expect(row.textContent).toContain("Active")

  await view.user.click(button("Actions for Retainer"))
  await view.user.click(await screen.findByRole("menuitem", { name: "Pause" }))
  await screen.findByText("Paused Retainer")
  await waitFor(() => expect(row.textContent).toContain("Paused"))
  await view.user.click(screen.getByRole("radio", { name: "Active" }))
  expect(screen.queryByRole("link", { name: "Retainer" })).toBeNull()
})

test("saves only when asked, naming it after the client, and says what it will create", async () => {
  const view = await open("recurring/new", () => {})
  await form()
  await view.user.click(screen.getByRole("combobox", { name: "Client" }))
  await view.user.click(await screen.findByRole("option", { name: /Globex/ }))
  await typeDate(view, "Start date", "2026-01-31")
  await screen.findByText("Saving creates 2 drafts right away")
  expect(screen.getByText(/for Jan 31, 2026 and Feb 28, 2026\./)).toBeTruthy()
  expect(screen.getByText(/Then: Mar 31, 2026, Apr 30, 2026, and May 31, 2026\./)).toBeTruthy()
  await view.user.type(nameField(), "  ")
  await view.user.type(text("Unit price"), "50")
  await view.user.type(within(screen.getByRole("group", { name: "Line 1" })).getByRole("textbox", { name: "Name" }), "Hosting")
  expect(await stored(view)).toHaveLength(0)

  await view.user.dblClick(button("Save"))
  await screen.findByText("Saved Globex")
  expect(await stored(view)).toMatchObject([{ name: "Globex", start_date: "2026-01-31" }])
  expect(view.router.state.location.pathname).toMatch(/^\/next\/recurring\/[\w-]{36}$/)
  await screen.findByRole("heading", { level: 1, name: "Globex" })
})

test("problems show beside their fields and the first is focused", async () => {
  const view = await open("recurring/new")
  await form()
  await retype(view, "Repeat every", "0")
  await view.user.click(button("Save"))
  await screen.findByText("Choose a client.")
  expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Client" }))
  expect(screen.getByText("The number to repeat every must be a whole number from 1 to 99.")).toBeTruthy()
  expect(screen.getByText("Line 1 name is required")).toBeTruthy()
  expect(screen.getByText("Line 1 unit price is required")).toBeTruthy()

  await view.user.click(screen.getByRole("combobox", { name: "Client" }))
  await view.user.click(await screen.findByRole("option", { name: /Globex/ }))
  await view.user.click(button("Save"))
  await waitFor(() => expect(document.activeElement).toBe(text("Repeat every")))
  expect(await stored(view)).toHaveLength(0)
})

test("leaving with unsaved changes asks first", async () => {
  const view = await open("recurring/new")
  await form()
  await view.user.type(nameField(), "Half done")
  await view.user.click(button("Cancel"))
  await screen.findByRole("alertdialog", { name: "Leave without saving?" })
})

test("an existing schedule says changes are for later drafts, and saves them", async () => {
  let id = ""
  const view = await open("recurring", (db, set) => {
    id = saveSchedule(db, input(db, set, { start_date: "2026-04-01" }), "2026-03-15")
  })
  await act(() => view.router.navigate(`/next/recurring/${id}/edit`))
  await form()
  expect(screen.getByText("Changes affect only drafts created from now on.")).toBeTruthy()
  await retype(view, "Payment terms (days)", "7")
  await view.user.click(button("Save"))
  await screen.findByText("Saved Retainer")
  await screen.findByText("7 days")
})

test("starting from an invoice copies it, monthly from the next month", async () => {
  let invoice = ""
  const view = await open("recurring", (db, set) => {
    const draft = newInvoice(db, { party_id: set.client, today: "2026-03-10" })
    draft.lines[0] = { ...draft.lines[0], name: "Care plan", unit_price: "80" }
    invoice = saveDraft(db, draft)
  })
  await act(() => view.router.navigate(`/next/recurring/new?invoice=${invoice}`))
  await form()
  const line = screen.getByRole("group", { name: "Line 1" })
  expect(within(line).getByRole<HTMLInputElement>("textbox", { name: "Name" }).value).toBe("Care plan")
  await screen.findByText(/Next dates: Apr 10, 2026/)
  await view.user.click(button("Save"))
  await screen.findByText("Saved Globex")
  expect(await view.store.write((db) => listDocuments(db))).toHaveLength(1)
})

test("an archived client's schedule says it waits, and ?client= starts one for them", async () => {
  let client = ""
  const view = await open("recurring", (_, set) => {
    client = set.client
  })
  await view.store.write((db) => archiveParty(db, client, "test", true))
  await act(() => view.router.navigate(`/next/recurring/new?client=${client}`))
  await form()
  await screen.findByText(/Its client is archived/)
  expect(screen.queryByText(/right away/)).toBeNull()
})

test("its page pauses, resumes, archives and restores", async () => {
  let id = ""
  const view = await open("recurring", (db, set) => {
    id = saveSchedule(db, input(db, set, { start_date: "2026-03-20" }), "2026-03-15")
  })
  await act(() => view.router.navigate(`/next/recurring/${id}`))
  await screen.findByRole("heading", { level: 1, name: "Retainer" })
  expect(screen.getByRole("region", { name: "Next dates" }).textContent).toContain("Mar 20, 2026")

  const pause = button("Pause")
  await view.user.click(pause)
  await screen.findByText(/Paused, so no drafts are made/)
  expect(pause.textContent).toBe("Resume")
  expect(document.activeElement).toBe(pause)

  vi.setSystemTime(new Date(2026, 3, 25, 12))
  await view.user.click(pause)
  await screen.findByText("Resumed Retainer. Next date: May 20, 2026")

  await view.user.click(button("Archive"))
  await screen.findByText(/Archived, so no drafts are made/)
  await view.user.click(button("Undo"))
  await screen.findByText(/A draft is made on each date/)
  expect(await stored(view)).toMatchObject([{ state: "active", next_date: "2026-05-20" }])
})
