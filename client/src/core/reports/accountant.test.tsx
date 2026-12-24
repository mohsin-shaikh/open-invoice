import { act, screen, waitFor, within } from "@testing-library/react"
import { Outlet } from "react-router"
import { afterEach, describe, expect, test, vi } from "vitest"
import { issueDocument, newCreditNote, saveDraft, type DraftLine } from "../../db/repos/documents"
import { saveExpense, type ExpenseInput } from "../../db/repos/expenses"
import { saveParty } from "../../db/repos/parties"
import { exportQuery, taxQuery, yearQuery } from "../../db/repos/reports"
import { setModule } from "../../db/repos/settings"
import { toCsv } from "../csv"
import { ModulesContext } from "../modules"
import { today } from "../read"
import { renderRoutes, testModules } from "../test-utils"
import { readZip } from "../test-zip"
import { routes } from "."
import { zipName } from "./zipName"

vi.mock("../csv", async (original) => ({
  ...(await original<typeof import("../csv")>()),
  download: vi.fn(),
}))
const { download } = await import("../csv")

afterEach(() => {
  vi.mocked(download).mockReset()
  vi.useRealTimers()
})

const open = (path: string) =>
  renderRoutes(
    [
      {
        element: (
          <ModulesContext value={testModules}>
            <Outlet />
          </ModulesContext>
        ),
        children: routes,
      },
    ],
    path,
  )

type View = Awaited<ReturnType<typeof open>>

const year = () => Number(today().slice(0, 4))
const thisYear = () => ({ from: `${year()}-01-01`, to: today() })

/** Taxed and untaxed sales, a credit, mileage, and contractors over and under the threshold. */
async function seed({ store, client, tax, item }: View) {
  return act(() =>
    store.write((db) => {
      setModule(db, "expenses", true)
      const texan = saveParty(db, {
        name: "Initech",
        is_client: true,
        addresses: [{ kind: "billing", line1: "2 Elm St", city: "Reno", state: "nv" }],
      })
      const line = (values: Partial<DraftLine>): DraftLine => ({
        id: crypto.randomUUID(),
        name: "Work",
        quantity: "1",
        ...values,
      })
      const invoice = (party_id: string, lines: Partial<DraftLine>[]) => {
        const id = saveDraft(db, {
          type: "invoice",
          party_id,
          issue_date: today(),
          due_date: today(),
          lines: lines.map(line),
        })
        issueDocument(db, id)
        return id
      }
      const taxed = invoice(texan, [
        { item_id: item, unit_price: "1000", tax_group_id: tax },
        { unit_price: "50" },
      ])
      invoice(client, [{ item_id: item, unit_price: "200", tax_group_id: tax }])
      const credit = newCreditNote(db, { document_id: taxed, today: today() })
      const id = saveDraft(db, { ...credit, lines: [credit.lines[1]] })
      issueDocument(db, id)

      const category = String(
        db.exec("SELECT id FROM expense_categories WHERE schedule_c_line = '8'")[0].values[0][0],
      )
      const supplier = (name: string) =>
        saveParty(db, { name, is_supplier: true, is_contractor_1099: true })
      const expense = (values: Partial<ExpenseInput>) =>
        saveExpense(db, {
          expense_date: today(),
          amount: 100,
          currency: "USD",
          category_id: category,
          miles: null,
          mileage_rate: null,
          supplier_id: null,
          client_id: null,
          project_id: null,
          description: null,
          payment_method: "Check",
          receipt_path: null,
          is_billable: false,
          ...values,
        })
      const over = supplier("Ada")
      const under = supplier("Brook")
      expense({ supplier_id: over, amount: 200000 })
      expense({ supplier_id: under, amount: 199999 })
      expense({ supplier_id: under, amount: 500000, payment_method: "PayPal" })
      expense({ miles: "120", mileage_rate: "0.7", amount: 8400 })
      expense({ supplier_id: over, amount: 60000, expense_date: `${year() - 1}-05-01` })
      return { over, under }
    }),
  )
}

const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, "")) * 100)

/** Opens a figure, checks that the records listed add up to it, and comes back. */
async function addsUp(view: View, name: string, amounts = cents) {
  const link = await screen.findByRole("link", { name: new RegExp(`^${name}, `) })
  const shown = link.textContent!
  await view.user.click(link)
  const back = await screen.findByRole("link", { name: /^Back to/ })
  const rows = within(await screen.findByRole("table")).getAllByRole("row").slice(1)
  const total = rows.pop()!
  const cells = rows.map((row) => within(row).getAllByRole("cell").at(-1)!.textContent!)
  expect(cells.reduce((sum, text) => sum + amounts(text), 0)).toBe(amounts(shown))
  expect(within(total).getByRole("cell").textContent).toBe(shown)
  await view.user.click(back)
}

const exported = async (view: View) => {
  await view.user.click(screen.getByRole("button", { name: "Export CSV" }))
  const [name, text] = vi.mocked(download).mock.lastCall!
  return { name, lines: (text as string).replace("\uFEFF", "").split("\r\n") }
}

const table = async (name: string) => within(await screen.findByRole("table", { name }))

test("the list offers the three reports for an accountant", async () => {
  const view = await open("reports?basis=cash")
  const link = await screen.findByRole("link", { name: "Sales tax" })
  expect(link.getAttribute("href")).toBe("/next/reports/tax?basis=cash")
  expect(screen.getByRole("link", { name: "Year-end" })).toBeTruthy()
  await view.user.click(screen.getByRole("link", { name: "Everything for an accountant" }))
  expect(await screen.findByRole("button", { name: "Download ZIP" })).toBeTruthy()
})

describe("sales tax", () => {
  test("shows the query's figures, which open records that add up", async () => {
    const view = await open("reports/tax")
    await seed(view)
    const report = await view.store.query(
      taxQuery({ report: "tax", currency: "USD", basis: "invoiced", ...thisYear() }),
    )
    const money = (amount: number) =>
      (amount / 100).toLocaleString("en-US", { style: "currency", currency: "USD" })

    const rates = await table("Sales tax by rate")
    const total = money(report.total.tax.amount)
    expect(rates.getByRole("link", { name: `Total tax, ${total}` })).toBeTruthy()
    for (const rate of report.rates) {
      const name = `${rate.name} ${rate.rate}%: Tax, ${money(rate.tax.amount)}`
      expect(rates.getByRole("link", { name })).toBeTruthy()
    }
    const states = await table("Sales tax by state")
    for (const row of report.states) {
      const name = `${row.name}: Sales, ${money(row.sales.amount)}`
      expect(states.getByRole("link", { name })).toBeTruthy()
    }
    expect(report.states.map((row) => row.name)).toEqual(["NV", "TX"])

    for (const name of ["Total tax", "State tax", "City 1.125%: Taxable sales", "State 6.25%: Exempt sales", "NV: Tax", "All states: Not taxable"]) {
      await addsUp(view, name)
    }

    const file = await exported(view)
    expect(file.name).toBe(`Sales tax ${year()}-01-01 to ${today()} invoiced USD.csv`)
    expect(file.lines[0]).toMatch(/^Table,Jurisdiction,Name/)
    expect(file.lines).toContain(`By rate,,Total,,,,,,${(report.total.tax.amount / 100).toFixed(2)},USD`)
    expect(file.lines.filter((line) => line.startsWith("By state,"))).toHaveLength(3)
  })

  test("takes the basis from the address and says what cash can't know", async () => {
    const view = await open("reports/tax?basis=cash")
    await seed(view)
    expect(await screen.findByText("Money not yet applied to an invoice has no tax known.")).toBeTruthy()
    expect(document.querySelector(".nx-report-facts")!.textContent).toContain("when paid")
    await act(() => view.router.navigate("/next/reports/tax"))
    expect(await screen.findByRole("table", { name: "Sales tax by state" })).toBeTruthy()
    expect(screen.queryByText(/not yet applied/)).toBeNull()
  })
})

describe("year-end", () => {
  test("shows Schedule C and contractors, and figures open records that add up", async () => {
    const view = await open("reports/year-end")
    const { over } = await seed(view)
    const report = await view.store.query(
      yearQuery({ report: "year", year: year(), basis: "invoiced" }),
    )
    const schedule = await table("Schedule C")
    expect(schedule.getByRole("link", { name: /^Gross receipts, \$/ })).toBeTruthy()
    expect(schedule.getByRole("link", { name: "Miles driven, 120" })).toBeTruthy()
    expect(report.lines.map((line) => line.line)).toContain("8")

    const contractors = await table("Contractors")
    const row = (name: string) => contractors.getByRole("row", { name: new RegExp(`^${name}`) })
    expect(within(row("Ada")).getByText("At or over $2,000")).toBeTruthy()
    expect(within(row("Brook")).queryByText(/At or over/)).toBeNull()
    expect(contractors.getByRole("link", { name: "Ada" }).getAttribute("href")).toBe(
      `/next/suppliers/${over}`,
    )

    for (const name of ["Gross receipts", "Returns and allowances", "Expenses on line 8", "Brook: By card or app", "Brook: Other", "Brook: PayPal"]) {
      await addsUp(view, name)
    }
    await addsUp(view, "Miles driven", Number)

    const file = await exported(view)
    expect(file.name).toBe(`Year-end ${year()} invoiced USD.csv`)
    expect(file.lines.find((line) => line.startsWith("Contractors,,Ada"))).toContain('"At or over $2,000"')
    expect(file.lines.find((line) => line.startsWith("Contractors,,Brook"))).toContain(",No,")
    expect(file.lines.find((line) => line.startsWith("Schedule C,9,"))).toContain(",120,USD")
  })

  test("takes the year and basis from the address, with that year's threshold", async () => {
    const view = await open(`reports/year-end?year=${year() - 1}&basis=cash`)
    await seed(view)
    const contractors = await table("Contractors")
    expect(contractors.getByText("At or over $600")).toBeTruthy()
    expect(document.querySelector(".nx-report-facts")!.textContent).toBe(
      `Acme${year() - 1} · Income counted when paid · USD`,
    )
  })

  test.each(["20x6", "999", "1899", "9999"])("falls back to this year from %s", async (bad) => {
    await open(`reports/year-end?year=${bad}`)
    expect(await screen.findByText(new RegExp(`Threshold for ${year()}`))).toBeTruthy()
    expect(screen.getByText(/No contractor was paid/)).toBeTruthy()
  })

  test("says a later year's threshold is the last one known", async () => {
    vi.useFakeTimers({ toFake: ["Date"] })
    vi.setSystemTime(new Date(2027, 5, 1))
    await open("reports/year-end")
    expect(await screen.findByText(/\$2,000 is the last one known/)).toBeTruthy()
  })
})

describe("everything for an accountant", () => {
  const unzipped = async () => {
    const [name, blob] = vi.mocked(download).mock.lastCall!
    const buffer = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.readAsArrayBuffer(blob as Blob)
    })
    // The BOM stays, to compare with what toCsv made.
    const decoder = new TextDecoder("utf-8", { ignoreBOM: true })
    const files = readZip(new Uint8Array(buffer)).map((file) => [file.name, decoder.decode(file.bytes)])
    return { name, files }
  }

  test("reads only on click, and the ZIP holds every table", async () => {
    const view = await open("reports")
    await seed(view)
    const query = vi.spyOn(view.store, "query")
    const reads = () => query.mock.calls.filter(([q]) => q.key.startsWith("reportExport:")).length
    await view.user.click(await screen.findByRole("link", { name: "Everything for an accountant" }))
    const button = await screen.findByRole("button", { name: "Download ZIP" })
    expect(reads()).toBe(0)

    await view.user.click(button)
    expect(screen.getByText(/^Making the ZIP/).getAttribute("role")).toBe("status")
    await waitFor(() => expect(download).toHaveBeenCalledOnce())
    expect(reads()).toBe(1)
    expect(await screen.findByText("The ZIP was downloaded.")).toBeTruthy()

    const { name, files } = await unzipped()
    expect(name).toBe(`Acme ${year()}-01-01 to ${today()}.zip`)
    const tables = await view.store.query(exportQuery(thisYear(), "invoiced", today()))
    expect(files).toEqual(tables.map((each) => [`${each.name}.csv`, toCsv(each.rows)]))
  })

  test("shows no date for the start of all time", async () => {
    const view = await open("reports/export?period=all_time&basis=cash")
    await seed(view)
    await view.user.click(await screen.findByRole("button", { name: "Download ZIP" }))
    await waitFor(() => expect(download).toHaveBeenCalled())
    const { name, files } = await unzipped()
    expect(name).toBe(`Acme up to ${today()}.zip`)
    expect(files.some(([, text]) => text.includes(`Start,${today()}`))).toBe(true)
    expect(files.filter(([, text]) => text.includes("0001-01-01"))).toEqual([])
  })

  test("says when it fails", async () => {
    const view = await open("reports/export")
    const button = await screen.findByRole("button", { name: "Download ZIP" })
    vi.spyOn(console, "error").mockImplementation(() => {})
    vi.spyOn(view.store, "query").mockRejectedValueOnce(new Error("No"))
    await view.user.click(button)
    expect(await screen.findByText("The ZIP couldn't be made. Try again.")).toBeTruthy()
    expect(download).not.toHaveBeenCalled()
    vi.mocked(console.error).mockRestore()
  })

  test("makes the business's name safe for a file", () => {
    const period = { from: null, to: "2026-02-01" }
    expect(zipName(' ../A/B: "Ö"\u0007 Co. ', period)).toBe("A B Ö Co up to 2026-02-01.zip")
    expect(zipName("///", period)).toBe("Accounts up to 2026-02-01.zip")
  })
})
