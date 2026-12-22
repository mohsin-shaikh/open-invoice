import { createContext, type ComponentType } from "react"
import type { RouteObject } from "react-router"

export const basePath = "/next"

export type ModuleId = "quotes" | "recurring" | "expenses" | "time" | "stock"

export type NavItem = {
  id:
    | ModuleId
    | "sales-receipts"
    | "home"
    | "invoices"
    | "payments"
    | "clients"
    | "items"
    | "reports"
    | "settings"
  label: string
  path: string
  /** Other pages under this entry, which mark it current too. */
  also?: readonly string[]
}

export type AppModule = {
  id: ModuleId
  name: string
  description: string
  nav: NavItem[]
  routes: RouteObject[]
  settings?: ComponentType
}

/** The modules the app was built with, for the pages that list them. */
export const ModulesContext = createContext<readonly AppModule[]>([])

export type Preset = "services" | "shop" | "both"

export const presets: Record<Preset, readonly ModuleId[]> = {
  services: ["quotes", "expenses", "time"],
  shop: ["expenses", "stock"],
  both: ["quotes", "expenses", "time", "stock"],
}

export const coreNav: readonly NavItem[] = [
  { id: "home", label: "Home", path: "" },
  { id: "invoices", label: "Invoices", path: "invoices" },
  { id: "payments", label: "Payments", path: "payments" },
  { id: "clients", label: "Clients", path: "clients" },
  { id: "items", label: "Items", path: "items" },
  { id: "reports", label: "Reports", path: "reports" },
  { id: "settings", label: "Settings", path: "settings" },
]

const sidebarOrder: readonly NavItem["id"][] = [
  "home",
  "invoices",
  "sales-receipts",
  "payments",
  "quotes",
  "recurring",
  "clients",
  "items",
  "time",
  "expenses",
  "stock",
  "reports",
  "settings",
]

export function href(path: string) {
  return path ? `${basePath}/${path}` : basePath
}

export function enabledModules(modules: readonly AppModule[], enabled: readonly ModuleId[]) {
  return modules.filter((module) => enabled.includes(module.id))
}

export function navItems(modules: readonly AppModule[], enabled: readonly ModuleId[]) {
  const items = [...coreNav, ...enabledModules(modules, enabled).flatMap((module) => module.nav)]
  return items.sort((a, b) => sidebarOrder.indexOf(a.id) - sidebarOrder.indexOf(b.id))
}

export function appRoutes(
  modules: readonly AppModule[],
  enabled: readonly ModuleId[],
  core: readonly RouteObject[] = [],
): RouteObject[] {
  return [...core, ...enabledModules(modules, enabled).flatMap((module) => module.routes)]
}
