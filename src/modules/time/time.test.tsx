import { act, screen, waitFor, within } from "@testing-library/react"
import { createAgent } from "@ui-sdk/react/agent"
import { toast } from "@ui-sdk/react/toast"
import type { Database } from "sql.js"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { renderRoutes } from "../../core/test-utils"
import { newInvoice, saveDraft } from "../../db/repos/documents"
import { billWork } from "../../db/repos/billing"
import { saveProject } from "../../db/repos/projects"
import { setModule } from "../../db/repos/settings"
import { findRecords } from "../../next/findRecords"
import { saveTime, timeQuery, type TimeInput } from "../../db/repos/time"
import { time } from "."

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  // A Tuesday.
  vi.setSystemTime(new Date(2026, 11, 22, 12))
})

afterEach(() => {
  toast.dismiss()
  vi.useRealTimers()
})

const agent = createAgent()

type Set = Awaited<ReturnType<typeof renderRoutes>>

async function open(path: string, seed?: (db: Database, project: string, set: Set) => void) {
  const view = await renderRoutes(time.routes, "time")
  let project = ""
  await view.store.write((db) => {
    setModule(db, "time", true)
    project = saveProject(db, {
      party_id: view.client,
      name: "Website",
      hourly_rate: "100",
      currency: null,
      notes: null,
    })
    seed?.(db, project, view)
  })
  await act(() => view.router.navigate(`/next/${path.replace(":project", project)}`))
  return { ...view, project }
}

const entry = (db: Database, project_id: string, values: Partial<TimeInput> = {}) =>
  saveTime(db, {
    project_id,
    entry_date: "2026-12-22",
    minutes: 90,
    description: "Design",
    hourly_rate: null,
    is_billable: true,
    ...values,
  })

const stored = (view: Set) => view.store.query(timeQuery())
const text = (name: string | RegExp, within_: HTMLElement = document.body) =>
  within(within_).getByRole<HTMLInputElement>("textbox", { name })
const quickAdd = () => screen.findByRole("form", { name: "Add time" })

async function menu(view: Set, label: RegExp, item: string) {
  await view.user.click(await screen.findByRole("button", { name: label }))
  await view.user.click(await screen.findByRole("menuitem", { name: item }))
}

test("quick add keeps the date and project, returns to the duration and totals the day", async () => {
  const view = await open("time")
  const form = await quickAdd()
  await view.user.type(text("Duration", form), "90m")
  expect(within(form).getByText("That's 1:30.")).toBeTruthy()
  await view.user.type(text("Note", form), "First")
  await view.user.dblClick(within(form).getByRole("button", { name: "Add time" }))
  await screen.findByText("Added 1:30")
  await waitFor(() => expect(document.activeElement).toBe(text("Duration", form)))
  expect(text("Duration", form).value).toBe("")
  expect(text("Note", form).value).toBe("")
  expect(await stored(view)).toHaveLength(1)

  await view.user.keyboard("1.5{Enter}")
  await waitFor(async () => expect(await stored(view)).toHaveLength(2))
  const day = await screen.findByRole("region", { name: "Tue, Dec 22, 2026" })
  await waitFor(() => expect(day.textContent).toContain("Total 3:00"))
  expect(screen.getByText("This week:").textContent).toBe("This week: 3:00")
})

test("a duration it can't read is refused beside the field", async () => {
  const view = await open("time")
  const form = await quickAdd()
  await view.user.type(text("Duration", form), "soon{Enter}")
  expect(within(form).getByText(/Type a time such as/)).toBeTruthy()
  expect(document.activeElement).toBe(text("Duration", form))
  await view.user.clear(text("Duration", form))
  await view.user.type(text("Duration", form), "25:00{Enter}")
  await within(form).findByText("Duration must be from 1 minute to 24 hours")
  expect(await stored(view)).toHaveLength(0)
})

test("filters by period and pages a long list", async () => {
  const view = await open("time", (db, project) => {
    for (let i = 0; i < 60; i++) entry(db, project, { entry_date: "2026-11-02", minutes: 1 })
    entry(db, project, { description: "Today's" })
  })
  await screen.findByText("1–50 of 61")
  expect(document.querySelectorAll("[data-entry]")).toHaveLength(50)
  await view.user.click(screen.getByRole("radio", { name: "This week" }))
  await waitFor(() => expect(document.querySelectorAll("[data-entry]")).toHaveLength(1))
  await view.user.click(screen.getByRole("radio", { name: "Last week" }))
  await screen.findByRole("heading", { name: "No time here" })
})

test("edits in a dialog, and keeps what's on an invoice locked", async () => {
  let invoice = ""
  const view = await open("time", (db, project, set) => {
    const id = entry(db, project)
    invoice = billWork(
      db,
      { party_id: set.client, currency: "USD", work: { time: [id], expenses: [] }, time_lines: "entry" },
      "2026-12-22",
    )
  })
  await screen.findByRole("link", { name: "a draft invoice" })
  await view.user.click(screen.getByRole("button", { name: /^Actions for 1:30/ }))
  expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull()
  await view.user.click(await screen.findByRole("menuitem", { name: "Edit" }))
  const dialog = await screen.findByRole("dialog", { name: "Edit time" })
  expect(dialog.textContent).toContain("are locked")
  expect(within(dialog).getByRole("link", { name: "a draft invoice" }).getAttribute("href")).toContain(
    invoice,
  )
  expect(text("Duration", dialog).disabled).toBe(true)
  expect(text(/^Rate/, dialog).disabled).toBe(true)
  expect(within(dialog).getByRole<HTMLInputElement>("combobox", { name: "Project" }).disabled).toBe(true)
  await view.user.clear(text("Note", dialog))
  await view.user.type(text("Note", dialog), "Renamed")
  await view.user.click(within(dialog).getByRole("button", { name: "Save" }))
  await screen.findByText("Saved the entry")
  expect(await stored(view)).toMatchObject([{ description: "Renamed", minutes: 90 }])
})

test("changes an entry's duration", async () => {
  const view = await open("time", (db, project) => void entry(db, project))
  await menu(view, /^Actions for 1:30/, "Edit")
  const dialog = await screen.findByRole("dialog", { name: "Edit time" })
  expect(text("Duration", dialog).value).toBe("1:30")
  await view.user.clear(text("Duration", dialog))
  await view.user.type(text("Duration", dialog), "2h{Enter}")
  await screen.findByText("Saved the entry")
  expect(await stored(view)).toMatchObject([{ minutes: 120 }])
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
})

test("deletes with Undo", async () => {
  const view = await open("time", (db, project) => void entry(db, project))
  await menu(view, /^Actions for 1:30/, "Delete")
  await screen.findByText(/^Deleted 1:30 on Website/)
  await waitFor(async () => expect(await stored(view)).toHaveLength(0))
  await view.user.click(screen.getByRole("button", { name: "Undo" }))
  await waitFor(async () => expect(await stored(view)).toMatchObject([{ minutes: 90 }]))
})

test("an empty invoice draft is left alone by the list", async () => {
  await open("time", (db, _, set) => {
    saveDraft(db, newInvoice(db, { party_id: set.client, today: "2026-12-22" }))
  })
  await quickAdd()
  expect(screen.queryByRole("group", { name: "Period" })).toBeNull()
})

test("makes a project for a client, and shows its figures", async () => {
  const view = await open("time/projects/new?client=missing")
  await screen.findByRole("form", { name: "New project" })
  await view.user.click(screen.getByRole("button", { name: "Save" }))
  await screen.findByText("2 problems to fix")
  await view.user.click(screen.getByRole("combobox", { name: "Client" }))
  await view.user.click(await screen.findByRole("option", { name: /Globex/ }))
  await view.user.type(text("Name"), "App")
  await view.user.dblClick(screen.getByRole("button", { name: "Save" }))
  await screen.findByRole("heading", { level: 1, name: "App" })
  expect(screen.getByText(/This project has no rate/)).toBeTruthy()
})

test("a project's page bills, edits and archives with Undo", async () => {
  const view = await open("time/projects/:project", (db, project) => void entry(db, project))
  await screen.findByRole("heading", { level: 1, name: "Website" })
  const bill = screen.getByRole("link", { name: "Bill unbilled time" })
  expect(bill.getAttribute("href")).toBe(`/next/bill?client=${view.client}`)
  expect(screen.getByRole("complementary", { name: "Project details" }).textContent).toContain(
    "1:30 · $150.00",
  )
  await view.user.click(screen.getByRole("button", { name: "Archive" }))
  await screen.findByText(/Archived, so it takes no new time/)
  expect(screen.queryByRole("button", { name: "Start timer" })).toBeNull()
  await view.user.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByRole("button", { name: "Start timer" })

  await view.user.click(screen.getByRole("link", { name: "Edit" }))
  await screen.findByRole("form", { name: "Edit Website" })
  await view.user.clear(text("Hourly rate"))
  await view.user.type(text("Hourly rate"), "200")
  await view.user.click(screen.getByRole("button", { name: "Save" }))
  await screen.findByRole("heading", { level: 1, name: "Website" })
  await waitFor(() => expect(document.body.textContent).toContain("1:30 · $300.00"))
})

test("lists projects with what's unbilled", async () => {
  await open("time/projects", (db, project) => void entry(db, project))
  const row = (await screen.findByRole("link", { name: "Website" })).closest("tr")!
  expect(row.textContent).toContain("Globex")
  expect(row.textContent).toContain("1:30 · $150.00")
})

test("an agent can add time by the fields' names", async () => {
  const view = await open("time")
  await quickAdd()
  const result = await agent.act({
    steps: [
      { ref: "Duration", action: "setValue", args: ["1h 30m"] },
      { ref: "Add time", action: "press" },
    ],
  })
  expect(result.ok, result.error?.message).toBe(true)
  await waitFor(async () => expect(await stored(view)).toMatchObject([{ minutes: 90 }]))
})

test("the command menu's search finds projects by name while Time is on", async () => {
  const view = await open("time")
  expect(await view.store.query(findRecords("webs"))).toMatchObject([
    { label: "Website", hint: "Project for Globex", path: `time/projects/${view.project}` },
  ])
  await view.store.write((db) => setModule(db, "time", false))
  expect(await view.store.query(findRecords("webs"))).toEqual([])
})
