import { act, screen, waitFor } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { StrictMode } from "react"
import type { Database } from "sql.js"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { row, rows, update } from "../db/query"
import { listDocuments } from "../db/repos/documents"
import { archiveParty, saveParty } from "../db/repos/parties"
import {
  listSchedules,
  newSchedule,
  saveSchedule,
  type ScheduleInput,
} from "../db/repos/schedules"
import { setModule } from "../db/repos/settings"
import type { Store } from "../db/store"
import { StoreProvider } from "../db/StoreProvider"
import { renderAt, renderWithStore } from "../core/test-utils"
import * as schedules from "../db/repos/schedules"
import { DueDraftsCreator } from "./DueDrafts"
import { createDatabase, renderNext } from "./testing"

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date(2026, 2, 15, 12))
})

afterEach(() => {
  toast.dismiss()
  vi.useRealTimers()
})

async function open() {
  let store!: Store
  const view = renderNext("/next", { onStore: (next) => next && (store = next) })
  await createDatabase(view.user, "Services", view.router)
  const write = async <T,>(run: (db: Database) => T) => act(() => store.write(run))
  return { ...view, write, store: () => store }
}

type View = Awaited<ReturnType<typeof open>>

function schedule(db: Database, values: Partial<ScheduleInput> = {}) {
  const party_id = saveParty(db, { name: "Globex", is_client: true })
  return saveSchedule(
    db,
    {
      ...newSchedule(db, { party_id, today: "2026-03-15" }),
      name: "Retainer",
      start_date: "2026-01-15",
      lines: [{ id: crypto.randomUUID(), name: "Support", quantity: "1", unit_price: "100" }],
      ...values,
    },
    "2026-03-15",
  )
}

const documents = (view: View) => view.write((db) => listDocuments(db))
const changes = (view: View) => view.write((db) => Number(row(db, "SELECT max(seq) AS n FROM changes")!.n))
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)))

const turnOn = (view: View, run: (db: Database) => void = () => {}) =>
  view.write((db) => {
    run(db)
    setModule(db, "recurring", true)
  })

async function reopen(view: View) {
  await view.user.click(screen.getByRole("button", { name: "Close file" }))
  await view.user.click(await screen.findByRole("button", { name: "Reopen books.db" }))
  await screen.findByRole("navigation", { name: "Main" })
}

test("three months left create three drafts and one toast, and reopening creates none", async () => {
  const view = await open()
  await turnOn(view, (db) => schedule(db))
  await screen.findByText("3 drafts created from recurring invoices")
  expect(await documents(view)).toHaveLength(3)
  expect(screen.getAllByText(/created from recurring/)).toHaveLength(1)

  await view.user.click(screen.getByRole("button", { name: "View drafts" }))
  expect(view.router.state.location.pathname).toBe("/next/invoices")
  expect(view.router.state.location.search).toBe("?show=draft")

  toast.dismiss()
  const before = await changes(view)
  await reopen(view)
  await settle()
  expect(await documents(view)).toHaveLength(3)
  expect(await changes(view)).toBe(before)
  // The hidden announcer keeps the last message a while, so it's left out.
  expect(screen.queryByText(/created from recurring/, { ignore: "[data-ui-sdk-announcer]" })).toBeNull()
})

test("a new day creates the next one, and the toast opens it", async () => {
  const view = await open()
  await turnOn(view, (db) => schedule(db, { start_date: "2026-03-16" }))
  await settle()
  expect(await documents(view)).toHaveLength(0)

  vi.setSystemTime(new Date(2026, 2, 16, 8))
  await act(async () => void document.dispatchEvent(new Event("visibilitychange")))
  await screen.findByText("1 draft created from a recurring invoice")
  const [draft] = await documents(view)
  await view.user.click(screen.getByRole("button", { name: "View draft" }))
  expect(view.router.state.location.pathname).toBe(`/next/invoices/${draft.id}`)
})

test("nothing is written with the module off or nothing due; a client coming back catches up", async () => {
  const view = await open()
  let id = ""
  await view.write((db) => {
    id = schedule(db)
  })
  await settle()
  expect(await documents(view)).toHaveLength(0)

  const client = (await view.write((db) => listSchedules(db)))[0].party_id
  await view.write((db) => archiveParty(db, client, "test", true))
  await turnOn(view)
  const before = await changes(view)
  await settle()
  expect(await changes(view)).toBe(before)

  await view.write((db) => archiveParty(db, client, "test", false))
  await screen.findByText("3 drafts created from recurring invoices")
  expect(id).toBeTruthy()
})

test("a failing schedule is shown, doesn't loop, and can be tried again", async () => {
  const view = await open()
  let line = ""
  await turnOn(view, (db) => {
    const id = schedule(db)
    line = String(rows(db, "SELECT id FROM schedule_lines WHERE schedule_id = ?", [id])[0].id)
    update(db, "schedule_lines", line, { quantity: "lots" })
  })
  await screen.findByText("Couldn't create a recurring draft")
  await settle()
  toast.dismiss()
  // An unrelated change doesn't set it off again.
  await view.write((db) => void saveParty(db, { name: "Initech", is_client: true }))
  await settle()
  expect(screen.queryByText("Couldn't create a recurring draft", { ignore: "[data-ui-sdk-announcer]" })).toBeNull()

  await act(() => view.router.navigate("/next/recurring"))
  await screen.findByText("Draft not created")
  expect(screen.getByText(/line 1 quantity/)).toBeTruthy()

  await view.write((db) => update(db, "schedule_lines", line, { quantity: "1" }))
  await view.user.click(screen.getByRole("button", { name: "Try Retainer again" }))
  await screen.findByText("3 drafts created from recurring invoices")
  await waitFor(() => expect(screen.queryByText("Draft not created")).toBeNull())
  expect(document.activeElement).toBe(screen.getByRole("link", { name: "Retainer" }))
})

test("saving a schedule creates what it owes, a failed one included", async () => {
  const view = await open()
  let id = ""
  await turnOn(view, (db) => {
    id = schedule(db)
    const [line] = rows(db, "SELECT id FROM schedule_lines WHERE schedule_id = ?", [id])
    update(db, "schedule_lines", String(line.id), { quantity: "lots" })
  })
  await screen.findByText("Couldn't create a recurring draft")
  toast.dismiss()

  await act(() => view.router.navigate(`/next/recurring/${id}/edit`))
  const quantity = await screen.findByRole("textbox", { name: "Quantity" })
  await view.user.clear(quantity)
  await view.user.type(quantity, "2")
  await screen.findByText("Saving creates 3 drafts right away")
  await view.user.click(screen.getByRole("button", { name: "Save" }))
  await screen.findByText("3 drafts created from recurring invoices")
  expect(await documents(view)).toHaveLength(3)
})

test("StrictMode's double effects create each draft once, and try a failure once", async () => {
  const created = vi.spyOn(schedules, "createDueDrafts")
  const { db, store } = await renderWithStore(<div />)
  await store.write(() => {
    setModule(db, "recurring", true)
    schedule(db)
    const bad = schedule(db, { name: "Broken" })
    const [line] = rows(db, "SELECT id FROM schedule_lines WHERE schedule_id = ?", [bad])
    update(db, "schedule_lines", String(line.id), { quantity: "lots" })
  })
  renderAt(
    <StrictMode>
      <StoreProvider store={store}>
        <DueDraftsCreator />
      </StoreProvider>
    </StrictMode>,
  )
  await settle()
  expect(created).toHaveBeenCalledTimes(1)
  expect(listDocuments(db)).toHaveLength(3)
})
