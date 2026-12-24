// Getting around: go_to_page, with every page but the settings the assistant may not touch, and
// open_record.

import type { OnlinePage } from "@open-invoice/shared"
import type { ModuleId } from "../../db/repos/settings.ts"
import { stepsFor } from "../needle/tools.ts"
import type { PlanStep } from "../plan.ts"
import { byName, findRows, isNumber, isProblem, LISTS, saidNumber, theOne, type Row } from "./find.ts"
import {
  command,
  follow,
  later,
  moduleOff,
  press,
  textArg,
  whenOn,
  type Handlers,
  type OnlineCursor,
} from "./shared.ts"

type Page = {
  path: string
  /** Its name in the command menu; for a page reached by a tab, the page the tab is on. */
  command: string
  /** The tab to follow from there. */
  tab?: string
  needs?: ModuleId[]
}

export const PAGES: Record<OnlinePage, Page> = {
  home: { path: "/", command: "Home" },
  invoices: { path: "/invoices", command: "Invoices" },
  clients: { path: "/clients", command: "Clients" },
  items: { path: "/items", command: "Items" },
  payments: { path: "/payments", command: "Payments" },
  reports: { path: "/reports", command: "Reports" },
  settings: { path: "/settings", command: "Settings" },
  credit_notes: { path: "/credit-notes", command: "Credit notes" },
  quotes: { path: "/quotes", command: "Quotes", needs: ["quotes"] },
  recurring: { path: "/recurring", command: "Recurring", needs: ["recurring"] },
  sales_receipts: { path: "/sales-receipts", command: "Sales receipts", needs: ["stock"] },
  purchase_orders: { path: "/purchase-orders", command: "Stock", tab: "Purchase orders", needs: ["stock"] },
  // Only Stock's tabs link to the suppliers.
  suppliers: { path: "/suppliers", command: "Stock", tab: "Suppliers", needs: ["stock"] },
  stock: { path: "/stock", command: "Stock", needs: ["stock"] },
  count_stock: { path: "/stock/count", command: "Count stock", needs: ["stock"] },
  time: { path: "/time", command: "Time", needs: ["time"] },
  projects: { path: "/time/projects", command: "Time", tab: "Projects", needs: ["time"] },
  expenses: { path: "/expenses", command: "Expenses", needs: ["expenses"] },
  bill_work: { path: "/bill", command: "Bill work", needs: ["time", "expenses"] },
  invoice_settings: { path: "/settings/invoices", command: "Settings", tab: "Invoicing settings" },
  tax_settings: { path: "/settings/taxes", command: "Settings", tab: "Tax settings" },
}

/** The steps to a page, checking its module first. Moves the cursor there. */
export function goToPage(page: OnlinePage, cursor: OnlineCursor): PlanStep[] {
  const { path, command: label, tab, needs } = PAGES[page]
  if (cursor.path === path) return []
  const steps = tab ? [...command(label), follow(tab, path)] : command(label)
  cursor.path = path
  cursor.labels = []
  return needs ? [whenOn(label, needs, steps)] : steps
}

type Kind = keyof typeof LISTS

const BEHIND_TABS: Record<string, string> = {
  "/purchase-orders": "Stock",
  "/suppliers": "Stock",
  "/time/projects": "Time",
}

const noun: Record<Kind, string> = {
  invoice: "invoice",
  quote: "quote",
  credit_note: "credit note",
  sales_receipt: "sales receipt",
  purchase_order: "purchase order",
  client: "client",
  supplier: "supplier",
  item: "item",
  project: "project",
  recurring: "recurring invoice",
  expense: "expense",
}

const needs: Partial<Record<Kind, ModuleId>> = {
  quote: "quotes",
  sales_receipt: "stock",
  purchase_order: "stock",
  supplier: "stock",
  project: "time",
  recurring: "recurring",
  expense: "expenses",
}

const PARTY_COLUMN = ["Client", "Customer", "Supplier"]
const partyOf = (row: Row) => PARTY_COLUMN.map((column) => row.cells[column]).find(Boolean)

/** Gets to a list, finds the one record said, and presses its row's action. */
export function openFromList(
  kind: Kind,
  said: { number?: string; name?: string },
  { action = "Open", only }: { action?: string; only?: (row: Row) => boolean } = {},
): PlanStep {
  const number = said.number && saidNumber(said.number)
  const wanted = number || said.name!
  return later(`Find ${noun[kind]} ${wanted}`, async (live) => {
    const module = needs[kind]
    const off = module && (await moduleOff(live, module))
    if (off) return off
    const list = LISTS[kind]
    // Some lists are only linked from another page's tabs.
    const section = BEHIND_TABS[list.path]
    if (section && live.path() !== list.path)
      return [...command(section), follow(list.title, list.path), openFromList(kind, said, { action, only })]
    // Bare digits are searched as typed; "3" finds INV-0003.
    const search = number && /^\d+$/.test(number) ? String(Number(number)) : wanted
    const found = await findRows(live, list, search, (row) => !only || only(row))
    if (isProblem(found)) return found
    const rows = number
      ? found.rows.filter((row) => isNumber(row.first, number))
      : byName(
          found.rows,
          wanted,
          kind === "client" || kind === "supplier"
            ? (row) => row.label
            : kind === "item" || kind === "project" || kind === "recurring"
              ? (row) => row.first.replace(/(?:Below zero|To reorder)$/, "")
              : kind === "expense"
                ? (row) => row.label.replace(/ on [A-Z][a-z]{2} \d{1,2}, \d{4}$/, "")
                : partyOf,
        )
    const row = theOne({ rows, more: found.more }, noun[kind], wanted, { bare: /^\d+$/.test(number ?? "") })
    if (isProblem(row)) return row
    return [{ ...press(`Actions for ${row.label}`, [action]), of: kind === "client" ? undefined : "record" }]
  })
}

export const navigationHandlers: Handlers = {
  go_to_page(args, cursor) {
    const page = String(args.page)
    // The pages the on-device model also has are planned as they are for it.
    if (!Object.hasOwn(PAGES, page) || ["home", "invoices", "clients", "items", "payments", "reports", "settings"].includes(page))
      return stepsFor({ name: "go_to_page", arguments: args }, cursor)
    const steps = goToPage(page as OnlinePage, cursor)
    if (!steps.length) cursor.notes.push("go_to_page: you're already there.")
    return steps
  },
  open_record(args, cursor) {
    const kind = String(args.kind) as Kind
    const number = textArg(args, "number")
    const name = textArg(args, "name")
    if (!Object.hasOwn(LISTS, kind) || (!number && !name)) {
      cursor.notes.push("open_record: say which one to open.")
      return []
    }
    const action = kind === "item" ? "Edit" : "Open"
    cursor.path = kind === "item" ? "/items/:id/edit" : `${LISTS[kind].path}/:id`
    if (kind === "invoice") cursor.path = "/invoices/:id"
    if (kind === "client") cursor.path = "/clients/:id"
    cursor.labels = []
    return [openFromList(kind, { number, name }, { action })]
  },
}
