import { describe, expect, test } from "vitest"
import { appRoutes, href, navItems, presets, type ModuleId } from "../core/modules"
import { modules } from "."

const labels = (enabled: readonly ModuleId[]) => navItems(modules, enabled).map((item) => item.label)
const paths = (enabled: readonly ModuleId[]) => appRoutes(modules, enabled).map((route) => route.path)

describe("modules", () => {
  test("core screens only when nothing is on", () => {
    expect(labels([])).toEqual(["Home", "Invoices", "Payments", "Clients", "Items", "Reports", "Settings"])
    expect(paths([])).toEqual([])
  })

  test.each([
    ["services", ["Home", "Invoices", "Payments", "Quotes", "Clients", "Items", "Time", "Expenses", "Reports", "Settings"]],
    ["shop", ["Home", "Invoices", "Sales receipts", "Payments", "Clients", "Items", "Expenses", "Stock", "Reports", "Settings"]],
    ["both", ["Home", "Invoices", "Sales receipts", "Payments", "Quotes", "Clients", "Items", "Time", "Expenses", "Stock", "Reports", "Settings"]],
  ] as const)("%s preset", (preset, expected) => {
    expect(labels(presets[preset])).toEqual(expected)
    // Stock's receipts and orders have addresses of their own.
    const own = ["sales-receipts", "purchase-orders"]
    const areas = new Set(paths(presets[preset]).map((path) => path!.split("/")[0]))
    expect([...areas].filter((area) => !own.includes(area!)).sort()).toEqual([...presets[preset]].sort())
  })

  test("recurring follows quotes", () => {
    expect(labels(["recurring", "quotes"]).slice(1, 5)).toEqual(["Invoices", "Payments", "Quotes", "Recurring"])
  })

  test("core routes come first and module paths are relative", () => {
    const routes = appRoutes(modules, ["stock"], [{ index: true }])
    expect(routes.map((route) => route.path).slice(0, 4)).toEqual([undefined, "stock", "stock/count", "stock/:id"])
    expect([href(""), href("stock")]).toEqual(["/next", "/next/stock"])
  })
})
