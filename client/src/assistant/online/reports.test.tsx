import { waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { today } from "../../core/read"
import { setModule } from "../../db/repos/settings"
import { changeBooks, renderBooks, seedBooks } from "../../test/books"
import { ask, call, leave } from "../../test/online"

let files: { name: string; blob: Blob }[] = []

beforeEach(() => {
  files = []
  let blob: Blob
  URL.createObjectURL = vi.fn((value: Blob | MediaSource) => {
    blob = value as Blob
    return "blob:csv"
  })
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    // The reports are opened by clicking links too, which have to work.
    if (this.download) files.push({ name: this.download, blob })
    else this.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }))
  })
})
afterEach(async () => {
  vi.restoreAllMocks()
  await leave()
})

const initech = { clients: [{ name: "Initech" }], issued: [{ client: "Initech" }] }

const done = async (command: string, ...calls: ReturnType<typeof call>[]) => {
  const result = await ask(command, ...calls)
  expect(result.status, result.message).toBe("done")
  return result
}
const at = (path: string, search: Record<string, string> = {}) =>
  waitFor(() => {
    expect(window.location.pathname).toBe(path)
    expect(Object.fromEntries(new URLSearchParams(window.location.search))).toMatchObject(search)
  })
const csv = async (count = 1) => {
  await waitFor(() => expect(files).toHaveLength(count))
  const last = files.at(-1)!
  return { name: last.name, text: await last.blob.text() }
}
const report = (args: Record<string, unknown>) => call("open_report", args)

describe("open_report", () => {
  test.each([
    ["profit", "/reports/profit"],
    ["aging", "/reports/aging"],
    ["sales_by_client", "/reports/clients"],
    ["sales_by_item", "/reports/items"],
    ["tax", "/reports/tax"],
    ["year_end", "/reports/year-end"],
    ["accountant", "/reports/export"],
  ])("%s", async (name, path) => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    await done("show the report", report({ report: name }))
    await at(path)
  })

  test("a period, a basis and the dates", async () => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    await done("profit last year, when paid", report({ report: "profit", period: "last_year", basis: "cash" }))
    await at("/reports/profit", { period: "last_year", basis: "cash" })
    await done("from January to June", report({ report: "profit", from: "2026-01-01", to: "2026-06-30" }))
    await at("/reports/profit", { period: "custom", from: "2026-01-01", to: "2026-06-30" })
    await done("since March", report({ report: "profit", from: "2026-03-01" }))
    await at("/reports/profit", { from: "2026-03-01", to: today() })
  })

  test("a year and a currency", async () => {
    await seedBooks({
      clients: [{ name: "Initech" }],
      issued: [{ client: "Initech" }, { client: "Initech", currency: "EUR" }],
    })
    await renderBooks("/invoices")
    const year = Number(today().slice(0, 4)) - 1
    await done("year end", report({ report: "year_end", year }))
    await at("/reports/year-end", { year: String(year) })
    await done("who owes in euros", report({ report: "aging", currency: "eur" }))
    await at("/reports/aging", { currency: "EUR" })
  })

  test("a currency there's nothing in", async () => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    const result = await ask("aging in yen", report({ report: "aging", currency: "JPY" }))
    expect(result.message).toMatch(/nothing in JPY/)
  })

  test("time and stock, on and off", async () => {
    await seedBooks(initech)
    await changeBooks((db) => {
      setModule(db, "time", false)
      setModule(db, "stock", false)
    })
    await renderBooks("/invoices")
    expect((await ask("time", report({ report: "time" }))).message).toMatch(/Time is switched off/)
    expect((await ask("stock", report({ report: "stock_value" }))).message).toMatch(/Stock is switched off/)
    expect(window.location.pathname).toBe("/invoices")
  })

  test("time and stock when on", async () => {
    await seedBooks(initech)
    await changeBooks((db) => {
      setModule(db, "time", true)
      setModule(db, "stock", true)
    })
    await renderBooks("/invoices")
    await done("time report", report({ report: "time", period: "this_month" }))
    await at("/reports/time", { period: "this_month" })
    await done("stock value", report({ report: "stock_value" }))
    await at("/reports/stock")
  })

  test.each([
    [{ report: "aging", period: "last_year" }],
    [{ report: "profit", from: "2026-06-01", to: "2026-01-01" }],
    [{ report: "profit", from: "last week" }],
    [{ report: "sales_by_item", basis: "cash" }],
  ])("%o goes nowhere", async (args) => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    await ask("show it", report(args))
    expect(window.location.pathname).toBe("/invoices")
  })
})

const statement = (args: Record<string, unknown> = {}) => call("open_statement", args)

describe("open_statement", () => {
  test("a client's, with dates and currency", async () => {
    await seedBooks({
      clients: [{ name: "Initech" }],
      issued: [{ client: "Initech" }, { client: "Initech", currency: "EUR" }],
    })
    await renderBooks("/invoices")
    await done("Initech's statement for last month in dollars", statement({ client: "Initech", period: "last_month", currency: "USD" }))
    await waitFor(() => expect(window.location.pathname).toMatch(/^\/clients\/[^/]+\/statement$/))
    await waitFor(() => expect(window.location.search).toContain("currency=USD"))
    expect(window.location.search).toContain("period=last_month")
    await done("from January", statement({ from: "2026-01-01", to: "2026-02-01" }))
    await waitFor(() => expect(window.location.search).toContain("from=2026-01-01"))
    expect(window.location.search).toContain("to=2026-02-01")
  })

  test("from the client's page", async () => {
    await seedBooks(initech)
    await renderBooks("/clients")
    await done("open Initech", call("open_record", { kind: "client", name: "Initech" }))
    await done("statement", statement())
    await waitFor(() => expect(window.location.pathname).toMatch(/\/statement$/))
  })

  test("not found, two matches, no client, and nothing on it", async () => {
    await seedBooks({ clients: [{ name: "Acme East" }, { name: "Acme West" }] })
    await renderBooks("/invoices")
    expect((await ask("statement", statement({ client: "Globex" }))).message).toMatch(/couldn't find a client/)
    expect((await ask("statement", statement({ client: "Acme" }))).message).toMatch(/More than one client/)
    expect(window.location.pathname).not.toMatch(/statement/)
    const empty = await ask("statement", statement({ client: "Acme East", period: "last_month" }))
    expect(empty.message).toMatch(/nothing to put on/)
  })

  test("no client said", async () => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    expect((await ask("statement", statement())).message).toMatch(/Say which client/)
  })
})

const exportCsv = (what?: string) => call("export_csv", what ? { what } : {})

describe("export_csv", () => {
  test("the invoices list, named and open", async () => {
    await seedBooks(initech)
    await changeBooks((db) => {
      setModule(db, "stock", true)
    })
    await renderBooks("/payments")
    await done("export the invoices", exportCsv("invoices"))
    const invoices = await csv()
    expect(invoices.name).toBe(`invoices-${today()}.csv`)
    expect(invoices.text).toContain("INV-0001")
    await done("export this", exportCsv())
    expect((await csv(2)).text).toContain("INV-0001")
  })

  test("an empty list, a module off and a page with no CSV", async () => {
    await seedBooks(initech)
    await changeBooks((db) => {
      setModule(db, "expenses", false)
      setModule(db, "stock", true)
    })
    await renderBooks("/clients")
    expect((await ask("export", exportCsv())).message).toMatch(/no CSV for this page/)
    expect((await ask("export", exportCsv("expenses"))).message).toMatch(/Expenses is switched off/)
    expect((await ask("export", exportCsv("stock"))).message).toMatch(/nothing to export/)
    await ask("export", exportCsv("books"))
    expect(files).toEqual([])
  })

  test("a named report, and the one that's open", async () => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    await done("export who owes what", exportCsv("aging"))
    const aging = await csv()
    expect(aging.name).toMatch(/^Who owes what .*\.csv$/)
    expect(aging.text).toContain("Initech")
    await done("profit last year then export", report({ report: "profit", period: "last_year" }), exportCsv())
    expect((await csv(2)).name).toMatch(/^Profit and loss 2025-01-01 to 2025-12-31/)
  })

  test("the statement that's open", async () => {
    await seedBooks(initech)
    await renderBooks("/invoices")
    await done("Initech's statement as a CSV", statement({ client: "Initech" }), exportCsv())
    const found = await csv()
    expect(found.name).toMatch(/^Statement Initech/)
    expect(found.text).toContain("INV-0001")
  })
})
