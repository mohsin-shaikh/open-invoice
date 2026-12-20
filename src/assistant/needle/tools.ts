// Needle 3 picks function calls; it doesn't write step plans. So it gets app-level tools shaped
// like what people ask for, and our code turns each call into window.agent steps for the page
// it's on. The model only routes and pulls out values; the steps are always the right ones.

import type { PlanStep, StepArg } from "../plan.ts"
import type { PageContext } from "../page.ts"
import type { ToolCall, ToolSchema } from "./model.ts"

const text = (description: string) => ({ type: "string", description })
const number = (description: string) => ({ type: "number", description })

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): ToolSchema => ({ name, description, parameters: { type: "object", properties, required } })

export const TOOLS: ToolSchema[] = [
  tool(
    "create_invoice",
    "Create a new invoice for a client, with an optional first line item.",
    {
      client: text("Client name"),
      description: text("What the line item is for"),
      quantity: number("How many, or hours"),
      rate: number("Price per unit or hour"),
    },
    ["client"],
  ),
  tool(
    "add_line_item",
    "Add a line item to the invoice that's open.",
    { description: text("What it's for"), quantity: number("How many"), rate: number("Price per unit") },
    ["description"],
  ),
  tool("set_tax", "Set the tax rate on the invoice that's open.", { percent: number("Tax in percent, like 18") }, ["percent"]),
  tool(
    "set_currency",
    "Change the currency of the invoice that's open, or of the dashboard totals.",
    { currency: text("Three-letter code, like USD, EUR or INR") },
    ["currency"],
  ),
  tool(
    "set_due_date",
    "Set when the invoice that's open is due.",
    { days_from_today: number("Days from today") },
    ["days_from_today"],
  ),
  tool("set_discount", "Give a discount on the invoice that's open.", { amount: number("Discount amount") }, ["amount"]),
  tool("save_invoice", "Save the invoice that's open."),
  tool("open_invoice", "Open an invoice by its number.", { number: text("Invoice number, like INV-0003") }, ["number"]),
  tool("delete_invoice", "Delete an invoice by its number.", { number: text("Invoice number, like INV-0003") }, ["number"]),
  tool(
    "add_client",
    "Add a new client.",
    { name: text("Client name"), email: text("Client email"), address: text("Client postal address") },
    ["name"],
  ),
  tool(
    "go_to_page",
    "Go to a page of the app.",
    { page: { type: "string", enum: ["dashboard", "invoices", "clients"], description: "Which page" } },
    ["page"],
  ),
]

export const SYSTEM =
  "You run an invoice app. Call a function only when the request fits one. Invoices have no paid status."

// Needle was trained with a leading date line, like "date: 2026-10-04 Sun 12:00". The time is
// fixed at noon, as in the reference script, so the prompt (and its cached prefix) only changes
// once a day instead of every minute.
export function systemPrompt(today: Date) {
  const pad = (n: number) => String(n).padStart(2, "0")
  const day = today.toLocaleDateString("en-US", { weekday: "short" })
  const date = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  return `date: ${date} ${day} 12:00; ${SYSTEM}`
}

// Where a plan has got to, so each call can start from the right page.
export type Cursor = {
  path: string
  labels: string[]
  // Line items on the invoice form, and whether the first one is still empty.
  items: number
  // An invoice started by create_invoice in this reply, not saved yet.
  creating: boolean
  firstItemFree: boolean
}

export function startCursor(page: PageContext): Cursor {
  const labels = page.labels.map((line) => line.slice(0, line.lastIndexOf(":")))
  const items = labels.filter((label) => /^Item \d+ description$/.test(label)).length
  return { path: page.path, labels, items, creating: false, firstItemFree: false }
}

const onForm = (cursor: Cursor) => cursor.path === "/invoices/new" || cursor.path === "/invoices/:id"
const press = (ref: string, args?: StepArg[]): PlanStep => (args ? { ref, action: "press", args } : { ref, action: "press" })
const set = (ref: string, value: StepArg): PlanStep => ({ ref, action: "setValue", args: [value] })

function invoiceNumber(raw: unknown) {
  const digits = String(raw ?? "").match(/\d+/)?.[0]
  return digits ? `INV-${digits.padStart(4, "0")}` : String(raw ?? "").toUpperCase()
}

const value = (args: Record<string, unknown>, key: string) => {
  const raw = args[key]
  return typeof raw === "string" || typeof raw === "number" ? raw : undefined
}

function goTo(cursor: Cursor, page: "dashboard" | "invoices" | "clients"): PlanStep[] {
  const path = { dashboard: "/", invoices: "/invoices", clients: "/clients" }[page]
  if (cursor.path === path) return []
  cursor.path = path
  return [press(page[0].toUpperCase() + page.slice(1))]
}

// Ends an invoice that create_invoice started, once the calls that fill it are done.
function finishCreate(cursor: Cursor): PlanStep[] {
  if (!cursor.creating) return []
  cursor.creating = false
  cursor.path = "/invoices"
  return [press("Create invoice")]
}

function lineItem(cursor: Cursor, args: Record<string, unknown>): PlanStep[] {
  const steps: PlanStep[] = []
  let n: number
  if (cursor.firstItemFree) {
    n = 1
    cursor.firstItemFree = false
  } else {
    steps.push(press("Add line item"))
    n = ++cursor.items
  }
  const description = value(args, "description")
  const quantity = value(args, "quantity")
  const rate = value(args, "rate")
  if (description !== undefined) steps.push(set(`Item ${n} description`, description))
  if (quantity !== undefined) steps.push(set(`Item ${n} quantity`, quantity))
  if (rate !== undefined) steps.push(set(`Item ${n} rate`, rate))
  return steps
}

const fieldCalls = new Set(["add_line_item", "set_tax", "set_currency", "set_due_date", "set_discount"])

export class UnknownCall extends Error {}

// One call → the steps that do it from where the cursor is. Moves the cursor along.
export function stepsFor(call: ToolCall, cursor: Cursor): PlanStep[] {
  const args = call.arguments
  const steps: PlanStep[] = []
  if (cursor.creating && !fieldCalls.has(call.name) && call.name !== "save_invoice") steps.push(...finishCreate(cursor))

  switch (call.name) {
    case "create_invoice": {
      if (cursor.path === "/invoices/:id" || (cursor.path !== "/" && cursor.path !== "/invoices" && cursor.path !== "/invoices/new"))
        steps.push(...goTo(cursor, "invoices"))
      if (cursor.path !== "/invoices/new") steps.push(press("New invoice"))
      cursor.path = "/invoices/new"
      cursor.items = 1
      cursor.creating = true
      steps.push(set("Client name", value(args, "client") ?? ""))
      const hasItem = ["description", "quantity", "rate"].some((key) => value(args, key) !== undefined)
      cursor.firstItemFree = !hasItem
      if (hasItem) {
        cursor.firstItemFree = true
        steps.push(...lineItem(cursor, args))
      }
      return steps
    }
    case "add_line_item":
      return onForm(cursor) ? [...steps, ...lineItem(cursor, args)] : steps
    case "set_tax":
      return onForm(cursor) ? [...steps, set("Tax rate", value(args, "percent") ?? 0)] : steps
    case "set_currency": {
      // The dashboard's currency only shows when invoices use more than one.
      if (!onForm(cursor) && cursor.path !== "/") steps.push(...goTo(cursor, "dashboard"))
      return [...steps, set("Currency", value(args, "currency") ?? "")]
    }
    case "set_due_date": {
      const days = Number(value(args, "days_from_today"))
      return onForm(cursor) && Number.isFinite(days) ? [...steps, set("Due date", { inDays: Math.round(days) })] : steps
    }
    case "set_discount":
      return onForm(cursor) ? [...steps, set("Discount", value(args, "amount") ?? 0)] : steps
    case "save_invoice":
      if (cursor.creating) return [...steps, ...finishCreate(cursor)]
      return cursor.path === "/invoices/:id" ? [...steps, press("Save changes")] : steps
    case "open_invoice": {
      const number = invoiceNumber(args.number)
      if (cursor.path === "/" && cursor.labels.includes(`Open ${number}`)) {
        cursor.path = "/invoices/:id"
        return [...steps, press(`Open ${number}`)]
      }
      steps.push(...goTo(cursor, "invoices"))
      cursor.path = "/invoices/:id"
      return [...steps, press(`Edit ${number}`)]
    }
    case "delete_invoice": {
      const number = invoiceNumber(args.number)
      return [...steps, ...goTo(cursor, "invoices"), press(`Delete ${number}`, ["Delete"])]
    }
    case "add_client": {
      if (cursor.path !== "/" && cursor.path !== "/clients" && cursor.path !== "/clients/new") steps.push(...goTo(cursor, "clients"))
      if (cursor.path !== "/clients/new") steps.push(press("New client"))
      steps.push(set("Name", value(args, "name") ?? ""))
      const email = value(args, "email")
      if (email !== undefined && email !== "") steps.push(set("Email", email))
      const address = value(args, "address")
      if (address !== undefined && address !== "") steps.push(set("Address", address))
      cursor.path = "/clients"
      return [...steps, press("Add client")]
    }
    case "go_to_page": {
      const page = String(args.page ?? "").toLowerCase()
      if (page !== "dashboard" && page !== "invoices" && page !== "clients") throw new UnknownCall(`No page "${page}".`)
      return [...steps, ...goTo(cursor, page)]
    }
    default:
      throw new UnknownCall(`No function "${call.name}".`)
  }
}

// All the calls of one reply, plus closing an invoice that was started but not saved. A call that
// names a function or page we don't have is skipped, not fatal, so one odd call doesn't sink the
// rest of the reply.
export function stepsForCalls(calls: ToolCall[], cursor: Cursor): { steps: PlanStep[]; skipped: string[] } {
  const steps: PlanStep[] = []
  const skipped: string[] = []
  for (const call of calls) {
    try {
      steps.push(...stepsFor(call, cursor))
    } catch (error) {
      if (!(error instanceof UnknownCall)) throw error
      skipped.push(error.message)
    }
  }
  return { steps: [...steps, ...finishCreate(cursor)], skipped }
}
