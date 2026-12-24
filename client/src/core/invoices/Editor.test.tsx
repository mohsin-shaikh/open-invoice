import { act, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { afterEach, expect, test, vi } from "vitest"
import * as documents from "../../db/repos/documents"
import {
  deleteDraft,
  getDocument,
  issueDocument,
  listDocuments,
  saveDraft,
} from "../../db/repos/documents"
import { saveParty } from "../../db/repos/parties"
import { renderRoutes } from "../test-utils"
import { routes } from "."

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

type View = Awaited<ReturnType<typeof renderRoutes>>

const text = (name: string | RegExp, within_: HTMLElement = document.body) =>
  within(within_).getByRole<HTMLInputElement>("textbox", { name })
const button = (name: string | RegExp) => screen.getByRole("button", { name })
const line = (n: number) => screen.getByRole("group", { name: `Line ${n}` })
const drafts = (view: View) => view.store.write((db) => listDocuments(db))
const stored = (view: View) =>
  view.store.write((db) => listDocuments(db).map(({ id }) => getDocument(db, id)!))
const names = async (view: View) => (await stored(view))[0].lines.map((l) => l.name)
const saved = () => screen.findByText("Saved", undefined, { timeout: 3000 })

async function open(path = "invoices/new") {
  const view = await renderRoutes(routes, path)
  await screen.findByRole("form", { name: "Invoice" })
  return view
}

async function pick(view: View, label: string, option: string, inside = document.body) {
  await view.user.click(within(inside).getByRole("combobox", { name: label }))
  await view.user.click(await screen.findByRole("option", { name: new RegExp(option) }))
}

test("a new invoice is created once, on the first change, without losing the focus", async () => {
  const view = await open()
  expect(screen.getByText("Not saved yet")).toBeTruthy()
  await new Promise((resolve) => setTimeout(resolve, 700))
  expect(await drafts(view)).toHaveLength(0)

  const po = text("PO number")
  await view.user.type(po, "A-1")
  await saved()
  expect(await drafts(view)).toHaveLength(1)
  const [{ id }] = await drafts(view)
  expect(view.router.state.location.pathname).toBe("/next/invoices/new")
  expect(view.router.state.location.search).toBe(`?draft=${id}`)
  expect(text("PO number")).toBe(po)
  expect(document.activeElement).toBe(po)

  await view.user.type(po, "23")
  await waitFor(async () => expect((await stored(view))[0].po_number).toBe("A-123"), {
    timeout: 3000,
  })
  expect(await drafts(view)).toHaveLength(1)
  expect(po.value).toBe("A-123")
  expect(document.activeElement).toBe(po)
})

test("saves land in the order they were made, and leaving flushes the last one", async () => {
  const save = vi.spyOn(documents, "saveDraft")
  const view = await open()
  await view.user.type(text("PO number"), "first")
  // Moving on saves at once, without waiting out the delay.
  await view.user.tab()
  await view.user.type(text("PO number"), " second")
  await act(() => view.router.navigate("/next/invoices"))
  await screen.findByRole("heading", { level: 1, name: "Invoices" })
  expect(await drafts(view)).toHaveLength(1)
  expect((await stored(view))[0].po_number).toBe("first second")
  expect(save.mock.calls.map(([, draft]) => draft.po_number)).toEqual(["first", "first second"])
  expect(new Set(save.mock.calls.map(([, draft]) => draft.id)).size).toBe(1)
})

test("a price that can't be saved is kept, explained, and asked about on leaving", async () => {
  const view = await open()
  await view.user.type(text("Unit price", line(1)), "12x")
  expect(await screen.findByText("Not saved: Line 1 unit price isn't a number.")).toBeTruthy()
  expect(await drafts(view)).toHaveLength(0)
  act(() => void view.router.navigate("/next/invoices"))
  await screen.findByRole("alertdialog", { name: "Leave without saving?" })
  await view.user.click(button("Stay"))
  expect(text("Unit price", line(1)).value).toBe("12x")
  await view.user.type(text("Unit price", line(1)), "{Backspace}")
  await saved()
  expect((await stored(view))[0].lines[0].unit_price).toBe("12")
})

test("choosing a client applies their defaults, but not over what was set by hand", async () => {
  const view = await open()
  const { store } = view
  await act(() =>
    store.write((db) => {
      saveParty(db, {
        name: "Euro Co",
        is_client: true,
        currency: "EUR",
        terms_days: 7,
      })
    }),
  )
  await pick(view, "Item", "Consulting", line(1))
  await waitFor(() => expect(text("Unit price", line(1)).value).toBe("120"))
  expect(text("Name", line(1)).value).toBe("Consulting")
  expect(text("Unit", line(1)).value).toBe("hour")

  await pick(view, "Client", "Globex")
  // Globex has an exemption certificate.
  await waitFor(() =>
    expect(screen.getByRole("checkbox", { name: "Tax exempt" }).getAttribute("aria-checked")).toBe(
      "true",
    ),
  )
  await view.user.click(screen.getByRole("checkbox", { name: "Tax exempt" }))
  await pick(view, "Client", "Euro Co")
  await saved()
  await waitFor(async () => expect((await stored(view))[0].currency).toBe("EUR"))
  let [invoice] = await stored(view)
  const days = (a: string, b: string) => (Date.parse(b) - Date.parse(a)) / 86_400_000
  expect(days(invoice.issue_date!, invoice.due_date!)).toBe(7)
  expect(invoice.is_exempt).toBe(false)
  // The item has no price in euros.
  expect(invoice.lines[0].unit_price).toBeNull()

  await view.user.type(text("Unit price", line(1)), "99")
  await pick(view, "Client", "Globex")
  await waitFor(async () => expect((await stored(view))[0].currency).toBe("USD"), {
    timeout: 3000,
  })
  ;[invoice] = await stored(view)
  expect(invoice.lines[0].unit_price).toBe("99")
  expect(invoice.is_exempt).toBe(false)
})

test("the item picker keeps what was typed", async () => {
  const view = await open()
  await view.user.type(text("Name", line(1)), "Site visit")
  await view.user.type(text("Unit price", line(1)), "55.5")
  await pick(view, "Item", "Consulting", line(1))
  await waitFor(() => expect(text("Unit", line(1)).value).toBe("hour"))
  expect(text("Name", line(1)).value).toBe("Site visit")
  expect(text("Unit price", line(1)).value).toBe("55.5")
})

test("lines move by keyboard and can be removed and brought back", async () => {
  const view = await open()
  const { user } = view
  await user.type(text("Name", line(1)), "One")
  await user.click(button("Add line"))
  await user.type(text("Name", line(2)), "Two")
  await user.click(button("Add line"))
  await user.type(text("Name", line(3)), "Three")

  button("Move line 3 up").focus()
  await user.keyboard("{Enter}")
  expect(text("Name", line(2)).value).toBe("Three")
  expect(document.activeElement).toBe(button("Move line 2 up"))
  expect(screen.getByText("Line moved to position 2 of 3")).toBeTruthy()
  await user.keyboard("{Enter}")
  // At the top, the focus goes to the way that's left.
  expect(document.activeElement).toBe(button("Move line 1 down"))
  await saved()
  await waitFor(async () => expect(await names(view)).toEqual(["Three", "One", "Two"]))

  await user.click(button("Remove line 2"))
  expect(screen.queryByRole("group", { name: "Line 3" })).toBeNull()
  expect(document.activeElement).toBe(button("Remove line 2"))
  await user.click(await screen.findByRole("button", { name: "Undo" }))
  expect(text("Name", line(2)).value).toBe("One")
  expect(document.activeElement).toBe(button("Remove line 2"))
  await waitFor(async () => expect(await names(view)).toEqual(["Three", "One", "Two"]), {
    timeout: 3000,
  })
})

test("shipping is a line of its own kind, with a document discount", async () => {
  const view = await open()
  await view.user.type(text("Unit price", line(1)), "100")
  await view.user.click(button("Add shipping"))
  const shipping = screen.getByRole("group", { name: "Shipping" })
  await view.user.type(text("Amount", shipping), "10")
  await view.user.type(text("Discount"), "10")
  await waitFor(async () => expect((await stored(view))[0].total).toBe(10000), { timeout: 3000 })
  const [invoice] = await stored(view)
  expect(invoice.lines.map((l) => l.kind)).toEqual(["item", "shipping"])
  await view.user.clear(text("Discount"))
  await view.user.type(text("Discount"), "101")
  expect(
    await screen.findByText(/Not saved: discount can.t be more than 100%/i, undefined, {
      timeout: 3000,
    }),
  ).toBeTruthy()
})

test("issuing shows every problem, linked to its field, then issues", async () => {
  const view = await open()
  const { user } = view
  await user.click(button("Issue…"))
  let dialog = await screen.findByRole("alertdialog", { name: "Not ready to issue" })
  expect(within(dialog).queryByRole("button", { name: "Issue invoice" })).toBeNull()
  await user.click(within(dialog).getByRole("link", { name: "Line 1 unit price is required" }))
  await waitFor(() => expect(document.activeElement).toBe(text("Unit price", line(1))))

  await user.type(text("Unit price", line(1)), "50")
  await user.type(text("Name", line(1)), "Work")
  await user.click(button("Issue…"))
  dialog = await screen.findByRole("alertdialog", { name: "Not ready to issue" })
  await user.click(within(dialog).getByRole("link", { name: "Client is required" }))
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Client" })),
  )

  await pick(view, "Client", "Globex")
  await user.click(button("Issue…"))
  dialog = await screen.findByRole("alertdialog", { name: "Issue INV-0001?" })
  expect(within(dialog).getByText("$50.00")).toBeTruthy()
  expect(document.querySelectorAll(".nx-paper")).toHaveLength(1)
  const confirm = within(dialog).getByRole("button", { name: "Issue invoice" })
  expect(confirm.getAttribute("data-agent-confirm")).toContain("INV-0001")
  await user.click(confirm)
  await screen.findByRole("heading", { level: 1, name: "Invoice INV-0001" })
  expect((await drafts(view))[0].status).toBe("issued")
  expect(view.router.state.location.pathname).toMatch(/^\/next\/invoices\/[^/]+$/)
})

test("a draft issued or deleted elsewhere is said so", async () => {
  const view = await open()
  await view.user.type(text("PO number"), "1")
  await saved()
  const [{ id }] = await drafts(view)
  await act(() => view.store.write((db) => deleteDraft(db, id)))
  expect(await screen.findByRole("heading", { name: "Draft deleted" })).toBeTruthy()
  await act(() => view.router.navigate("/next/invoices"))
  expect(await drafts(view)).toHaveLength(0)
})

test("editing an issued invoice goes to its page and says why", async () => {
  const view = await renderRoutes(routes, "invoices")
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, {
        id: "done",
        type: "invoice",
        party_id: view.client,
        issue_date: "2026-01-01",
        lines: [{ id: "done-1", name: "Work", quantity: "1", unit_price: "5" }],
      })
      issueDocument(db, "done")
    }),
  )
  await act(() => view.router.navigate("/next/invoices/done/edit"))
  expect(await screen.findByText(/Only drafts can be edited/)).toBeTruthy()
  expect(view.router.state.location.pathname).toBe("/next/invoices/done")
})

test("a client in the address is chosen, and nothing is saved until something changes", async () => {
  const seeded = await renderRoutes(routes, "invoices")
  await act(() => seeded.router.navigate(`/next/invoices/new?client=${seeded.client}`))
  await waitFor(() =>
    expect(screen.getByRole<HTMLInputElement>("combobox", { name: "Client" }).value).toBe("Globex"),
  )
  await act(() => seeded.router.navigate("/next/invoices"))
  expect(await drafts(seeded)).toHaveLength(0)
})

test("the due date follows a retyped issue date, and a half-typed date holds the save", async () => {
  const view = await open()
  await view.user.type(text("PO number"), "1")
  await saved()
  const [before] = await stored(view)
  const year = screen.getAllByRole("spinbutton", { name: "year" })[0]
  await view.user.click(year)
  await view.user.keyboard("{Backspace}")
  expect(await screen.findByText("Not saved: Issue date is only partly typed.")).toBeTruthy()
  await view.user.click(year)
  await view.user.keyboard("2030")
  await waitFor(async () => expect((await stored(view))[0].issue_date).toMatch(/^2030/), {
    timeout: 3000,
  })
  const [after] = await stored(view)
  const days = (i: typeof after) => Date.parse(i.due_date!) - Date.parse(i.issue_date!)
  expect(days(after)).toBe(days(before))
})
