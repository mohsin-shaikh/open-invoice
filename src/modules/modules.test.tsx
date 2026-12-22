import { render, screen } from "@testing-library/react"
import { createMemoryRouter, RouterProvider } from "react-router"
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
    ["shop", ["Home", "Invoices", "Payments", "Clients", "Items", "Expenses", "Stock", "Reports", "Settings"]],
    ["both", ["Home", "Invoices", "Payments", "Quotes", "Clients", "Items", "Time", "Expenses", "Stock", "Reports", "Settings"]],
  ] as const)("%s preset", (preset, expected) => {
    expect(labels(presets[preset])).toEqual(expected)
    const areas = new Set(paths(presets[preset]).map((path) => path!.split("/")[0]))
    expect([...areas].sort()).toEqual([...presets[preset]].sort())
  })

  test("recurring follows quotes", () => {
    expect(labels(["recurring", "quotes"]).slice(1, 5)).toEqual(["Invoices", "Payments", "Quotes", "Recurring"])
  })

  test("core routes come first and module paths are relative", () => {
    const routes = appRoutes(modules, ["stock"], [{ index: true }])
    expect(routes.map((route) => route.path)).toEqual([undefined, "stock"])
    expect([href(""), href("stock")]).toEqual(["/next", "/next/stock"])
  })
})

const placeholders = modules.filter((module) => ["expenses", "time", "stock"].includes(module.id))

test.each(placeholders)("the $name placeholder route shows the empty state", (module) => {
  const router = createMemoryRouter(module.routes, { initialEntries: [`/${module.id}`] })
  render(<RouterProvider router={router} />)
  expect(screen.getByRole("heading", { level: 1 }).textContent).toMatch(/^No .* yet$/)
})
