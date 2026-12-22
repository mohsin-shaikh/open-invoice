import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import { Outlet } from "react-router"
import { afterEach, expect, test, vi } from "vitest"
import {
  declineQuote,
  getDocument,
  issueDocument,
  listDocuments,
  saveDraft,
} from "../../db/repos/documents"
import { saveSchedule, newSchedule } from "../../db/repos/schedules"
import { getSetting, setModule } from "../../db/repos/settings"
import { routes as clientRoutes } from "../../core/clients"
import { routes as invoiceRoutes } from "../../core/invoices"
import { ModulesContext } from "../../core/modules"
import { today } from "../../core/read"
import { routes as settingsRoutes } from "../../core/settings"
import { renderRoutes } from "../../core/test-utils"
import { quotes } from "."

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const button = (name: string | RegExp) => screen.getByRole("button", { name })
const find = (name: string | RegExp) => screen.findByRole("button", { name })
const heading = (name: string | RegExp) => screen.findByRole("heading", { level: 1, name })
const text = (name: string | RegExp, inside: HTMLElement = document.body) =>
  within(inside).getByRole<HTMLInputElement>("textbox", { name })

const routes = [
  {
    element: (
      <ModulesContext value={[quotes]}>
        <Outlet />
      </ModulesContext>
    ),
    children: [...quotes.routes, ...invoiceRoutes, ...clientRoutes, ...settingsRoutes],
  },
]

/** A saved quote "one" for 100.00 before tax, issued as QUO-0001 unless said otherwise. */
async function open(path = "quotes/one", { issued = true } = {}) {
  const view = await renderRoutes(routes, "clients")
  await act(() =>
    view.store.write((db) => {
      setModule(db, "quotes", true)
      saveDraft(db, {
        id: "one",
        type: "quote",
        party_id: view.client,
        issue_date: "2026-01-01",
        expires_on: "2026-01-31",
        lines: [
          { id: "l1", name: "Design", quantity: "1", unit_price: "100", tax_group_id: view.tax },
        ],
      })
      if (issued) issueDocument(db, "one")
    }),
  )
  await act(() => view.router.navigate(`/next/${path}`))
  const read = (id: string) => view.store.write((db) => getDocument(db, id)!)
  const invoices = () => view.store.write((db) => listDocuments(db, { type: "invoice" }))
  return { ...view, read, invoices }
}

type View = Awaited<ReturnType<typeof open>>

const dialogFor = () => screen.findByRole("dialog", { name: "Create invoice" })

async function issueHere(view: View, number: string) {
  await view.user.click(await find("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: `Issue ${number}?` })
  await view.user.click(within(dialog).getByRole("button", { name: "Issue invoice" }))
  await heading(`Invoice ${number}`)
}

test("a quote is written and issued from the editor", async () => {
  const view = await open("quotes", { issued: false })
  const { user } = view
  await user.click(await screen.findByRole("link", { name: "New quote" }))
  await heading("New quote")
  expect(screen.getByRole("form", { name: "Quote" })).toBeTruthy()
  expect(screen.getAllByText("Valid until").length).toBeGreaterThan(0)
  expect(screen.queryByText("Due date")).toBeNull()
  expect(screen.queryByRole("textbox", { name: "PO number" })).toBeNull()

  await user.click(screen.getByRole("combobox", { name: "Client" }))
  await user.click(await screen.findByRole("option", { name: /Globex/ }))
  const line = screen.getByRole("group", { name: "Line 1" })
  await user.click(within(line).getByRole("combobox", { name: /Item/ }))
  await user.click(await screen.findByRole("option", { name: /Consulting/ }))
  await user.click(button("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Issue QUO-0002?" }).catch(() =>
    screen.findByRole("alertdialog", { name: "Issue QUO-0001?" }),
  )
  expect(within(dialog).getAllByText("Valid until")).toHaveLength(1)
  await user.click(within(dialog).getByRole("button", { name: "Issue quote" }))
  await heading(/^Quote QUO-000/)
  expect(screen.getByRole("article", { name: /^Quote QUO-/ })).toBeTruthy()
})

test("valid until moves with the issue date until it's set by hand", async () => {
  const view = await open("quotes/one/edit", { issued: false })
  const { user } = view
  await screen.findByRole("form", { name: "Quote" })
  const [issue, expires] = screen.getAllByRole("group").filter((group) =>
    group.matches('[data-slot="date-input"]'),
  )
  const day = (field: HTMLElement) => within(field).getByRole("spinbutton", { name: /day/i })
  await user.click(day(issue))
  await user.keyboard("{ArrowUp}")
  await waitFor(() => expect(day(expires).getAttribute("aria-valuenow")).toBe("1"))
  await waitFor(async () => expect((await view.read("one")).expires_on).toBe("2026-02-01"), {
    timeout: 3000,
  })

  await user.click(day(expires))
  await user.keyboard("{ArrowUp}")
  await user.click(day(issue))
  await user.keyboard("{ArrowUp}")
  await waitFor(
    async () => {
      expect((await view.read("one")).issue_date).toBe("2026-01-03")
      expect((await view.read("one")).expires_on).toBe("2026-02-02")
    },
    { timeout: 3000 },
  )
})

test("a deposit, then the rest, leaves the quote invoiced", async () => {
  const view = await open()
  const { user } = view
  await user.click(await find("Create invoice…"))
  let dialog = await dialogFor()
  expect(within(dialog).getByText(/also marks QUO-0001 as accepted/)).toBeTruthy()
  expect(within(dialog).getByRole("radio", { name: "Everything" })).toBeTruthy()

  await user.click(within(dialog).getByRole("radio", { name: "A percentage" }))
  await user.type(text(/^Percentage/, dialog), "30")
  expect(await within(dialog).findByText("$30.00")).toBeTruthy()
  expect(within(dialog).getByText("$32.66")).toBeTruthy()
  const create = within(dialog).getByRole("button", { name: "Create invoice" })
  fireEvent.click(create)
  fireEvent.click(create)

  await heading("Edit draft")
  expect(view.router.state.location.pathname).toMatch(/^\/next\/invoices\/.+\/edit$/)
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }))
  expect(await view.invoices()).toHaveLength(1)
  expect((await view.read("one")).status).toBe("accepted")

  // Client and currency are the quote's.
  expect(screen.queryByRole("combobox", { name: "Client" })).toBeNull()
  expect(screen.queryByRole("combobox", { name: "Currency" })).toBeNull()
  expect(screen.getByRole("textbox", { name: "PO number" })).toBeTruthy()
  expect((await screen.findByRole("link", { name: "QUO-0001" })).getAttribute("href")).toBe(
    "/next/quotes/one",
  )
  expect(screen.getByText("Left to invoice, before tax").nextSibling!.textContent).toBe("$100.00")

  await issueHere(view, "INV-0001")
  const origin = screen.getByText(/^From quote/)
  expect(within(origin).getByRole("link", { name: "QUO-0001" })).toBeTruthy()

  await act(() => view.router.navigate("/next/quotes/one"))
  await user.click(await find("Create invoice…"))
  dialog = await dialogFor()
  expect(within(dialog).queryByText(/also marks/)).toBeNull()
  expect(within(dialog).getByRole("radio", { name: "What's left" })).toBeTruthy()
  expect(await within(dialog).findByText("$70.00", { selector: "dd" })).toBeTruthy()
  await user.click(within(dialog).getByRole("button", { name: "Create invoice" }))
  await heading("Edit draft")
  await issueHere(view, "INV-0002")

  await act(() => view.router.navigate("/next/quotes/one"))
  await heading("Quote QUO-0001")
  await screen.findByText("Invoiced", { selector: ".nx-title *" })
  expect(screen.queryByRole("button", { name: "Create invoice…" })).toBeNull()
  const invoicing = screen.getByRole("region", { name: "Invoicing" })
  expect(within(invoicing).getByText("Left to invoice").nextSibling!.textContent).toBe("$0.00")
  expect(within(invoicing).getByRole("link", { name: "INV-0002" })).toBeTruthy()
  const history = screen.getByRole("region", { name: "History" })
  expect(within(history).getByText("Accepted")).toBeTruthy()
  expect(within(history).getByRole("link", { name: "INV-0001" })).toBeTruthy()
})

test("an invoice edited past its quote can't be issued, and says why", async () => {
  const view = await open()
  const { user } = view
  await user.click(await find("Create invoice…"))
  await user.click(within(await dialogFor()).getByRole("button", { name: "Create invoice" }))
  await heading("Edit draft")
  const line = screen.getByRole("group", { name: "Line 1" })
  await user.clear(text("Quantity", line))
  await user.type(text("Quantity", line), "2")
  await user.click(button("Issue…"))
  const dialog = await screen.findByRole("alertdialog", { name: "Not ready to issue" })
  expect(within(dialog).getByRole("link", { name: /^Lines come to more/ }).textContent).toBe(
    "Lines come to more before tax than the $100.00 left of QUO-0001; work beyond the quote goes on its own invoice",
  )
})

test("too much is refused beside the field", async () => {
  const view = await open()
  const { user } = view
  await user.click(await find("Create invoice…"))
  const dialog = await dialogFor()
  await user.click(within(dialog).getByRole("radio", { name: "An amount before tax" }))
  const field = text(/^Amount before tax/, dialog)
  await user.type(field, "100.01")
  await waitFor(() => expect(field.getAttribute("aria-invalid")).toBe("true"))
  expect(within(dialog).getAllByText(/Amount is more than the \$100\.00 left/)[0]).toBeTruthy()
  await user.click(within(dialog).getByRole("button", { name: "Create invoice" }))
  expect(await view.invoices()).toHaveLength(0)
  expect(document.activeElement).toBe(field)

  await user.clear(field)
  await user.click(within(dialog).getByRole("button", { name: "Create invoice" }))
  expect(within(dialog).getAllByText("Enter an amount.")[0]).toBeTruthy()
  expect((await view.read("one")).status).toBe("issued")
})

test("a draft invoice blocks voiding until it's deleted", async () => {
  const view = await open()
  const { user } = view
  await user.click(await find("Create invoice…"))
  await user.click(within(await dialogFor()).getByRole("button", { name: "Create invoice" }))
  await heading("Edit draft")
  const [{ id }] = await view.invoices()

  await act(() => view.router.navigate("/next/quotes/one"))
  await user.click(await find("Void…"))
  let asked = await screen.findByRole("alertdialog", { name: "QUO-0001 can't be voided yet" })
  expect(within(asked).getByRole("link", { name: "Draft invoice" })).toBeTruthy()
  expect(within(asked).queryByRole("button", { name: "Void quote" })).toBeNull()
  await user.click(within(asked).getByRole("button", { name: "Close" }))

  await act(() => view.router.navigate(`/next/invoices/${id}`))
  await user.click(await find("Delete"))
  await act(() => view.router.navigate("/next/quotes/one"))
  expect(await screen.findByText("An invoice was drafted, then deleted")).toBeTruthy()
  await user.click(await find("Void…"))
  asked = await screen.findByRole("alertdialog", { name: "Void QUO-0001?" })
  await user.click(within(asked).getByRole("button", { name: "Void quote" }))
  await waitFor(async () => expect((await view.read("one")).status).toBe("void"))
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 })),
  )
  expect(screen.queryByRole("button", { name: "Create invoice…" })).toBeNull()
})

test("declining asks first and is final", async () => {
  const view = await open()
  const { user } = view
  await user.click(await find("Decline…"))
  const asked = await screen.findByRole("alertdialog", { name: "Decline QUO-0001?" })
  await user.click(within(asked).getByRole("button", { name: "Decline quote" }))
  await waitFor(async () => expect((await view.read("one")).status).toBe("declined"))
  for (const name of ["Accept", "Decline…", "Void…", "Create invoice…"]) {
    expect(screen.queryByRole("button", { name })).toBeNull()
  }
  expect(button("Copy")).toBeTruthy()
})

test("accepting keeps focus on the page", async () => {
  const view = await open()
  await view.user.click(await find("Accept"))
  await waitFor(() => expect(screen.queryByRole("button", { name: "Accept" })).toBeNull())
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }))
})

test("the list searches and filters by state", async () => {
  const view = await open("quotes")
  await act(() =>
    view.store.write((db) => {
      saveDraft(db, { id: "two", type: "quote", party_id: view.client, lines: [] })
      declineQuote(db, "one")
    }),
  )
  const table = await screen.findByRole("table", { name: "Quotes" })
  expect(within(table).getByRole("columnheader", { name: "Valid until" })).toBeTruthy()
  await view.user.type(screen.getByRole("searchbox", { name: "Search quotes" }), "QUO-0001")
  expect(within(screen.getByRole("table")).getAllByRole("row")).toHaveLength(2)
  await view.user.clear(screen.getByRole("searchbox"))
  await view.user.click(screen.getByRole("radio", { name: "Declined" }))
  expect(within(screen.getByRole("table")).getByRole("link", { name: "QUO-0001" })).toBeTruthy()
})

test("the client's page lists quotes and schedules only while their modules are on", async () => {
  const view = await open("clients")
  await act(() =>
    view.store.write((db) => {
      const input = newSchedule(db, { party_id: view.client, today: today() })
      const line = { ...input.lines[0], name: "Support", unit_price: "10" }
      saveSchedule(db, { ...input, name: "Retainer", lines: [line] }, today())
      setModule(db, "recurring", true)
    }),
  )
  await act(() => view.router.navigate(`/next/clients/${view.client}`))
  expect(await screen.findByRole("link", { name: "QUO-0001" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "Retainer" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "New quote" }).getAttribute("href")).toBe(
    `/next/quotes/new?client=${view.client}`,
  )
  expect(screen.getByRole("link", { name: "New recurring invoice" }).getAttribute("href")).toBe(
    `/next/recurring/new?client=${view.client}`,
  )

  await act(() =>
    view.store.write((db) => {
      setModule(db, "quotes", false)
      setModule(db, "recurring", false)
    }),
  )
  await waitFor(() => expect(screen.queryByRole("link", { name: "QUO-0001" })).toBeNull())
  for (const name of ["Retainer", "New quote", "New recurring invoice"]) {
    expect(screen.queryByRole("link", { name })).toBeNull()
  }
})

test("an invoice says where it came from, linked only while the module is on", async () => {
  const view = await open()
  const { user } = view
  await user.click(await find("Create invoice…"))
  await user.click(within(await dialogFor()).getByRole("button", { name: "Create invoice" }))
  await heading("Edit draft")
  const [{ id }] = await view.invoices()
  await act(() => view.router.navigate(`/next/invoices/${id}`))
  await heading("Draft invoice")
  expect(screen.queryByRole("link", { name: "Make recurring" })).toBeNull()
  expect(screen.getAllByRole("link", { name: "QUO-0001" }).length).toBeGreaterThan(0)

  await act(() =>
    view.store.write((db) => {
      setModule(db, "quotes", false)
      setModule(db, "recurring", true)
    }),
  )
  await waitFor(() => expect(screen.queryByRole("link", { name: "QUO-0001" })).toBeNull())
  expect(screen.getByText(/^From quote/).textContent).toBe("From quote QUO-0001")
  expect(screen.getByRole("link", { name: "Make recurring" }).getAttribute("href")).toBe(
    `/next/recurring/new?invoice=${id}`,
  )
})

test("quote defaults are saved with the module's settings", async () => {
  const view = await open("settings/modules")
  const { user } = view
  const form = await screen.findByRole("form", { name: "Quote settings" })
  const days = text("Days a quote is valid", form)
  await user.clear(days)
  await user.type(days, "soon")
  await user.click(within(form).getByRole("button", { name: "Save quote settings" }))
  await waitFor(() => expect(days.getAttribute("aria-invalid")).toBe("true"))
  await user.clear(days)
  await user.type(days, "14")
  await user.type(text("Terms on new quotes", form), "Half up front")
  await user.click(within(form).getByRole("button", { name: "Save quote settings" }))
  await waitFor(async () =>
    expect(await view.store.write((db) => getSetting(db, "quote_valid_days"))).toBe(14),
  )
  expect(await view.store.write((db) => getSetting(db, "quote_terms"))).toBe("Half up front")
})
