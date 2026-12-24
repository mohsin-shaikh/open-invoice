import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test } from "vitest"
import { billWork, linesTotal, type BillInput } from "../../db/repos/billing"
import { deleteDraft, getDocument, listDocuments, saveDraft } from "../../db/repos/documents"
import { categoriesQuery, saveExpense } from "../../db/repos/expenses"
import { saveParty } from "../../db/repos/parties"
import { saveProject } from "../../db/repos/projects"
import { setModule } from "../../db/repos/settings"
import { deleteTime, saveTime, timeQuery } from "../../db/repos/time"
import { routes as clientRoutes } from "../clients"
import { routes as homeRoutes } from "../home"
import { routes as invoiceRoutes } from "../invoices"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
})

const all = [...routes, ...invoiceRoutes, ...clientRoutes, ...homeRoutes]

type View = Awaited<ReturnType<typeof renderRoutes>>

/** Two entries on Website (1:30 and 1:00 at $100) and a $25 expense, for Globex. */
async function setup({ on = true } = {}) {
  const view = await renderRoutes(all, "invoices")
  const { store, client } = view
  const ids = await act(() =>
    store.write((db) => {
      setModule(db, "time", on)
      setModule(db, "expenses", on)
      const project = saveProject(db, {
        party_id: client,
        name: "Website",
        hourly_rate: "100",
        currency: null,
        notes: null,
      })
      const entry = (entry_date: string, minutes: number, description: string) =>
        saveTime(db, {
          project_id: project,
          entry_date,
          minutes,
          description,
          hourly_rate: null,
          is_billable: true,
        })
      const design = entry("2026-12-01", 90, "Design")
      const fixes = entry("2026-12-02", 60, "Fixes")
      const travel = categoriesQuery().read(db).find((c) => c.name === "Travel")!.id
      const train = saveExpense(db, {
        expense_date: "2026-12-03",
        amount: 2500,
        currency: "USD",
        miles: null,
        mileage_rate: null,
        category_id: travel,
        supplier_id: null,
        client_id: client,
        project_id: null,
        description: "Train",
        payment_method: null,
        receipt_path: null,
        is_billable: true,
      })
      return { project, design, fixes, train, travel }
    }),
  )
  const go = (path: string) => act(() => view.router.navigate(`/next/${path}`))
  return { ...view, ...ids, go }
}

type Setup = Awaited<ReturnType<typeof setup>>

const work = (view: Setup): BillInput => ({
  party_id: view.client,
  currency: "USD",
  work: { time: [view.design, view.fixes], expenses: [view.train] },
  time_lines: "project",
})

/** A draft billing all of it, made by the repository. */
const bill = (view: Setup, input = work(view)) =>
  act(() => view.store.write((db) => billWork(db, input, "2026-12-22")))

const invoices = (view: View) =>
  view.store.write((db) => listDocuments(db).map(({ id }) => getDocument(db, id)!))

/** Which line each piece of work is on. */
const links = (view: View) =>
  view.store.write((db) =>
    Object.fromEntries(
      ["time_entries", "expenses"]
        .flatMap((table) => db.exec(`SELECT id, document_line_id FROM ${table}`)[0]?.values ?? [])
        .map(([id, line]) => [String(id), line]),
    ),
  )

const bar = () => document.querySelector(".nx-bill-bar p")!.textContent
const box = (name: RegExp | string) => screen.getByRole("checkbox", { name })
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const create = () => screen.findByRole("button", { name: "Create draft" })
const editor = () => screen.findByRole("form", { name: "Invoice" })
const stored = async (view: View) => (await invoices(view))[0]

test("lists who has unbilled work, and bills all of it for what the screen said", async () => {
  const view = await setup()
  await view.go("bill")
  const link = await screen.findByRole("link", { name: "Globex" })
  expect(link.closest("li")!.textContent).toContain("$275.00")
  await view.user.click(link)

  await create()
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 2, name: "Globex" }))
  await waitFor(() => expect(bar()).toBe("2 lines · $275.00 before tax"))
  await view.user.dblClick(button("Create draft"))
  await editor()

  const made = await invoices(view)
  expect(made).toHaveLength(1)
  expect(view.router.state.location.pathname).toBe(`/next/invoices/${made[0].id}/edit`)
  expect(linesTotal(made[0].lines, "USD")).toBe(27500)
  expect(Object.values(await links(view)).every(Boolean)).toBe(true)
})

test("unticked work stays unbilled, a box takes a whole group, and lines can be per entry", async () => {
  const view = await setup()
  await view.go(`bill?client=${view.client}`)
  await create()
  await view.user.click(box("All time for Website"))
  await waitFor(() => expect(bar()).toBe("1 line · $25.00 before tax"))
  await view.user.click(box("All expenses"))
  await waitFor(() => expect(bar()).toBe("Nothing is ticked."))
  expect((button("Create draft") as HTMLButtonElement).disabled).toBe(true)
  await view.user.click(box("All time for Website"))
  await view.user.click(box("All expenses"))
  await view.user.click(box(/Fixes/))
  expect(box("All time for Website").getAttribute("aria-checked")).toBe("mixed")
  await waitFor(() => expect(bar()).toBe("2 lines · $175.00 before tax"))

  await view.user.click(box(/Fixes/))
  await view.user.click(screen.getByRole("radio", { name: "One line per entry" }))
  await waitFor(() => expect(bar()).toBe("3 lines · $275.00 before tax"))
  await view.user.click(box(/Fixes/))
  await view.user.click(button("Create draft"))
  await editor()

  const draft = await stored(view)
  expect(draft.lines.map((line) => line.name)).toEqual(["Website", "Train"])
  expect(linesTotal(draft.lines, "USD")).toBe(17500)
  expect((await links(view))[view.fixes]).toBeNull()
})

test("adds to one of the client's drafts", async () => {
  const view = await setup()
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, {
        id: "kept",
        type: "invoice",
        party_id: view.client,
        issue_date: "2026-12-10",
        lines: [{ id: "own", name: "Own line", quantity: "1", unit_price: "10" }],
      })
    }),
  )
  await view.go(`bill?client=${view.client}`)
  await create()
  await view.user.click(screen.getByRole("combobox", { name: "Add to" }))
  await view.user.click(await screen.findByRole("option", { name: /Draft of Dec 10, 2026/ }))
  await view.user.click(button("Add to draft"))
  await editor()

  expect(await invoices(view)).toHaveLength(1)
  expect((await stored(view)).lines.map((line) => line.name)).toEqual(["Own line", "Website", "Train"])
})

test("explains entries without a rate, and drops work that changes elsewhere", async () => {
  const view = await setup()
  await act(() =>
    view.store.write((db) => {
      saveProject(db, {
        id: view.project,
        party_id: view.client,
        name: "Website",
        hourly_rate: null,
        currency: null,
        notes: null,
      })
    }),
  )
  await view.go(`bill?client=${view.client}`)
  await create()
  expect(screen.getAllByText("No rate")).toHaveLength(2)
  expect(screen.getByText(/2 ticked entries have no rate/)).toBeTruthy()
  expect(screen.getByRole("link", { name: "Set a rate for Website" }).getAttribute("href")).toBe(
    `/next/time/projects/${view.project}`,
  )

  await view.user.click(box(/Fixes/))
  await act(() => view.store.write((db) => void deleteTime(db, view.design)))
  await waitFor(() => expect(screen.queryByRole("checkbox", { name: /Design/ })).toBeNull())
  expect(screen.queryByText(/have no rate/)).toBeNull()
  await waitFor(() => expect(bar()).toBe("1 line · $25.00 before tax"))
  await view.user.click(button("Create draft"))
  await editor()
  expect((await stored(view)).lines.map((line) => line.name)).toEqual(["Train"])
})

test("work in several currencies is billed one currency at a time", async () => {
  const view = await setup()
  await act(() =>
    view.store.write((db) => {
      saveExpense(db, {
        expense_date: "2026-12-04",
        amount: 900,
        currency: "EUR",
        miles: null,
        mileage_rate: null,
        category_id: view.travel,
        supplier_id: null,
        client_id: view.client,
        project_id: null,
        description: "Taxi",
        payment_method: null,
        receipt_path: null,
        is_billable: true,
      })
    }),
  )
  await view.go(`bill?client=${view.client}`)
  await view.user.click(await screen.findByRole("radio", { name: "USD" }))
  await waitFor(() => expect(bar()).toBe("2 lines · $275.00 before tax"))
  await view.user.click(screen.getByRole("radio", { name: "EUR" }))
  await waitFor(() => expect(bar()).toBe("1 line · €9.00 before tax"))
  await view.user.click(button("Create draft"))
  await editor()
  expect((await stored(view)).currency).toBe("EUR")
})

test("with both modules off, or nothing to bill, it says what to do", async () => {
  const view = await setup({ on: false })
  await view.go(`bill?client=${view.client}`)
  await screen.findByRole("heading", { name: "Nothing to bill from" })
  expect(screen.getByRole("link", { name: "Go to Settings" })).toBeTruthy()
  await view.go(`clients/${view.client}`)
  await screen.findByRole("heading", { name: "Globex" })
  expect(screen.queryByRole("link", { name: "Bill work" })).toBeNull()

  await act(() => view.store.write((db) => setModule(db, "expenses", true)))
  await screen.findByRole("link", { name: "Bill work" })
  const other = await act(() =>
    view.store.write((db) => saveParty(db, { name: "Initech", is_client: true })),
  )
  await view.go(`bill?client=${other}`)
  await screen.findByRole("heading", { name: "Nothing to bill" })
})

test("the client's page and Home say what's unbilled and lead to billing it", async () => {
  const view = await setup()
  await view.go(`clients/${view.client}`)
  const link = await screen.findByRole("link", { name: "Bill work" })
  expect(link.getAttribute("href")).toBe(`/next/bill?client=${view.client}`)
  expect(link.closest("section")!.textContent).toContain("$275.00")

  await view.go("")
  const tile = await screen.findByRole("group", { name: "Unbilled work (USD)" })
  expect(tile.textContent).toContain("$275.00")
  expect(within(tile).getByRole("link").getAttribute("href")).toBe("/next/bill")
})

test("removing a billed line frees its work, and Undo bills it once again", async () => {
  const view = await setup()
  const id = await bill(view)
  await view.go(`invoices/${id}/edit`)
  await editor()
  const line = () => screen.getByRole("group", { name: "Line 1" })
  await waitFor(() => expect(line().textContent).toContain("Bills 2:30 from 2 time entries"))
  await waitFor(() =>
    expect(screen.getByRole("group", { name: "Line 2" }).textContent).toContain("Bills 1 expense"),
  )
  expect(screen.queryByRole("combobox", { name: "Client" })).toBeNull()
  expect(screen.getByText(/Set by the work this invoice bills/)).toBeTruthy()

  const before = await links(view)
  await view.user.click(button("Remove line 1"))
  expect(await screen.findByText("Removed line 1. Its work is unbilled again")).toBeTruthy()
  expect(screen.queryByRole("combobox", { name: "Client" })).toBeNull()
  await waitFor(async () => expect((await links(view))[view.design]).toBeNull(), { timeout: 3000 })
  await view.user.click(button("Remove line 1"))
  await screen.findByRole("combobox", { name: "Client" })

  const undo = screen.getAllByRole("button", { name: "Undo" })
  for (const action of undo.reverse()) await view.user.click(action)
  await waitFor(() => expect(screen.queryByRole("combobox", { name: "Client" })).toBeNull())
  await waitFor(async () => expect(await links(view)).toEqual(before), { timeout: 3000 })
  expect((await stored(view)).lines).toHaveLength(2)
})

test("a line whose work was billed elsewhere meanwhile says so, and removing it saves", async () => {
  const view = await setup()
  const id = await bill(view)
  await view.go(`invoices/${id}/edit`)
  await editor()
  await view.user.click(button("Remove line 2"))
  await waitFor(async () => expect((await links(view))[view.train]).toBeNull(), { timeout: 3000 })
  await bill(view, { ...work(view), work: { time: [], expenses: [view.train] } })
  await view.user.click(screen.getByRole("button", { name: "Undo" }))

  const message = "Line 2: work is already on another invoice line. Remove line 2 to save."
  await waitFor(
    () => expect(screen.getByRole("group", { name: "Line 2" }).textContent).toContain(message),
    { timeout: 3000 },
  )
  expect(screen.getByText(`Not saved: ${message}`)).toBeTruthy()
  await view.user.click(button("Remove line 2"))
  await screen.findByText("Saved", undefined, { timeout: 3000 })
  const [first] = (await invoices(view)).filter((other) => other.id === id)
  expect(first.lines.map((line) => line.name)).toEqual(["Website"])
})

test("a deleted draft's work comes free, and Undo takes it back or says why not", async () => {
  const view = await setup()
  const first = await bill(view)
  await view.go(`invoices/${first}`)
  await view.user.click(await screen.findByRole("button", { name: "Delete" }))
  expect(await screen.findByText("Deleted the draft. Its work is unbilled again")).toBeTruthy()
  expect(Object.values(await links(view)).every((line) => line === null)).toBe(true)
  await view.user.click(button("Undo"))
  await waitFor(async () =>
    expect(Object.values(await links(view)).every(Boolean)).toBe(true),
  )
  expect(await invoices(view)).toHaveLength(1)

  act(() => toast.dismiss())
  const [{ id }] = await invoices(view)
  await view.go(`invoices/${id}`)
  await view.user.click(await screen.findByRole("button", { name: "Delete" }))
  await screen.findByRole("button", { name: "Undo" })
  await bill(view)
  await view.user.click(button("Undo"))
  expect(await screen.findByText(/The draft can't be brought back: some of its time/)).toBeTruthy()
  expect(await invoices(view)).toHaveLength(1)

  // And one deleted by the repository leaves nothing behind.
  await act(async () => {
    const [left] = await invoices(view)
    await view.store.write((db) => deleteDraft(db, left.id))
  })
  expect(Object.values(await links(view)).every((line) => line === null)).toBe(true)
})

test("an issued invoice shows what each line covers, and voiding says what comes free", async () => {
  const view = await setup()
  const id = await bill(view)
  await view.go(`invoices/${id}/edit?issue`)
  const dialog = await screen.findByRole("alertdialog", { name: /Issue/ })
  await view.user.click(within(dialog).getByRole("button", { name: /^Issue/ }))
  await screen.findByRole("heading", { name: "Invoice INV-0001" })

  await view.user.click(await screen.findByRole("button", { name: /Line 1 · Website/ }))
  const panel = screen.getByRole("heading", { name: "Billed work" }).parentElement!
  expect(panel.textContent).toContain("2:30 from 2 time entries")
  expect(within(panel).getByRole("link", { name: "Dec 1, 2026" }).getAttribute("href")).toBe(
    `/next/time/projects/${view.project}`,
  )
  await view.user.click(within(panel).getByRole("button", { name: /Line 2 · Train/ }))
  expect(within(panel).getByRole("link", { name: "Dec 3, 2026" }).getAttribute("href")).toBe(
    `/next/expenses/${view.train}`,
  )
  await act(() => view.store.write((db) => setModule(db, "time", false)))
  await waitFor(() =>
    expect(within(panel).queryByRole("link", { name: "Dec 1, 2026" })).toBeNull(),
  )

  await view.user.click(button("Void…"))
  const confirm = await screen.findByRole("alertdialog", { name: "Void INV-0001?" })
  expect(confirm.textContent).toContain(
    "What it bills becomes unbilled again: 2:30 from 2 time entries and 1 expense.",
  )
  await view.user.click(within(confirm).getByRole("button", { name: "Void invoice" }))
  expect(await screen.findByText("Voided INV-0001. Its work is unbilled again")).toBeTruthy()
  expect(Object.values(await links(view)).every((line) => line === null)).toBe(true)
  await waitFor(() => expect(screen.queryByRole("heading", { name: "Billed work" })).toBeNull())
})

test("500 entries stay usable", async () => {
  const view = await setup()
  await act(() =>
    view.store.write((db) => {
      for (let i = 0; i < 500; i++) {
        saveTime(db, {
          project_id: view.project,
          entry_date: "2026-11-01",
          minutes: 30,
          description: `Task ${i}`,
          hourly_rate: null,
          is_billable: true,
        })
      }
    }),
  )
  expect(await view.store.query(timeQuery())).toHaveLength(502)
  await view.go(`bill?client=${view.client}`)
  await create()
  await waitFor(() => expect(bar()).toBe("2 lines · $25,275.00 before tax"))
  await view.user.click(screen.getByText("Nov 1, 2026 · Task 0").closest("label")!)
  await waitFor(() => expect(bar()).toBe("2 lines · $25,225.00 before tax"))
}, 60_000)

test("Undo after the client was changed keeps the choice open, so it can be put back", async () => {
  const view = await setup()
  await act(() => view.store.write((db) => void saveParty(db, { name: "Initech", is_client: true })))
  const id = await bill(view, { ...work(view), work: { time: [], expenses: [view.train] } })
  await view.go(`invoices/${id}/edit`)
  await editor()
  const choose = async (name: string) => {
    await view.user.click(await screen.findByRole("combobox", { name: "Client" }))
    await view.user.click(await screen.findByRole("option", { name: new RegExp(name) }))
  }
  await view.user.click(button("Remove line 1"))
  await choose("Initech")
  await view.user.click(screen.getByRole("button", { name: "Undo" }))
  await screen.findByText(/Not saved: Client isn't the billed work's client/, undefined, {
    timeout: 3000,
  })
  await choose("Globex")
  await screen.findByText("Saved", undefined, { timeout: 3000 })
  expect((await links(view))[view.train]).toBeTruthy()
})
