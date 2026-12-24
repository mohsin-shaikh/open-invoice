import { act, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { toast } from "@ui-sdk/react/toast"
import userEvent from "@testing-library/user-event"
import { Outlet } from "react-router"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { ModulesContext } from "../../core/modules"
import { today } from "../../core/read"
import { routes as settingsRoutes } from "../../core/settings"
import { renderRoutes } from "../../core/test-utils"
import { noReceipts } from "../../db/receipts"
import { saveDraft } from "../../db/repos/documents"
import {
  categoriesQuery,
  expensesQuery,
  saveExpense,
  type ExpenseInput,
} from "../../db/repos/expenses"
import { saveParty } from "../../db/repos/parties"
import { saveProject } from "../../db/repos/projects"
import { getSetting, setModule, setSetting } from "../../db/repos/settings"
import type { Store } from "../../db/store"
import { expenses } from "."

beforeEach(() => {
  let made = 0
  URL.createObjectURL = vi.fn(() => `blob:test/${++made}`)
  URL.revokeObjectURL = vi.fn()
})

afterEach(() => {
  toast.dismiss()
  vi.restoreAllMocks()
})

const routes = [
  {
    element: (
      <ModulesContext value={[expenses]}>
        <Outlet />
      </ModulesContext>
    ),
    children: [...expenses.routes, ...settingsRoutes, { path: "clients/:id", element: <p /> }],
  },
]

const read = <T,>(store: Store, query: { read: (db: never) => T }) =>
  store.query({ key: "test", areas: [], read: query.read as never }) as Promise<T>
const saved = (store: Store) => read(store, expensesQuery())

const PDF = "%PDF-1.7\n"
const PNG = "\x89PNG\r\n\x1a\n png"
const file = (name: string, text = PDF, type = "application/pdf") =>
  new File([Uint8Array.from(text, (char) => char.charCodeAt(0))], name, { type })

async function open(path = "expenses/new") {
  const view = await renderRoutes(routes, "clients/none")
  await view.store.write((db) => setModule(db, "expenses", true))
  const categories = await read(view.store, categoriesQuery())
  const category = (name: string) => categories.find((found) => found.name === name)!.id
  const add = (changes: Partial<ExpenseInput> = {}) =>
    view.store.write((db) =>
      saveExpense(db, {
        expense_date: "2026-11-05",
        amount: 1250,
        currency: "USD",
        miles: null,
        mileage_rate: null,
        category_id: category("Supplies"),
        supplier_id: null,
        client_id: null,
        project_id: null,
        description: "Paper",
        payment_method: null,
        receipt_path: null,
        is_billable: false,
        ...changes,
      }),
    )
  const go = (to: string) => act(() => view.router.navigate(`/next/${to}`))
  await go(path)
  return { ...view, category, add, go }
}

type View = Awaited<ReturnType<typeof open>>

const box = (name: string | RegExp) => screen.findByRole<HTMLInputElement>("textbox", { name })
const button = (name: string | RegExp) => screen.findByRole("button", { name })
const press = async (view: View, name: string | RegExp) => view.user.click(await button(name))
const combo = (name: string | RegExp) => screen.findByRole("combobox", { name })

async function pick(view: View, name: string, option: string | RegExp) {
  await view.user.click(await combo(name))
  await view.user.click(await screen.findByRole("option", { name: option }))
}

const upload = async (chosen: File) => {
  await screen.findByRole("button", { name: /^(Choose|Replace) file$/ })
  const input = document.querySelector<HTMLInputElement>(
    'input[type="file"]:not([capture])',
  )!
  await userEvent.setup({ applyAccept: false, pointerEventsCheck: 0 }).upload(input, chosen)
}

async function fill(view: View, amount = "12.50") {
  await view.user.type(await box("Amount (USD)"), amount)
  await pick(view, "Category", "Supplies")
}

const listed = () => screen.findByRole("heading", { level: 1, name: "Expenses" })

test("an expense is added with a new supplier", async () => {
  const view = await open()
  const { user, store } = view
  await fill(view)
  expect(screen.getByText("Schedule C line 22")).toBeTruthy()
  await user.type(await combo("Supplier"), "Staples")
  await user.click(await screen.findByRole("option", { name: "Create “Staples”" }))
  await user.type(await box("Description"), "Paper")
  const save = await button("Save")
  fireEvent.click(save)
  fireEvent.click(save)

  await listed()
  expect(await saved(store)).toMatchObject([
    {
      amount: 1250,
      currency: "USD",
      description: "Paper",
      supplier_name: "Staples",
      expense_date: today(),
      is_billable: false,
      receipt_path: null,
    },
  ])
  expect(await saved(store)).toHaveLength(1)
})

test("problems show beside their fields and the first is focused", async () => {
  const view = await open()
  await press(view, "Save")
  const amount = await box("Amount (USD)")
  expect(document.activeElement).toBe(amount)
  expect(amount.getAttribute("aria-invalid")).toBe("true")
  expect(screen.getByText("Choose a category.")).toBeTruthy()
})

test("billable needs a client", async () => {
  const view = await open()
  await fill(view)
  await view.user.click(screen.getByRole("checkbox", { name: "Billable to the client" }))
  await press(view, "Save")
  expect(screen.getByText("Choose the client to bill.")).toBeTruthy()
  expect(document.activeElement).toBe(await combo("Client"))
  expect(await saved(view.store)).toHaveLength(0)
  await pick(view, "Client", /Globex/)
  await press(view, "Save")
  await listed()
  expect(await saved(view.store)).toMatchObject([{ is_billable: true, client_name: /./ }])
})

test("save and add another keeps the date", async () => {
  const view = await open()
  const day = () => screen.getByRole("spinbutton", { name: /day/i })
  await fill(view)
  await view.user.click(day())
  await view.user.keyboard("{ArrowUp}")
  const value = day().getAttribute("aria-valuenow")
  await press(view, "Save and add another")
  await waitFor(async () => expect((await box("Amount (USD)")).value).toBe(""))
  expect(day().getAttribute("aria-valuenow")).toBe(value)
  expect(await saved(view.store)).toHaveLength(1)
  expect(document.activeElement).toBe(screen.getByRole("heading", { level: 1 }))
})

test("leaving with changes asks first", async () => {
  const view = await open()
  await view.user.type(await box("Description"), "Taxi")
  await press(view, "Cancel")
  expect(await screen.findByRole("alertdialog", { name: "Leave without saving?" })).toBeTruthy()
})

describe("mileage", () => {
  test("without a saved rate, asks for one and keeps it", async () => {
    const view = await open()
    const { user, store } = view
    await user.click(await screen.findByRole("radio", { name: "Mileage" }))
    expect(screen.getByText(/No rate is saved yet/)).toBeTruthy()
    expect(screen.getByText("Schedule C line 9")).toBeTruthy()
    expect(screen.getByRole("checkbox", { name: "Keep this rate for next time" })).toBeTruthy()
    await user.type(await box("Miles"), "12.5")
    await user.type(await box("Rate per mile (USD)"), "0.70")
    expect(screen.getByText("$8.75")).toBeTruthy()
    await press(view, "Save")
    await listed()
    expect(await saved(store)).toMatchObject([
      { amount: 875, miles: "12.5", mileage_rate: "0.70", category_name: "Car and truck" },
    ])
    expect(await store.write((db) => getSetting(db, "mileage_rate"))).toBe("0.70")
  })

  test("starts from the saved rate, and leaves it alone", async () => {
    const view = await open("expenses")
    await view.store.write((db) => setSetting(db, "mileage_rate", "0.5"))
    await view.go("expenses/new")
    await view.user.click(await screen.findByRole("radio", { name: "Mileage" }))
    const rate = await box("Rate per mile (USD)")
    expect(rate.value).toBe("0.5")
    expect(screen.queryByRole("checkbox", { name: /Keep this rate/ })).toBeNull()
    await view.user.type(await box("Miles"), "10")
    await view.user.clear(rate)
    await view.user.type(rate, "1")
    await press(view, "Save")
    await listed()
    expect(await saved(view.store)).toMatchObject([{ amount: 1000 }])
    expect(await view.store.write((db) => getSetting(db, "mileage_rate"))).toBe("0.5")
  })
})

test("a project sets the client, and shows only while Time is on", async () => {
  const view = await open("expenses")
  await view.store.write((db) => {
    saveProject(db, {
      party_id: view.client,
      name: "Website",
      hourly_rate: null,
      currency: null,
      notes: null,
    })
  })
  await view.go("expenses/new")
  await fill(view)
  expect(screen.queryByRole("combobox", { name: "Project" })).toBeNull()
  await act(() => view.store.write((db) => setModule(db, "time", true)))
  await pick(view, "Project", /Website/)
  await press(view, "Save")
  await listed()
  expect(await saved(view.store)).toMatchObject([
    { project_name: "Website", client_id: view.client },
  ])
})

describe("receipts", () => {
  const path = /^receipts\/\d{4}-\d{2}-\d{2} Supplies [0-9a-f]{4}\.pdf$/

  test("asks for the folder from the click, then writes on save only", async () => {
    const view = await open()
    await fill(view)
    await upload(file("bill.pdf"))
    expect(await screen.findByText(/can't see which folder books\.db is in/)).toBeTruthy()
    await press(view, "Choose folder…")
    await waitFor(() => expect(screen.queryByRole("button", { name: "Choose folder…" })).toBeNull())
    expect(document.activeElement?.textContent).toMatch(/file$/)
    expect(view.folder.files().size).toBe(0)
    await press(view, "Save")
    await listed()
    expect(view.folder.files().size).toBe(1)
    expect((await saved(view.store))[0].receipt_path).toMatch(path)
  })

  test.each([
    ["wrong_folder", /doesn't hold books\.db/],
    ["denied", /wasn't allowed/],
    ["cancelled", /No folder was chosen/],
  ] as const)("says why connecting came to %s", async (answer, message) => {
    const view = await open()
    view.folder.answer = answer
    await upload(file("bill.pdf"))
    await press(view, "Choose folder…")
    expect(await screen.findByText(message)).toBeTruthy()
    expect(await button("Choose folder…")).toBeTruthy()
  })

  test("asks to allow a folder it knows, and saves without the receipt if told to", async () => {
    const view = await open()
    view.folder.access = "permission"
    await fill(view)
    await upload(file("bill.pdf"))
    expect(await button("Allow access")).toBeTruthy()
    await press(view, "Save")
    expect(await screen.findByText(/needs permission.*without this receipt/)).toBeTruthy()
    expect(await saved(view.store)).toHaveLength(0)
    await press(view, "Don't attach this file")
    await press(view, "Save")
    await listed()
    expect(await saved(view.store)).toMatchObject([{ receipt_path: null }])
  })

  test.each([
    ["a disguised file", file("page.pdf", "<html>"), false, /named to match/],
    ["a failed write", file("bill.pdf"), true, /couldn't be read or written/],
  ])("%s is refused and nothing is saved", async (_, chosen, failWrites, message) => {
    const view = await open()
    view.folder.access = "ready"
    view.folder.failWrites = failWrites
    await fill(view)
    await upload(chosen)
    await press(view, "Save")
    expect(await screen.findByText(message)).toBeTruthy()
    expect(view.folder.files().size).toBe(0)
    expect(await saved(view.store)).toHaveLength(0)
  })

  test("trying again after the expense failed doesn't write a second copy", async () => {
    const view = await open()
    view.folder.access = "ready"
    await fill(view)
    await upload(file("bill.pdf"))
    const real = view.store.write
    const save = vi.spyOn(view.store.receipts, "save")
    vi.spyOn(console, "error").mockImplementation(() => {})
    view.store.write = () => Promise.reject(new Error("no"))
    await press(view, "Save")
    expect(await screen.findByText("Couldn't save. Try again.")).toBeTruthy()
    view.store.write = real
    await press(view, "Save")
    await listed()
    expect(save).toHaveBeenCalledTimes(1)
    expect(view.folder.files().size).toBe(1)
  })

  test("a saved image is shown and its URL revoked on leaving", async () => {
    const view = await open("expenses")
    view.folder.access = "ready"
    view.folder.put("a.png", Uint8Array.from(PNG, (c) => c.charCodeAt(0)))
    const id = await view.add({ receipt_path: "receipts/a.png" })
    await view.go(`expenses/${id}`)
    const image = await screen.findByRole("img", { name: "Receipt" })
    const url = image.getAttribute("src")
    await view.go("expenses")
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(url)
  })

  test("a PDF opens in a new tab, and taking it off keeps the file", async () => {
    const view = await open("expenses")
    view.folder.access = "ready"
    view.folder.put("a.pdf", Uint8Array.from(PDF, (c) => c.charCodeAt(0)))
    const id = await view.add({ receipt_path: "receipts/a.pdf" })
    await view.go(`expenses/${id}`)
    const link = await screen.findByRole("link", { name: "Open receipt" })
    expect(link.getAttribute("target")).toBe("_blank")
    expect(screen.getByRole("link", { name: "Download receipt" }).getAttribute("download")).toBe(
      "a.pdf",
    )
    await press(view, "Remove receipt")
    expect(screen.getByText(/comes off when you save/)).toBeTruthy()
    expect(document.activeElement?.textContent).toBe("Keep receipt")
    await press(view, "Save")
    await listed()
    expect(await saved(view.store)).toMatchObject([{ receipt_path: null }])
    expect(view.folder.files().has("a.pdf")).toBe(true)
  })

  test("a missing receipt is said where it would be", async () => {
    const view = await open("expenses")
    view.folder.access = "ready"
    const id = await view.add({ receipt_path: "receipts/gone.pdf" })
    await view.go(`expenses/${id}`)
    expect(await screen.findByText(/isn't in the receipts folder/)).toBeTruthy()
    expect(await button("Try again")).toBeTruthy()
  })

  test("a browser without folders says which to use", async () => {
    const view = await open("expenses")
    view.store.receipts = noReceipts
    await view.go("expenses/new")
    expect(await screen.findByText("Receipts need Chrome or Edge.")).toBeTruthy()
  })
})

test("an expense on an invoice names it and locks what was billed", async () => {
  const view = await open("expenses")
  const id = await view.add({ client_id: view.client, is_billable: true })
  await view.store.write((db) =>
    saveDraft(db, {
      id: "bill",
      type: "invoice",
      party_id: view.client,
      lines: [
        {
          id: "l1",
          name: "Paper",
          quantity: "1",
          unit_price: "12.50",
          billed: { time: [], expenses: [id] },
        },
      ],
    }),
  )
  expect(await screen.findByRole("link", { name: "a draft" })).toBeTruthy()
  await view.user.click(await button(/^Actions for Paper/))
  expect(await screen.findByRole("menuitem", { name: "Open" })).toBeTruthy()
  expect(screen.queryByRole("menuitem", { name: "Delete" })).toBeNull()
  await view.go(`expenses/${id}`)
  const link = await screen.findByRole("link", { name: "a draft invoice" })
  expect(link.getAttribute("href")).toBe("/next/invoices/bill")
  expect((await box("Amount (USD)")).disabled).toBe(true)
  expect(((await combo("Client")) as HTMLInputElement).disabled).toBe(true)
  expect(screen.getByRole("checkbox", { name: "Billable to the client" }).matches("[data-disabled]"))
    .toBe(true)
  await view.user.type(await box("Description"), "work")
  await press(view, "Save")
  await listed()
  expect(await saved(view.store)).toMatchObject([{ description: "Paperwork", amount: 1250 }])
})

test("delete can be undone", async () => {
  const view = await open("expenses")
  await view.add()
  await view.user.click(await button(/^Actions for Paper/))
  await view.user.click(await screen.findByRole("menuitem", { name: "Delete" }))
  await screen.findByText("No expenses yet")
  await press(view, "Undo")
  expect(await screen.findByRole("link", { name: "Paper" })).toBeTruthy()
})

test("filters narrow the list and the totals, and CSV has what's shown", async () => {
  const view = await open("expenses")
  const { user } = view
  await view.add()
  await view.add({ description: "Lunch", amount: 2000, category_id: view.category("Meals") })
  await view.add({ description: "Train", amount: 500, currency: "EUR", expense_date: "2026-10-01" })
  const client = await view.store.write((db) => saveParty(db, { name: "Hooli", is_client: true }))
  await view.add({ description: "Hosting", amount: 100, client_id: client, is_billable: true })
  const rows = () =>
    within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("link")[0].textContent)
  const total = () => document.querySelector(".nx-expense-total")!.textContent

  await screen.findByRole("link", { name: "Train" })
  expect(total()).toBe("Total shown: €5.00 · $33.50")
  await pick(view, "Period", "November 2026")
  expect(total()).toBe("Total shown: $33.50")
  await pick(view, "Category", "Meals")
  expect(rows()).toEqual(["Lunch"])
  expect(view.router.state.location.search).toContain("period=2026-11")
  await pick(view, "Category", "All categories")
  await user.click(screen.getByRole("radio", { name: "To bill" }))
  expect(rows()).toEqual(["Hosting"])
  expect(total()).toBe("Total shown: $1.00")

  let csv: Blob | undefined
  URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
    csv = blob as Blob
    return "blob:csv"
  })
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  await press(view, "Export CSV")
  const text = await new Promise<string>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.readAsText(csv!)
  })
  expect(text.split("\r\n")).toHaveLength(2)
  expect(text).toContain("2026-11-05,Hosting,Supplies,22,,Hooli,,,USD,1.00,,,Yes,,")
})

test("categories are added, changed, archived and restored, and the rate saved", async () => {
  const view = await open("settings/modules")
  const { user, store } = view
  const names = async () => (await read(store, categoriesQuery())).map((found) => found.name)

  await user.type(await box(/^Mileage rate/), "abc")
  await press(view, "Save mileage rate")
  expect(await screen.findByText("Rate per mile must be a number such as 0.70")).toBeTruthy()
  await user.clear(await box(/^Mileage rate/))
  await user.type(await box(/^Mileage rate/), "0.70")
  await press(view, "Save mileage rate")
  await waitFor(async () =>
    expect(await store.write((db) => getSetting(db, "mileage_rate"))).toBe("0.70"),
  )

  await press(view, "Add category")
  let dialog = await screen.findByRole("dialog", { name: "New category" })
  await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Software")
  await user.type(within(dialog).getByRole("textbox", { name: "Schedule C line" }), "27b")
  await user.click(within(dialog).getByRole("button", { name: "Save" }))
  await waitFor(async () => expect(await names()).toContain("Software"))

  await press(view, "Edit category Software")
  dialog = await screen.findByRole("dialog", { name: "Edit category Software" })
  await user.clear(within(dialog).getByRole("textbox", { name: "Name" }))
  await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Apps")
  await user.click(within(dialog).getByRole("button", { name: "Save" }))

  await press(view, "Archive category Apps")
  await waitFor(async () => expect(await names()).not.toContain("Apps"))
  expect(document.activeElement?.textContent).toBe("Add category")
  await user.click(await screen.findByRole("switch", { name: "Show archived categories" }))
  await press(view, "Restore category Apps")
  await waitFor(async () => expect(await names()).toContain("Apps"))
})
