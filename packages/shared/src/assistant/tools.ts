// The tools the assistant's models pick from: the on-device model in the browser and the hosted
// model on the server both get this list, so both see the same functions.

export type ToolSchema = { name: string; description: string; parameters: Record<string, unknown> }
export type ToolCall = { name: string; arguments: Record<string, unknown> }

// Raise this when a tool is removed or renamed or its arguments change, because an older app may be
// talking to a newer server.
export const TOOLS_VERSION = 2

export const ASSISTANT_PAGES = ["home", "invoices", "clients", "items", "payments", "reports", "settings"] as const
export type AssistantPage = (typeof ASSISTANT_PAGES)[number]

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
    { page: { type: "string", enum: [...ASSISTANT_PAGES], description: "Which page" } },
    ["page"],
  ),
]
