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
  tool("set_notes", "Set the notes on the invoice that's open.", { notes: text("The note to put on the invoice") }, ["notes"]),
  tool(
    "pick_client",
    "Pick a saved client for the invoice that's open, so their email and address fill in.",
    { client: text("Saved client name") },
    ["client"],
  ),
  tool("save_invoice", "Save the invoice that's open."),
  tool("open_invoice", "Open an invoice by its number.", { number: text("Invoice number, like INV-0003") }, ["number"]),
  tool(
    "find_invoice",
    "Look up an invoice by its number and say who it is for, its status and its due date.",
    { number: text("Invoice number, like INV-0003") },
    ["number"],
  ),
  tool("mark_paid", "Mark an invoice as paid.", { number: text("Invoice number, like INV-0003") }, ["number"]),
  tool("delete_invoice", "Delete an invoice by its number.", { number: text("Invoice number, like INV-0003") }, ["number"]),
  tool(
    "add_client",
    "Add a new client.",
    { name: text("Client name"), email: text("Client email"), address: text("Client postal address") },
    ["name"],
  ),
  tool(
    "update_client",
    "Change a saved client's name, email or address.",
    {
      client: text("The client to change, if the name itself is not changing"),
      name: text("New client name"),
      email: text("New client email"),
      address: text("New client postal address"),
    },
  ),
  tool("delete_client", "Delete a saved client.", { name: text("Client name") }, ["name"]),
  tool(
    "go_to_page",
    "Go to a page of the app.",
    { page: { type: "string", enum: ["dashboard", "invoices", "clients"], description: "Which page" } },
    ["page"],
  ),
]

export const SYSTEM = "You run an invoice app. Call a function only when the request fits one."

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
  // An invoice started in this plan, not saved yet.
  creating: boolean
  firstItemFree: boolean
  // The person's words, for amounts and a client name the model left out.
  command: string
  // A new invoice was started in this plan, so another one isn't started for later calls.
  madeInvoice: boolean
  // Descriptions of the line items this plan added.
  added: string[]
  // Calls that couldn't do anything from where the plan was, and why.
  notes: string[]
  // The client the conversation was last about, for "update the email to …".
  lastClient?: string
}

export function startCursor(page: PageContext, command = "", { lastClient }: { lastClient?: string } = {}): Cursor {
  const labels = page.labels.map((line) => line.slice(0, line.lastIndexOf(":")))
  const items = labels.filter((label) => /^Item \d+ description$/.test(label)).length
  return {
    path: page.path,
    labels,
    items,
    creating: false,
    firstItemFree: false,
    command,
    madeInvoice: false,
    added: [],
    notes: [],
    lastClient,
  }
}

const pageNames: Record<string, "dashboard" | "invoices" | "clients"> = {
  dashboard: "dashboard",
  home: "dashboard",
  overview: "dashboard",
  invoices: "invoices",
  invoice: "invoices",
  bills: "invoices",
  clients: "clients",
  client: "clients",
  customers: "clients",
}

// A command that only asks to see a page ("Can you show me my clients?", "clients"), which the
// runner answers without the model.
export function pageAskedFor(command: string): "dashboard" | "invoices" | "clients" | undefined {
  const match = command
    .trim()
    .match(
      /^(?:(?:can|could|would) you |please |pls )*(?:(?:go|take me|navigate|switch|jump) (?:back )?to |show(?: me)? |open |view |see |list )?(?:my |the |all |all of my )*(dashboard|home|overview|invoices|bills|clients|customers)(?: page| list| screen)?(?:,? please| pls)?\s*[?.!]*$/i,
    )
  return match ? pageNames[match[1].toLowerCase()] : undefined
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
export function finishCreate(cursor: Cursor): PlanStep[] {
  if (!cursor.creating) return []
  cursor.creating = false
  cursor.path = "/invoices"
  return [press("Create invoice")]
}

const amount = String.raw`(?:₹|\$|€|£|rs\.?\s*|inr\s*|usd\s*|eur\s*)?(\d[\d,]*(?:\.\d+)?)`
const toNumber = (raw: string) => Number(raw.replace(/,/g, ""))

// Amounts in the person's words: "3 x 120", "2 at 50" or "5 @ 10" give quantity and rate; a lone
// amount is the rate. Invoice numbers, percentages, days and counted units don't count as amounts.
export function amountsIn(command: string): { quantity?: number; rate?: number } {
  const pair = command.match(new RegExp(String.raw`\b(\d+(?:\.\d+)?)\s*(?:x|×|\*|@|at)\s*` + amount, "i"))
  if (pair) return { quantity: toNumber(pair[1]), rate: toNumber(pair[2]) }
  const found = [...command.matchAll(new RegExp(amount, "gi"))].filter((match) => {
    const before = command.slice(0, match.index)
    const after = command.slice(match.index + match[0].length)
    return !/inv-?\s*0*$/i.test(before) && !/^\s*(%|percent|days?|weeks?|months?|hours?|hrs?|h\b|units?|pcs|pieces|items?)/i.test(after)
  })
  const counted = /\d\s*(hours?|hrs?|h\b|units?|pcs|pieces|items?)/i.test(command)
  return found.length === 1 && !counted ? { quantity: 1, rate: toNumber(found[0][1]) } : {}
}

// The client a command names, for a line item asked for with no invoice open: "invoice for Acme,
// logo 5000" or "bill Acme 5000 for logo".
export function clientIn(command: string): string | undefined {
  // Not case-insensitive: after the first word, only capitalised words belong to the name.
  const match = command.match(/\b(?:[Ii]nvoice|[Ii]nvocie|[Bb]ill|[Cc]harge)\s+(?:[Ff]or\s+|[Tt]o\s+)?([A-Za-z][\w&.'-]*(?:\s+[A-Z][\w&.'-]*)*)/)
  const name = match?.[1].replace(/[.,]+$/, "")
  if (!name || /^(a|an|the|me|my|this|that|it|for|to|of|new|one)$/i.test(name)) return undefined
  return name
}

// A line item's amounts: the model's, unless it left the rate out, as a small model often does
// with "logo 5000" (it reads 5000 as the quantity). Then the person's own words decide.
function itemAmounts(cursor: Cursor, args: Record<string, unknown>) {
  const quantity = value(args, "quantity")
  const rate = value(args, "rate")
  if (rate !== undefined && rate !== "") return { quantity, rate }
  const said = amountsIn(cursor.command)
  if (said.rate === undefined) return { quantity, rate }
  return { quantity: said.quantity, rate: said.rate }
}

// Whether the person's words ask for invoice work, so a call that needs an open invoice may start
// one. Without this, a stray call on an off-topic command ("whats the wether") would make an
// invoice nobody asked for. A line item also counts when the words hold an
// amount ("add logo design at 5000").
function asksForInvoice(cursor: Cursor, call: string) {
  // Words that name an invoice by number are about that invoice, not a new one.
  if (/\binv-?\s*\d/i.test(cursor.command)) return false
  if (/\b(invoice|invocie|bill|line|item)\b/i.test(cursor.command)) return true
  return call === "add_line_item" && amountsIn(cursor.command).rate !== undefined
}

// For a call that needs an invoice when none is open: starts a new one, named for the client the
// command gives, if any. Only one per plan, and only when the words ask for invoice work.
function startInvoice(cursor: Cursor, call: string): PlanStep[] | undefined {
  // Off-topic words get the plain "I can't do that here yet", not a reason about invoices.
  if (!asksForInvoice(cursor, call)) return undefined
  if (cursor.madeInvoice) {
    cursor.notes.push(`${call}: the new invoice is already done, and there's no invoice open.`)
    return undefined
  }
  const steps: PlanStep[] = []
  if (cursor.path !== "/" && cursor.path !== "/invoices") steps.push(...goTo(cursor, "invoices"))
  steps.push(press("New invoice"))
  cursor.path = "/invoices/new"
  cursor.items = 1
  cursor.creating = true
  cursor.madeInvoice = true
  cursor.firstItemFree = true
  const client = clientIn(cursor.command)
  if (client) steps.push(set("Client name", client))
  return steps
}

const emailIn = (text: string) => text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/)?.[0]

// Needle may still answer "update the email to …" with add_client. The words decide that it's a change.
function asksToChange(command: string) {
  return /^\s*(?:please |pls |can you |could you )*(?:update|change|edit|set|fix|correct|rename|replace)\b/i.test(command) ||
    /\b(?:update|change|edit|fix|correct)\b.*\b(?:email|address|name)\b/i.test(command)
}

// Which client a change is for: one the words name, among the clients on the page; the client
// that's open; or the one the conversation was last about.
function clientToChange(cursor: Cursor): string | undefined {
  const words = cursor.command.toLowerCase()
  const named = cursor.labels
    .filter((label) => /^Edit (?!INV-)/.test(label))
    .map((label) => label.slice(5))
    .filter((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").toLowerCase()}\\b`).test(words))
    .sort((a, b) => b.length - a.length)[0]
  return named ?? capitalisedClient(cursor.command) ?? cursor.lastClient
}

const notAName = /^(email|e-mail|address|name|client|clients|the|their|his|her|its|my|this|that|it)$/i

// A capitalised name in a change request: "update Initech's email", "change the email of Acme
// Corp", "rename Sahil …". Names written in lower case fall back to the conversation.
function capitalisedClient(command: string): string | undefined {
  const name = String.raw`([A-Z][\w&.-]*(?:\s+[A-Z][\w&.-]*)*)`
  const patterns = [
    new RegExp(name + String.raw`'s\b`),
    new RegExp(String.raw`\b(?:of|for)\s+(?:client\s+)?` + name),
    new RegExp(String.raw`\b(?:[Uu]pdate|[Cc]hange|[Ee]dit|[Ss]et|[Ff]ix|[Cc]orrect|[Rr]ename)\s+(?:client\s+)?` + name),
  ]
  for (const pattern of patterns) {
    const found = command.match(pattern)?.[1]
    if (found && !notAName.test(found.split(/\s+/)[0])) return found
  }
  return undefined
}

function updateClient(cursor: Cursor, args: Record<string, unknown>, call = "update_client"): PlanStep[] {
  const steps: PlanStep[] = []
  const name = value(args, "name")
  const renaming = /\brename\b/i.test(cursor.command) || /\bname\b.+\b(?:to|as)\b/i.test(cursor.command)
  if (cursor.path !== "/clients/:id") {
    const named = value(args, "client")
    const fromName = !renaming && typeof name === "string" && name.trim() && !emailIn(name) ? name.trim() : undefined
    const target = (typeof named === "string" && named.trim()) || fromName || clientToChange(cursor)
    if (!target) {
      cursor.notes.push(`${call}: say which client to change, or open it first.`)
      return []
    }
    steps.push(...goTo(cursor, "clients"), press(`Edit ${target}`))
    cursor.path = "/clients/:id"
  }
  let email = value(args, "email") ?? emailIn(cursor.command)
  let address = value(args, "address") ?? cursor.command.match(/\baddress\s+(?:to|as|is)\s+(.+?)\s*$/i)?.[1]
  if (typeof address === "string" && emailIn(address) && /\bemail\b/i.test(cursor.command)) {
    email ??= address
    address = undefined
  }
  if (email) steps.push(set("Email", String(email)))
  if (address) steps.push(set("Address", String(address)))
  if (renaming && typeof name === "string" && name.trim() && !emailIn(name)) steps.push(set("Name", name.trim()))
  if (!steps.some((step) => step.action === "setValue")) {
    cursor.notes.push(`${call}: I couldn't tell what to change.`)
    return []
  }
  cursor.path = "/clients"
  return [...steps, press("Save changes")]
}

function clientName(cursor: Cursor, args: Record<string, unknown>) {
  const named = value(args, "name") ?? value(args, "client")
  if (typeof named === "string" && named.trim()) return named.trim()
  return clientToChange(cursor)
}

// Steps for a call that changes the open invoice, starting one first when none is open.
function onInvoice(cursor: Cursor, call: string, fill: () => PlanStep[]): PlanStep[] {
  if (onForm(cursor)) return fill()
  const start = startInvoice(cursor, call)
  return start ? [...start, ...fill()] : []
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
  if (description !== undefined) cursor.added.push(String(description).trim().toLowerCase())
  const { quantity, rate } = itemAmounts(cursor, args)
  if (description !== undefined) steps.push(set(`Item ${n} description`, description))
  if (quantity !== undefined) steps.push(set(`Item ${n} quantity`, quantity))
  if (rate !== undefined) steps.push(set(`Item ${n} rate`, rate))
  return steps
}

const fieldCalls = new Set([
  "add_line_item",
  "set_tax",
  "set_currency",
  "set_due_date",
  "set_discount",
  "set_notes",
  "pick_client",
])

export class UnknownCall extends Error {}

// One call → the steps that do it from where the cursor is. Moves the cursor along.
export function stepsFor(call: ToolCall, cursor: Cursor): PlanStep[] {
  const args = call.arguments
  const steps: PlanStep[] = []
  // A line item that came first already started this new invoice: fill it in, don't start another.
  const joining = call.name === "create_invoice" && cursor.creating
  if (cursor.creating && !joining && !fieldCalls.has(call.name) && call.name !== "save_invoice") steps.push(...finishCreate(cursor))

  switch (call.name) {
    case "create_invoice": {
      if (joining || cursor.madeInvoice) {
        if (!cursor.creating) {
          cursor.notes.push("create_invoice: a new invoice is already made for this request.")
          return steps
        }
        const client = value(args, "client")
        if (client !== undefined && client !== "") steps.push(set("Client name", client))
        const description = String(value(args, "description") ?? "").trim().toLowerCase()
        const hasItem = description !== "" && !cursor.added.includes(description)
        return hasItem ? [...steps, ...lineItem(cursor, args)] : steps
      }
      if (cursor.path === "/invoices/:id" || (cursor.path !== "/" && cursor.path !== "/invoices" && cursor.path !== "/invoices/new"))
        steps.push(...goTo(cursor, "invoices"))
      if (cursor.path !== "/invoices/new") steps.push(press("New invoice"))
      cursor.path = "/invoices/new"
      cursor.items = 1
      cursor.creating = true
      cursor.madeInvoice = true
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
      return [...steps, ...onInvoice(cursor, call.name, () => lineItem(cursor, args))]
    case "set_tax":
      return [...steps, ...onInvoice(cursor, call.name, () => [set("Tax rate", value(args, "percent") ?? 0)])]
    case "set_currency": {
      // The dashboard's currency only shows when invoices use more than one.
      if (!onForm(cursor) && cursor.path !== "/") steps.push(...goTo(cursor, "dashboard"))
      return [...steps, set("Currency", value(args, "currency") ?? "")]
    }
    case "set_due_date": {
      const days = Number(value(args, "days_from_today"))
      if (!Number.isFinite(days)) {
        cursor.notes.push("set_due_date: days_from_today must be a number.")
        return steps
      }
      return [...steps, ...onInvoice(cursor, call.name, () => [set("Due date", { inDays: Math.round(days) })])]
    }
    case "set_discount":
      return [...steps, ...onInvoice(cursor, call.name, () => [set("Discount", value(args, "amount") ?? 0)])]
    case "set_notes":
      return [...steps, ...onInvoice(cursor, call.name, () => [set("Notes", value(args, "notes") ?? "")])]
    case "pick_client":
      return [
        ...steps,
        ...onInvoice(cursor, call.name, () => [set("Saved client", value(args, "client") ?? "")]),
      ]
    case "save_invoice":
      if (cursor.creating) return [...steps, ...finishCreate(cursor)]
      if (cursor.path === "/invoices/:id") return [...steps, press("Save changes")]
      if (!cursor.madeInvoice) cursor.notes.push("save_invoice: no invoice is open to save.")
      return steps
    case "find_invoice":
    case "open_invoice": {
      // Needle sometimes answers "show me my clients" with open_invoice({number: "clients"}).
      const page = pageNames[String(args.number ?? "").trim().toLowerCase()]
      if (page) return [...steps, ...goTo(cursor, page)]
      if (!/\d/.test(String(args.number ?? ""))) {
        cursor.notes.push("open_invoice: that isn't an invoice number.")
        return steps
      }
      const number = invoiceNumber(args.number)
      if (cursor.path === "/" && cursor.labels.includes(`Open ${number}`)) {
        cursor.path = "/invoices/:id"
        return [...steps, press(`Open ${number}`)]
      }
      steps.push(...goTo(cursor, "invoices"))
      cursor.path = "/invoices/:id"
      return [...steps, press(`Edit ${number}`)]
    }
    case "mark_paid": {
      if (!/\bpaid\b/i.test(cursor.command)) {
        cursor.notes.push("mark_paid: the request doesn't say the invoice was paid.")
        return steps
      }
      if (!/\d/.test(String(args.number ?? ""))) {
        cursor.notes.push("mark_paid: that isn't an invoice number.")
        return steps
      }
      const number = invoiceNumber(args.number)
      if (cursor.path === "/invoices/:id") {
        return [...steps, set("Status", "Paid"), press("Save changes")]
      }
      return [...steps, ...goTo(cursor, "invoices"), press(`Mark paid ${number}`)]
    }
    case "delete_invoice": {
      if (!/\d/.test(String(args.number ?? ""))) {
        cursor.notes.push("delete_invoice: that isn't an invoice number.")
        return steps
      }
      const number = invoiceNumber(args.number)
      return [...steps, ...goTo(cursor, "invoices"), press(`Delete ${number}`, ["Delete"])]
    }
    case "update_client":
      return [...steps, ...updateClient(cursor, args)]
    case "delete_client": {
      const name = clientName(cursor, args)
      if (!name) {
        cursor.notes.push("delete_client: say which client to delete.")
        return steps
      }
      return [...steps, ...goTo(cursor, "clients"), press(`Delete ${name}`, ["Delete"])]
    }
    case "add_client": {
      if (asksToChange(cursor.command)) return [...steps, ...updateClient(cursor, args, "add_client")]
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
export function stepsForCalls(
  calls: ToolCall[],
  cursor: Cursor,
  { finish = true }: { finish?: boolean } = {},
): { steps: PlanStep[]; skipped: string[] } {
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
  return { steps: finish ? [...steps, ...finishCreate(cursor)] : steps, skipped }
}
