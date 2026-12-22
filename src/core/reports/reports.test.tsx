import { act, screen, waitFor, within } from "@testing-library/react"
import type { Database } from "sql.js"
import { Outlet } from "react-router"
import { afterEach, describe, expect, test, vi } from "vitest"
import { issueDocument, saveDraft, type DraftLine } from "../../db/repos/documents"
import { saveExpense, type ExpenseInput } from "../../db/repos/expenses"
import { saveItem } from "../../db/repos/items"
import { saveParty } from "../../db/repos/parties"
import { recordPayment } from "../../db/repos/payments"
import { saveProject } from "../../db/repos/projects"
import {
  agingQuery,
  clientSalesQuery,
  itemSalesQuery,
  profitQuery,
  stockValueQuery,
  timeQuery,
} from "../../db/repos/reports"
import { setModule, setSetting } from "../../db/repos/settings"
import { adjustStock } from "../../db/repos/stock"
import { saveTime } from "../../db/repos/time"
import { routes as homeRoutes } from "../home"
import { formatDate, today } from "../read"
import { routes as settingsRoutes } from "../settings"
import { ModulesContext } from "../modules"
import { renderRoutes, testModules } from "../test-utils"
import { routes } from "."

vi.mock("../csv", async (original) => ({
  ...(await original<typeof import("../csv")>()),
  download: vi.fn(),
}))
const { download } = await import("../csv")

afterEach(() => vi.mocked(download).mockReset())

const open = (path: string) =>
  renderRoutes(
    [
      {
        element: (
          <ModulesContext value={testModules}>
            <Outlet />
          </ModulesContext>
        ),
        children: [...routes, ...homeRoutes, ...settingsRoutes],
      },
    ],
    path,
  )

const year = () => today().slice(0, 4)
const thisYear = () => ({ from: `${year()}-01-01`, to: today() })

const category = (db: Database) =>
  String(db.exec("SELECT id FROM expense_categories ORDER BY name LIMIT 1")[0].values[0][0])

const expense = (db: Database, values: Partial<ExpenseInput>) =>
  saveExpense(db, {
    expense_date: today(),
    amount: 100,
    currency: "USD",
    category_id: category(db),
    miles: null,
    mileage_rate: null,
    supplier_id: null,
    client_id: null,
    project_id: null,
    description: null,
    payment_method: null,
    receipt_path: null,
    is_billable: false,
    ...values,
  })

const line = (values: Partial<DraftLine>): DraftLine => ({
  id: crypto.randomUUID(),
  name: "Work",
  quantity: "1",
  ...values,
})

type View = Awaited<ReturnType<typeof open>>

/** Sales to two clients, one part paid, an expense, a stocked item sold and some time. */
async function seed({ store, client, item }: View) {
  return act(() =>
    store.write((db) => {
      for (const module of ["expenses", "stock", "time"] as const) setModule(db, module, true)
      const other = saveParty(db, { name: '=Initech, "Inc"', is_client: true })
      const widget = saveItem(db, { type: "product", name: "Widget", tracks_stock: true })
      adjustStock(db, { item_id: widget, quantity: "10", unit_cost: "4", note: "Start" })
      const invoice = (party_id: string, lines: Partial<DraftLine>[], currency = "USD") => {
        const id = saveDraft(db, {
          type: "invoice",
          party_id,
          currency,
          issue_date: today(),
          due_date: today(),
          lines: lines.map(line),
        })
        issueDocument(db, id)
        return id
      }
      const first = invoice(client, [
        { item_id: item, quantity: "2", unit_price: "100" },
        { item_id: widget, quantity: "3", unit_price: "10" },
      ])
      invoice(client, [{ unit_price: "50" }])
      invoice(other, [{ unit_price: "25" }])
      recordPayment(db, { document_id: first, amount: 5000, paid_on: today(), method: "ACH" })
      expense(db, { amount: 12000, description: "Desk" })
      const project = saveProject(db, { party_id: client, name: "Site", hourly_rate: "60", currency: "USD", notes: null })
      saveTime(db, {
        project_id: project,
        entry_date: today(),
        minutes: 90,
        description: null,
        hourly_rate: null,
        is_billable: true,
      })
      return { other, widget, project }
    }),
  )
}

const main = () => screen.getByRole("table")
const facts = () => document.querySelector(".nx-report-facts")!.textContent

/** Opens a figure and checks that the records listed add up to it. */
async function addsUp(view: View, name: string | RegExp, amounts: (text: string) => number) {
  const link = await screen.findByRole("link", { name })
  const shown = link.textContent!
  await view.user.click(link)
  await screen.findByRole("link", { name: /^Back to/ })
  const rows = within(await screen.findByRole("table")).getAllByRole("row").slice(1)
  const total = rows.pop()!
  const cells = rows.map((row) => within(row).getAllByRole("cell").at(-1)!.textContent!)
  expect(cells.reduce((sum, text) => sum + amounts(text), 0)).toBe(amounts(shown))
  expect(within(total).getByRole("cell").textContent).toBe(shown)
  return rows.length
}

const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, "")) * 100)
const minutes = (text: string) => {
  const [hours, rest] = text.split(":")
  return Number(hours) * 60 + Number(rest)
}

const csv = async (view: View) => {
  await view.user.click(screen.getByRole("button", { name: "Export CSV" }))
  const [name, text] = vi.mocked(download).mock.lastCall!
  return { name, lines: (text as string).replace("\uFEFF", "").split("\r\n") }
}

test("lists the reports, with Time and Stock only while they're on", async () => {
  const view = await open("reports?basis=cash&currency=USD")
  const link = await screen.findByRole("link", { name: "Profit and loss" })
  expect(link.getAttribute("href")).toBe("/next/reports/profit?basis=cash&currency=USD")
  expect(screen.getByRole("link", { name: "Who owes what" })).toBeTruthy()
  expect(screen.queryByRole("link", { name: "Time by project" })).toBeNull()
  expect(screen.queryByRole("link", { name: "Stock value" })).toBeNull()
  await act(() => view.store.write((db) => setModule(db, "time", true)))
  expect(await screen.findByRole("link", { name: "Time by project" })).toBeTruthy()
})

test("profit shows the query's figures, and they open records that add up", async () => {
  const view = await open("reports")
  await seed(view)
  await view.user.click(await screen.findByRole("link", { name: "Profit and loss" }))
  await screen.findByRole("table", { name: "Profit and loss" })
  const report = await view.store.query(
    profitQuery({ report: "profit", currency: "USD", basis: "invoiced", ...thisYear() }),
  )
  expect(report.total_income.amount).toBe(30500)
  for (const name of [
    "Income, $305.00",
    "Cost of goods sold, $12.00",
    "Gross profit, $293.00",
    "Total expenses, $120.00",
    "Profit, $173.00",
  ]) {
    const full = name.replace(/^Income/, "Total income")
    expect(screen.getByRole("link", { name: full })).toBeTruthy()
  }
  expect(screen.getByText(/don't also record buying it/)).toBeTruthy()
  expect(screen.queryByText(/other currencies/)).toBeNull()
  expect(screen.queryByRole("combobox", { name: "Currency" })).toBeNull()
  expect(document.title).toBe(`Profit and loss ${year()}-01-01 to ${today()} invoiced USD`)
  const file = await csv(view)
  expect(file.name).toBe(`${document.title}.csv`)
  expect(file.lines).toContain("Profit,173.00")
  await addsUp(view, "Total income, $305.00", cents)
  await view.user.click(screen.getByRole("link", { name: "Back to Profit and loss" }))
  await addsUp(view, "Profit, $173.00", cents)
})

test("who owes what, with links to clients", async () => {
  const view = await open("reports/aging")
  const { other } = await seed(view)
  await screen.findByRole("table", { name: "Owed by client" })
  const report = await view.store.query(
    agingQuery({ report: "aging", currency: "USD", today: today() }),
  )
  expect(report.totals.total.amount).toBe(25500)
  expect(screen.getByRole("link", { name: '=Initech, "Inc"' }).getAttribute("href")).toBe(
    `/next/clients/${other}`,
  )
  expect(screen.queryByRole("combobox", { name: "Period" })).toBeNull()
  expect(facts()).toContain(`As of ${formatDate(today())}`)
  expect((await csv(view)).lines.join("\n")).toContain(`"'=Initech, ""Inc""",25.00`)
  expect(await addsUp(view, "All clients: Total, $255.00", cents)).toBe(3)
})

test("sales by client", async () => {
  const view = await open("reports/clients")
  await seed(view)
  await screen.findByRole("table", { name: "Sales by client" })
  const report = await view.store.query(
    clientSalesQuery({ report: "clients", currency: "USD", ...thisYear() }),
  )
  expect(report.total.net.amount).toBe(30500)
  expect(screen.getByRole("link", { name: "Net sales, Globex, $280.00" })).toBeTruthy()
  expect((await csv(view)).lines).toContain("Total,3,305.00,0.00,305.00,USD")
  expect(await addsUp(view, "Net sales, all clients, $305.00", cents)).toBe(3)
})

test("sales by item, quantities included", async () => {
  const view = await open("reports/items")
  await seed(view)
  await screen.findByRole("table", { name: "Sales by item" })
  const report = await view.store.query(
    itemSalesQuery({ report: "items", currency: "USD", ...thisYear() }),
  )
  expect(report.total.gross!.amount).toBe(1800)
  expect(screen.getByRole("link", { name: "Quantity, Widget, 3" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "Gross profit, Widget, $18.00" })).toBeTruthy()
  await addsUp(view, "Net sales, all items, $305.00", cents)
  await view.user.click(screen.getByRole("link", { name: "Back to Sales by item" }))
  await addsUp(view, "Quantity, Widget, 3", Number)
})

test("time, with its records and the way to bill it", async () => {
  const view = await open("reports")
  const { project } = await seed(view)
  await view.user.click(await screen.findByRole("link", { name: "Time by project" }))
  await screen.findByRole("table", { name: "Time by project" })
  const report = await view.store.query(timeQuery({ report: "time", ...thisYear() }))
  expect(report.total.unbilled.amount).toBe(90)
  expect(screen.getByRole("link", { name: "Unbilled worth, Site, $90.00" })).toBeTruthy()
  expect(screen.getByRole("link", { name: "Bill Globex for Site" }).getAttribute("href")).toBe(
    `/next/bill?client=${view.client}`,
  )
  expect((await csv(view)).lines).toContain("Site,Globex,90,90,0,90,90.00,USD")
  await addsUp(view, "Unbilled, all projects, 1:30", minutes)
  expect(screen.getByRole("link", { name: /^Time / }).getAttribute("href")).toBe(
    `/next/time/projects/${project}`,
  )
})

test("stock value on a date, today at the latest", async () => {
  const view = await open("reports/stock")
  const { widget } = await seed(view)
  await screen.findByRole("table", { name: "Stock value by item" })
  const report = await view.store.query(stockValueQuery({ report: "stock", on: today() }))
  expect(report.total.amount).toBe(2800)
  expect(screen.getByRole("link", { name: "Widget" }).getAttribute("href")).toBe(
    `/next/stock/${widget}`,
  )
  expect((await csv(view)).lines).toContain("Widget,,7,,4,28.00,USD")
  await addsUp(view, "Total value, $28.00", cents)
  await view.user.click(screen.getByRole("link", { name: "Back to Stock value" }))
  await addsUp(view, "On hand, Widget, 7", Number)

  await act(() => view.router.navigate("/next/reports/stock?on=2999-01-01"))
  expect(await screen.findByText("Choose today or an earlier date.")).toBeTruthy()
  expect(screen.queryByRole("table")).toBeNull()
})

test.each([
  ["reports/time", "Time is off"],
  ["reports/stock", "Stock is off"],
  ["reports/records?report=time&figure=minutes", "Time is off"],
])("%s with the module off says so", async (path, title) => {
  await open(path)
  expect(await screen.findByRole("heading", { level: 1, name: title })).toBeTruthy()
})

test("records of a page that's off have no link, and profit still counts them", async () => {
  const view = await open("reports/profit")
  await seed(view)
  await act(() => view.store.write((db) => setModule(db, "expenses", false)))
  await addsUp(view, "Total expenses, $120.00", cents)
  expect(within(main()).getByRole("cell", { name: "Expense" })).toBeTruthy()
  expect(within(main()).queryByRole("link")).toBeNull()
})

describe("the address", () => {
  test("is carried between a report, its records and the list", async () => {
    const view = await open("reports/clients?period=all_time&currency=USD")
    await seed(view)
    await screen.findByRole("table", { name: "Sales by client" })
    expect(facts()).toContain(`Up to ${formatDate(today())}`)
    expect(document.body.textContent).not.toContain("0001")
    const all = screen.getByRole("link", { name: "All reports" })
    expect(all.getAttribute("href")).toBe("/next/reports?period=all_time&currency=USD")
    await view.user.click(screen.getByRole("link", { name: "Net sales, all clients, $305.00" }))
    const back = await screen.findByRole("link", { name: "Back to Sales by client" })
    expect(back.getAttribute("href")).toBe("/next/reports/clients?period=all_time&currency=USD")
    expect((await csv(view)).name).toBe(`Net sales up to ${today()} invoiced USD.csv`)
  })

  test("offers a currency once there are two, and keeps each apart", async () => {
    const view = await open("reports/profit?currency=EUR")
    await seed(view)
    await act(() =>
      view.store.write((db) => {
        const id = saveDraft(db, {
          type: "invoice",
          party_id: view.client,
          currency: "EUR",
          issue_date: today(),
          lines: [line({ unit_price: "9" })],
        })
        issueDocument(db, id)
      }),
    )
    expect(await screen.findByRole("link", { name: "Total income, €9.00" })).toBeTruthy()
    expect(screen.getByRole("combobox", { name: "Currency" })).toBeTruthy()
    expect(screen.getByText("Costs are kept in USD, so this EUR report has none.")).toBeTruthy()
    await act(() => view.router.navigate("/next/reports/profit"))
    expect(await screen.findByText(/other currencies are counted here, in USD/)).toBeTruthy()
  })

  test("falls back on a report when it's wrong", async () => {
    const view = await open("reports/profit?period=x&basis=y&currency=z&year=q")
    await seed(view)
    expect(await screen.findByRole("link", { name: "Profit, $173.00" })).toBeTruthy()
    expect(facts()).toContain("Income counted when invoiced · USD")
  })

  test("shows the error and no figures for dates the wrong way round", async () => {
    const view = await open("reports/profit?period=custom&from=2026-05-02&to=2026-05-01")
    expect(await screen.findByText("Choose a date on or after From.")).toBeTruthy()
    expect(screen.queryByRole("table")).toBeNull()
    expect((screen.getByRole("button", { name: "Export CSV" }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    await view.user.click(screen.getByRole("link", { name: "All reports" }))
  })

  test("custom dates start from the ones on screen and are used", async () => {
    const view = await open("reports/clients")
    await seed(view)
    await view.user.click(await screen.findByRole("combobox", { name: "Period" }))
    await view.user.click(await screen.findByRole("option", { name: "Custom dates" }))
    const search = new URLSearchParams(view.router.state.location.search)
    expect(Object.fromEntries(search)).toEqual({ period: "custom", ...thisYear() })
    expect(screen.getByRole("group", { name: "From" })).toBeTruthy()
    expect(screen.getByRole("link", { name: "Net sales, all clients, $305.00" })).toBeTruthy()
  })

  test.each([
    "",
    "report=nope&figure=profit",
    "report=export&figure=profit",
    "report=profit",
    "report=profit&figure=nope",
    "report=profit&figure=%E0%A4%A",
    "report=profit&figure=profit&period=x",
    "report=profit&figure=profit&basis=x",
    "report=profit&figure=profit&currency=XXX",
    "report=profit&figure=profit&period=custom&from=2026-02-30",
    "report=profit&figure=profit&period=custom&from=2026-02-02&to=2026-02-01",
    "report=year&figure=receipts&year=20x6",
    "report=clients&figure=net&on=2999-01-01",
  ])("records of %j are not found", async (search) => {
    await open(`reports/records?${search}`)
    expect(await screen.findByRole("heading", { name: "Figure not found" })).toBeTruthy()
  })
})

test("a long list is paged, and all of it prints, exports and adds up", async () => {
  const view = await open("reports/records?report=profit&figure=profit")
  await act(() =>
    view.store.write((db) => {
      for (let i = 0; i < 60; i++) expense(db, {})
      expense(db, { amount: 500, description: "=1+1" })
    }),
  )
  expect(await screen.findByText("Total of 61 records")).toBeTruthy()
  expect(within(main()).getAllByRole("row")).toHaveLength(52)
  act(() => void window.dispatchEvent(new Event("beforeprint")))
  expect(within(main()).getAllByRole("row")).toHaveLength(63)
  act(() => void window.dispatchEvent(new Event("afterprint")))
  expect(within(main()).getAllByRole("row")).toHaveLength(52)
  const { lines } = await csv(view)
  expect(lines).toHaveLength(63)
  // A formula is disarmed and a negative amount stays a number.
  expect(lines.join("\n")).toContain("Expense,,,'=1+1,-5.00")
  expect(lines.at(-1)).toBe(",,,,Total,-65.00")
})

test("Settings chooses which basis reports start with", async () => {
  const view = await open("settings/invoices")
  await view.user.click(await screen.findByRole("combobox", { name: "When income counts" }))
  await view.user.click(await screen.findByRole("option", { name: "When paid" }))
  await view.user.click(screen.getByRole("button", { name: "Save" }))
  await screen.findAllByText("Invoicing settings saved")
  await seed(view)
  await act(() => view.router.navigate("/next/reports/profit"))
  expect(await screen.findByRole("link", { name: "Total income, $50.00" })).toBeTruthy()
  expect(facts()).toContain("Income counted when paid")
  await act(() => view.store.write((db) => setSetting(db, "report_basis", "invoiced")))
  expect(await screen.findByRole("link", { name: "Total income, $305.00" })).toBeTruthy()
})

describe("home", () => {
  test("a month opens Sales by client with the same net", async () => {
    const view = await open("")
    await seed(view)
    const chart = within(await screen.findByRole("region", { name: "Sales by month" }))
    await view.user.click(chart.getByRole("link", { name: /\$305\.00, 3 sales$/ }))
    expect(
      await screen.findByRole("link", { name: "Net sales, all clients, $305.00" }),
    ).toBeTruthy()
    expect(view.router.state.location.search).toContain(`from=${today().slice(0, 7)}-01`)
  })

  test.each([0, 40])("a top client opens the same figure, %i days ahead", async (ahead) => {
    const view = await open("")
    await seed(view)
    const date = new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10)
    await act(() =>
      view.store.write((db) => {
        const id = saveDraft(db, {
          type: "invoice",
          party_id: view.client,
          currency: "USD",
          issue_date: ahead ? date : "2019-01-01",
          lines: [line({ unit_price: "1000" })],
        })
        issueDocument(db, id)
      }),
    )
    const top = within(await screen.findByRole("region", { name: "Top clients" }))
    await view.user.click(await top.findByRole("link", { name: "Sales to Globex, $1,280.00" }))
    await waitFor(() => expect(view.router.state.location.pathname).toBe("/next/reports/clients"))
    expect(
      await screen.findByRole("link", { name: "Net sales, Globex, $1,280.00" }),
    ).toBeTruthy()
  })
})
