import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, beforeEach, expect, test, vi } from "vitest"
import { createDatabase, renderNext } from "../../next/testing"
import { saveProject } from "../../db/repos/projects"
import { saveParty } from "../../db/repos/parties"
import { setModule } from "../../db/repos/settings"
import { startTimer, timeQuery } from "../../db/repos/time"
import type { Store } from "../../db/store"
import { stubNarrowScreen } from "../../core/test-utils"

const start = new Date(2026, 11, 22, 9)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"] })
  vi.setSystemTime(start)
})

afterEach(() => {
  toast.dismiss()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

async function open(path = "/next") {
  let store!: Store
  const view = renderNext(path, { onStore: (next) => next && (store = next) })
  await createDatabase(view.user, "Services", view.router)
  const projects: string[] = []
  await act(() =>
    store.write((db) => {
      const party_id = saveParty(db, { name: "Globex", is_client: true })
      for (const name of ["Website", "App"]) {
        const input = { party_id, name, hourly_rate: "100", currency: null, notes: null }
        projects.push(saveProject(db, input))
      }
    }),
  )
  return { ...view, store, projects, entries: () => store.query(timeQuery()) }
}

type View = Awaited<ReturnType<typeof open>>

const elapsed = () => screen.getByRole("timer").textContent

async function startFor(view: View, project: RegExp, note = "") {
  await view.user.click(await screen.findByRole("button", { name: "Start timer" }))
  const dialog = await screen.findByRole("dialog", { name: "Start timer" })
  await view.user.click(await within(dialog).findByRole("combobox", { name: "Project" }))
  await view.user.click(await screen.findByRole("option", { name: project }))
  if (note) await view.user.type(within(dialog).getByRole("textbox", { name: "Note" }), note)
  await view.user.dblClick(within(dialog).getByRole("button", { name: "Start" }))
  await screen.findByRole("region", { name: "Timer" })
}

test("starts, counts from the clock across a reload, and stops", async () => {
  const view = await open()
  await startFor(view, /Website/, "Homepage")
  expect(await view.entries()).toHaveLength(1)
  expect(elapsed()).toBe("0:00:00")
  await waitFor(() => expect(document.activeElement?.textContent).toBe("Stop"))

  // As after sleep: the clock moves, and one tick is enough.
  vi.setSystemTime(new Date(start.getTime() + 25 * 60_000))
  await act(() => vi.advanceTimersByTimeAsync(1000))
  expect(elapsed()).toBe("0:25:01")

  await view.user.click(screen.getByRole("button", { name: "Close file" }))
  await view.user.click(await screen.findByRole("button", { name: /^Reopen/ }))
  await screen.findByRole("region", { name: "Timer" })
  expect(elapsed()).toBe("0:25:01")

  await view.user.click(screen.getByRole("button", { name: "Stop" }))
  await screen.findByText("Stopped Website at 0:25")
  const button = await screen.findByRole("button", { name: "Start timer" })
  await waitFor(() => expect(document.activeElement).toBe(button))
})

test("changes the note and project while running, and starting another stops it", async () => {
  const view = await open("/next/time/projects")
  await startFor(view, /Website/)
  const timer = screen.getByRole("region", { name: "Timer" })
  await view.user.type(within(timer).getByRole("textbox", { name: "Note" }), "Fixes{Enter}")
  await waitFor(async () => expect(await view.entries()).toMatchObject([{ description: "Fixes" }]))
  await view.user.click(within(timer).getByRole("combobox", { name: "Project" }))
  await view.user.click(await screen.findByRole("option", { name: /App/ }))
  await waitFor(async () => expect(await view.entries()).toMatchObject([{ project_name: "App" }]))

  vi.setSystemTime(new Date(start.getTime() + 10 * 60_000))
  await view.user.click(screen.getByRole("button", { name: "Actions for Website" }))
  await view.user.click(await screen.findByRole("menuitem", { name: "Start timer" }))
  await screen.findByText("Started a timer on Website. Stopped App at 0:10")
  const entries = await view.entries()
  expect(entries.filter((e) => !e.ended_at)).toMatchObject([{ project_name: "Website" }])
  expect(entries).toHaveLength(2)
})

test("discards with Undo", async () => {
  const view = await open()
  await startFor(view, /Website/)
  await view.user.click(screen.getByRole("button", { name: "Discard" }))
  await screen.findByRole("button", { name: "Start timer" })
  expect(await view.entries()).toHaveLength(0)
  await view.user.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByRole("region", { name: "Timer" })
})

test("says when a timer ran over 24 hours, and leads to fixing it", async () => {
  const view = await open()
  await startFor(view, /Website/)
  vi.setSystemTime(new Date(start.getTime() + 30 * 3_600_000))
  await view.user.click(screen.getByRole("button", { name: "Stop" }))
  await screen.findByText("That timer ran for 30:00, more than 24 hours")
  await view.user.click(screen.getByRole("button", { name: "Fix the time" }))
  const dialog = await screen.findByRole("dialog", { name: "Edit time" })
  const duration = within(dialog).getByRole<HTMLInputElement>("textbox", { name: "Duration" })
  expect(duration.value).toBe("30:00")
  await view.user.clear(duration)
  await view.user.type(duration, "8h{Enter}")
  await waitFor(async () => expect(await view.entries()).toMatchObject([{ minutes: 480 }]))
})

test("turning Time off hides the timer and stops it", async () => {
  const view = await open()
  await act(() =>
    view.store.write((db) => startTimer(db, { project_id: view.projects[0] }, start)),
  )
  await screen.findByRole("region", { name: "Timer" })
  await act(() => view.store.write((db) => setModule(db, "time", false)))
  await waitFor(() => expect(screen.queryByRole("region", { name: "Timer" })).toBeNull())
  expect(screen.queryByRole("button", { name: "Start timer" })).toBeNull()
  expect((await view.entries())[0].ended_at).toBeTruthy()
})

test("a narrow screen shows a running timer in the top bar, and the command menu starts one", async () => {
  const view = await open()
  stubNarrowScreen()
  await act(() => view.router.navigate("/next/invoices"))
  await view.user.click(screen.getByRole("button", { name: /Commands/ }))
  await view.user.click(await screen.findByRole("option", { name: "Start timer" }))
  const dialog = await screen.findByRole("dialog", { name: "Start timer" })
  await view.user.click(await within(dialog).findByRole("combobox", { name: "Project" }))
  await view.user.click(await screen.findByRole("option", { name: /Website/ }))
  await view.user.click(within(dialog).getByRole("button", { name: "Start" }))
  const link = await screen.findByRole("link", { name: "Timer running on Website. Go to Time" })
  await view.user.click(link)
  await screen.findByRole("heading", { level: 1, name: "Time" })
})
