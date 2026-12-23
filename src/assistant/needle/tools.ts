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

// Each page's address and its name in the command menu, which is how the steps get there.
const PAGES = {
  home: ["/next", "Home"],
  invoices: ["/next/invoices", "Invoices"],
  clients: ["/next/clients", "Clients"],
  items: ["/next/items", "Items"],
  payments: ["/next/payments", "Payments"],
  reports: ["/next/reports", "Reports"],
  settings: ["/next/settings", "Settings"],
} as const

type PageName = keyof typeof PAGES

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
  tool("set_tax", "Set the tax rate on the invoice that's open.", {
    percent: number("Tax in percent, like 18"),
    name: text("Name of the tax, if the request gives one, like GST"),
  }),
  tool(
    "set_currency",
    "Change the currency of the invoice that's open, or of the totals on the home page.",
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
  tool("delete_invoice", "Delete or void an invoice by its number.", { number: text("Invoice number, like INV-0003") }, ["number"]),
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
  tool("delete_draft", "Delete a client's draft invoice, which has no number yet.", { client: text("Client name") }, ["client"]),
  tool("delete_client", "Delete or archive a saved client.", { name: text("Client name") }, ["name"]),
  tool(
    "go_to_page",
    "Go to a page of the app.",
    { page: { type: "string", enum: Object.keys(PAGES), description: "Which page" } },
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
  const items = labels.filter((label) => /^Remove line \d+$/.test(label)).length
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

const pageNames: Record<string, PageName> = {
  dashboard: "home",
  home: "home",
  overview: "home",
  invoices: "invoices",
  invoice: "invoices",
  bills: "invoices",
  clients: "clients",
  client: "clients",
  customers: "clients",
  items: "items",
  products: "items",
  payments: "payments",
  reports: "reports",
  settings: "settings",
}

// A command that only asks to see a page ("Can you show me my clients?", "clients"), which the
// runner answers without the model.
export function pageAskedFor(command: string): PageName | undefined {
  const match = command
    .trim()
    .match(
      /^(?:(?:can|could|would) you |please |pls )*(?:(?:go|take me|navigate|switch|jump) (?:back )?to |show(?: me)? |open |view |see |list )?(?:my |the |all |all of my )*(dashboard|home|overview|invoices|bills|clients|customers|items|products|payments|reports|settings)(?: page| list| screen)?(?:,? please| pls)?\s*[?.!]*$/i,
    )
  return match ? pageNames[match[1].toLowerCase()] : undefined
}

const NEW_INVOICE = "/next/invoices/new"
const EDIT_INVOICE = "/next/invoices/:id/edit"
const VIEW_INVOICE = "/next/invoices/:id"
const EDIT_CLIENT = "/next/clients/:id/edit"
const VIEW_CLIENT = "/next/clients/:id"

const onForm = (cursor: Cursor) => cursor.path === NEW_INVOICE || cursor.path === EDIT_INVOICE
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

function goTo(cursor: Cursor, page: PageName): PlanStep[] {
  const [path, label] = PAGES[page]
  if (cursor.path === path) return []
  cursor.path = path
  // What was on the page before isn't any more.
  cursor.labels = []
  return [
    { ref: "Commands", action: "setOpen", args: [true] },
    { ref: "Search commands", action: "run", args: [label] },
  ]
}

// Presses an action in a row's menu. A row that isn't known to be on the page is searched for
// first: the list shows 50 at a time, and a filter may be hiding it.
function rowAction(cursor: Cursor, page: "invoices" | "clients", row: string, action: string): PlanStep[] {
  const steps = goTo(cursor, page)
  const ref = `Actions for ${row}`
  if (!cursor.labels.some((label) => label.toLowerCase() === ref.toLowerCase())) {
    // Archived clients have a filter of their own; "all" and "active" are what the lists open with.
    if (!steps.length) steps.push(set(`Filter ${page}`, page === "invoices" ? "all" : "active"))
    steps.push(set(`Search ${page}`, row.replace(/^draft for /, "draft ")))
  }
  return [...steps, press(ref, [action])]
}

// Chooses a client by name in the invoice form, adding them if they aren't saved yet.
const chooseClient = (name: string): PlanStep[] => [
  { ref: "Client", action: "setOpen", args: [true] },
  { ref: "Client", action: "setQuery", args: [name] },
  set("Client", name),
  { ref: "Client", action: "setOpen", args: [false] },
]

// Ends an invoice that create_invoice started, once the calls that fill it are done. The form saves
// its draft by itself, so this only leaves it. Issuing stays with the person.
export function finishCreate(cursor: Cursor): PlanStep[] {
  if (!cursor.creating) return []
  cursor.creating = false
  cursor.path = VIEW_INVOICE
  return [press("Done")]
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
  if (cursor.path !== "/next" && cursor.path !== "/next/invoices") steps.push(...goTo(cursor, "invoices"))
  steps.push(press("New invoice"))
  cursor.path = NEW_INVOICE
  cursor.items = 1
  cursor.creating = true
  cursor.madeInvoice = true
  cursor.firstItemFree = true
  const client = clientIn(cursor.command)
  if (client) steps.push(...chooseClient(client))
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
    .filter((label) => cursor.path === "/next/clients" && /^Actions for /.test(label))
    .map((label) => label.slice(12))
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

// Needle can take an invoice request for a client one: "initech invoice: design, 3 x 120" came back
// as a new address, "3 x 120". Words about an invoice, with none about a client's details, never
// add or change a client.
function onlyAboutInvoice(cursor: Cursor, call: string) {
  const { command } = cursor
  const invoice = /\b(?:invoices?|invocie|bill)\b/i.test(command)
  const client = /\b(?:clients?|customers?|e-?mail|address|rename|name\s+(?:to|as))\b/i.test(command) || emailIn(command)
  if (!invoice || client) return false
  cursor.notes.push(`${call}: that sounds like an invoice, so I left your clients alone. Try "make an invoice for" and the client's name.`)
  return true
}

function updateClient(cursor: Cursor, args: Record<string, unknown>, call = "update_client"): PlanStep[] {
  if (onlyAboutInvoice(cursor, call)) return []
  const steps: PlanStep[] = []
  const name = value(args, "name")
  const renaming = /\brename\b/i.test(cursor.command) || /\bname\b.+\b(?:to|as)\b/i.test(cursor.command)
  if (cursor.path === VIEW_CLIENT) {
    steps.push(press("Edit"))
    cursor.path = EDIT_CLIENT
  }
  if (cursor.path !== EDIT_CLIENT) {
    const named = value(args, "client")
    const fromName = !renaming && typeof name === "string" && name.trim() && !emailIn(name) ? name.trim() : undefined
    const target = (typeof named === "string" && named.trim()) || fromName || clientToChange(cursor)
    if (!target) {
      cursor.notes.push(`${call}: say which client to change, or open it first.`)
      return []
    }
    steps.push(...rowAction(cursor, "clients", target, "Edit"))
    cursor.path = EDIT_CLIENT
  }
  let email = value(args, "email") ?? emailIn(cursor.command)
  let address = value(args, "address") ?? cursor.command.match(/\baddress\s+(?:to|as|is)\s+(.+?)\s*$/i)?.[1]
  if (typeof address === "string" && emailIn(address) && /\bemail\b/i.test(cursor.command)) {
    email ??= address
    address = undefined
  }
  const before = steps.length
  if (email) steps.push(set("Client email", String(email)))
  if (address) steps.push(set("Billing address line 1", String(address)))
  if (renaming && typeof name === "string" && name.trim() && !emailIn(name)) steps.push(set("Client name", name.trim()))
  if (steps.length === before) {
    cursor.notes.push(`${call}: I couldn't tell what to change.`)
    return []
  }
  cursor.path = VIEW_CLIENT
  return [...steps, press("Save")]
}

function clientName(cursor: Cursor, args: Record<string, unknown>) {
  const named = value(args, "name") ?? value(args, "client")
  if (typeof named === "string" && named.trim()) return named.trim()
  return clientToChange(cursor)
}

// Steps for a call that changes the open invoice, starting one first when none is open.
function onInvoice(cursor: Cursor, call: string, fill: () => PlanStep[]): PlanStep[] {
  if (onForm(cursor)) return fill()
  if (cursor.path === VIEW_INVOICE) {
    cursor.notes.push(`${call}: this invoice isn't open for editing. If it's a draft, press Edit first.`)
    return []
  }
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
    steps.push(press("Add line"))
    n = ++cursor.items
  }
  const description = value(args, "description")
  if (description !== undefined) cursor.added.push(String(description).trim().toLowerCase())
  const { quantity, rate } = itemAmounts(cursor, args)
  if (description !== undefined) steps.push(set(`Line ${n} > Name`, description))
  if (quantity !== undefined) steps.push(set(`Line ${n} > Quantity`, quantity))
  if (rate !== undefined) steps.push(set(`Line ${n} > Unit price`, rate))
  return steps
}

// Each line has its own tax, chosen by name. Only the page knows the names, so the runner finds
// the one meant (see TaxNamed).
function taxSteps(cursor: Cursor, args: Record<string, unknown>): PlanStep[] {
  const percent = value(args, "percent")
  const tax = percent !== undefined && percent !== "" ? `${String(percent).replace(/\s*%$/, "")}%` : value(args, "name")
  if (tax === undefined || tax === "") {
    cursor.notes.push("set_tax: say which tax.")
    return []
  }
  return Array.from({ length: cursor.items }, (_, i) => set(`Line ${i + 1} > Tax`, { tax: String(tax) }))
}

function discountSteps(cursor: Cursor, args: Record<string, unknown>): PlanStep[] {
  const said = String(value(args, "amount") ?? 0)
  const percent = said.endsWith("%") || new RegExp(String.raw`\b${said.replace(/[^\d.]/g, "").replace(".", "\\.")}\s*(?:%|percent\b)`, "i").test(cursor.command)
  return [set("Totals > Percent or amount", percent ? "percent" : "fixed"), set("Totals > Discount", said.replace(/%$/, ""))]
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
        if (client !== undefined && client !== "") steps.push(...chooseClient(String(client)))
        const description = String(value(args, "description") ?? "").trim().toLowerCase()
        const hasItem = description !== "" && !cursor.added.includes(description)
        return hasItem ? [...steps, ...lineItem(cursor, args)] : steps
      }
      if (cursor.path !== "/next" && cursor.path !== "/next/invoices" && cursor.path !== NEW_INVOICE)
        steps.push(...goTo(cursor, "invoices"))
      if (cursor.path !== NEW_INVOICE) steps.push(press("New invoice"))
      cursor.path = NEW_INVOICE
      cursor.items = 1
      cursor.creating = true
      cursor.madeInvoice = true
      const client = value(args, "client")
      if (client !== undefined && client !== "") steps.push(...chooseClient(String(client)))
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
      return [...steps, ...onInvoice(cursor, call.name, () => taxSteps(cursor, args))]
    case "set_currency": {
      // The home page's currency only shows when invoices use more than one.
      if (!onForm(cursor) && cursor.path !== "/next") steps.push(...goTo(cursor, "home"))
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
      return [...steps, ...onInvoice(cursor, call.name, () => discountSteps(cursor, args))]
    case "set_notes":
      return [...steps, ...onInvoice(cursor, call.name, () => [set("Notes", value(args, "notes") ?? "")])]
    case "pick_client":
      return [
        ...steps,
        ...onInvoice(cursor, call.name, () => chooseClient(String(value(args, "client") ?? ""))),
      ]
    case "save_invoice":
      if (cursor.creating) return [...steps, ...finishCreate(cursor)]
      if (onForm(cursor)) {
        cursor.path = VIEW_INVOICE
        return [...steps, press("Done")]
      }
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
      steps.push(...rowAction(cursor, "invoices", invoiceNumber(args.number), "Open"))
      cursor.path = VIEW_INVOICE
      return steps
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
      return [...steps, ...rowAction(cursor, "invoices", invoiceNumber(args.number), "Mark paid")]
    }
    case "delete_invoice": {
      if (!/\d/.test(String(args.number ?? ""))) {
        cursor.notes.push("delete_invoice: that isn't an invoice number.")
        return steps
      }
      const number = invoiceNumber(args.number)
      // An issued invoice stays in the records, so it's voided. The dialog says so, and the bridge
      // asks the person before its button is pressed.
      return [
        ...steps,
        ...rowAction(cursor, "invoices", number, "Void…"),
        press(`Void ${number}?`, ["Void invoice"]),
      ]
    }
    case "delete_draft": {
      const client = value(args, "client")
      if (client === undefined || client === "") {
        cursor.notes.push("delete_draft: say whose draft to delete.")
        return steps
      }
      return [...steps, ...rowAction(cursor, "invoices", `draft for ${client}`, "Delete")]
    }
    case "update_client":
      return [...steps, ...updateClient(cursor, args)]
    case "delete_client": {
      const name = clientName(cursor, args)
      if (!name) {
        cursor.notes.push("delete_client: say which client to archive.")
        return steps
      }
      // Clients stay in the records too. Archiving one can be undone, so it isn't asked about.
      return [...steps, ...rowAction(cursor, "clients", name, "Archive")]
    }
    case "add_client": {
      if (asksToChange(cursor.command)) return [...steps, ...updateClient(cursor, args, "add_client")]
      if (onlyAboutInvoice(cursor, call.name)) return steps
      if (cursor.path !== "/next" && cursor.path !== "/next/clients" && cursor.path !== "/next/clients/new") steps.push(...goTo(cursor, "clients"))
      if (cursor.path !== "/next/clients/new") steps.push(press("New client"))
      steps.push(set("Client name", value(args, "name") ?? ""))
      const email = value(args, "email")
      if (email !== undefined && email !== "") steps.push(set("Client email", email))
      const address = value(args, "address")
      if (address !== undefined && address !== "") steps.push(set("Billing address line 1", address))
      cursor.path = VIEW_CLIENT
      return [...steps, press("Save")]
    }
    case "go_to_page": {
      const page = pageNames[String(args.page ?? "").trim().toLowerCase()]
      if (!page) throw new UnknownCall(`No page "${String(args.page ?? "")}".`)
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
