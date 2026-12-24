// The tools the online model picks from: the on-device model's 18 (tools.ts, with a longer
// go_to_page) and the ones only the online model gets. What each does is in
// client/src/assistant/online/, one file per group here. See docs/phase-10.md.

import { ASSISTANT_PAGES, TOOLS, type ToolSchema } from "./tools.ts"

export const ONLINE_PAGES = [
  ...ASSISTANT_PAGES,
  "credit_notes",
  "quotes",
  "recurring",
  "sales_receipts",
  "purchase_orders",
  "suppliers",
  "stock",
  "count_stock",
  "time",
  "projects",
  "expenses",
  "bill_work",
  "invoice_settings",
  "tax_settings",
] as const
export type OnlinePage = (typeof ONLINE_PAGES)[number]

export const RECORD_KINDS = [
  "invoice",
  "quote",
  "credit_note",
  "sales_receipt",
  "purchase_order",
  "client",
  "supplier",
  "item",
  "project",
  "recurring",
  "expense",
] as const

export const DOCUMENT_KINDS = ["invoice", "quote", "credit_note", "sales_receipt", "purchase_order"] as const

export const DOCUMENT_ACTIONS = [
  "issue",
  "copy",
  "print",
  "remind",
  "void",
  "delete",
  "accept",
  "decline",
  "invoice",
  "make_recurring",
  "credit",
] as const

const text = (description: string) => ({ type: "string", description })
const number = (description: string) => ({ type: "number", description })
const choice = (values: readonly string[], description: string) => ({ type: "string", enum: [...values], description })
const day = (description: string) => text(`${description}, as YYYY-MM-DD`)

const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown> = {},
  required: string[] = [],
): ToolSchema => ({ name, description, parameters: { type: "object", properties, required } })

const gettingAround: ToolSchema[] = [
  tool(
    "open_record",
    "Open one saved record: a document, client, supplier, item, project, recurring invoice or expense.",
    {
      kind: choice(RECORD_KINDS, "What it is"),
      number: text("A document's number, exactly as said, like INV-0003"),
      name: text("Its name, or for a document the client, customer or supplier"),
    },
    ["kind"],
  ),
]

const documents: ToolSchema[] = [
  tool(
    "create_document",
    "Create a new quote, credit note, sales receipt or purchase order. For an invoice use create_invoice.",
    {
      kind: choice(["quote", "credit_note", "sales_receipt", "purchase_order"], "Which document"),
      client: text("Client, customer or supplier name"),
      description: text("What the line item is for"),
      quantity: number("How many, or hours"),
      rate: number("Price per unit or hour"),
      number: text("For a credit note, the number of the invoice it credits, exactly as said"),
    },
    ["kind"],
  ),
  tool(
    "document_action",
    "Do something to an existing document. Leave out number and client to mean the one that's open.",
    {
      kind: choice(DOCUMENT_KINDS, "Which kind of document"),
      action: choice(
        DOCUMENT_ACTIONS,
        "issue also means take payment on a sales receipt or order a purchase order; delete is for drafts; " +
          "invoice turns a quote into an invoice; credit makes a credit note or a return",
      ),
      number: text("Its number, exactly as said"),
      client: text("Client, customer or supplier name, when no number was said"),
    },
    ["kind", "action"],
  ),
  tool("set_document_details", "Set dates, terms, PO number or shipping on the draft that's open.", {
    issue_date: day("Issue date"),
    due_date: day("Due date, a quote's valid-until date, or a purchase order's deliver-by date"),
    terms: text("Terms"),
    po_number: text("PO number, or a purchase order's reference"),
    shipping: number("Shipping charge"),
  }),
  tool("edit_line", "Change a line item on the draft that's open.", {
    line: number("Which line, counting from 1"),
    item: text("Which line, by its current name"),
    new_name: text("New name"),
    description: text("New description"),
    quantity: number("New quantity"),
    rate: number("New price per unit"),
  }),
  tool("remove_line", "Remove a line item from the draft that's open.", {
    line: number("Which line, counting from 1"),
    item: text("Which line, by its name, or shipping"),
  }),
]

// One group for each area still to come.
const recurring: ToolSchema[] = [
  tool(
    "create_recurring",
    "Set up a new recurring invoice with one line. It only makes drafts; nothing is issued by itself.",
    {
      client: text("Client name"),
      description: text("What the line item is for"),
      quantity: number("How many, or hours"),
      rate: number("Price per unit or hour"),
      name: text("A name for the recurring invoice"),
      frequency: choice(["weekly", "monthly", "quarterly", "yearly"], "How often; monthly when not said"),
      every: number("Repeat every so many weeks, months and so on, like 2 for every other"),
      start_date: day("First date"),
      end_date: day("Last date"),
      terms_days: number("Days until each invoice is due"),
      po_number: text("PO number"),
    },
    ["client"],
  ),
  tool(
    "recurring_action",
    "Pause, resume, archive or restore a recurring invoice. Leave out name to mean the one that's open.",
    {
      action: choice(["pause", "resume", "archive", "restore"], "What to do"),
      name: text("Its name, or its client's name"),
    },
    ["action"],
  ),
]
const paid = {
  method: text("Payment method, such as Check, ACH or Card"),
  reference: text("Reference, such as a check or transaction number"),
  notes: text("Notes"),
}
const payments: ToolSchema[] = [
  tool(
    "record_payment",
    "Record money a client paid: on one invoice (invoice), or from a client and spread over their open " +
      "invoices (client, no invoice). Leave out both to mean what's open. To mark an invoice simply paid in full use mark_paid.",
    {
      invoice: text("Invoice number, exactly as said"),
      client: text("Client name"),
      amount: number("How much was paid, exactly as said"),
      date: day("Date paid"),
      currency: text("Three-letter currency code, only when said"),
      ...paid,
      keep_extra: { type: "boolean", description: "True when told to keep an overpayment as the client's credit" },
    },
  ),
  tool("refund_payment", "Record money given back to a client out of their unused credit (a payment or credit note).", {
    client: text("Client name"),
    credit_note: text("Credit note number the credit is from, exactly as said"),
    payment_date: day("Date of the payment the credit is from"),
    amount: number("How much was refunded, exactly as said; leave out for all that's left"),
    date: day("Date refunded"),
    ...paid,
  }),
  tool("reverse_payment", "Undo a recorded payment or refund that was a mistake. It stays in the history.", {
    kind: choice(["payment", "refund"], "What to reverse; payment unless a refund was meant"),
    invoice: text("Number of the invoice the payment is on, exactly as said"),
    client: text("Client name"),
    payment_date: day("The date of the payment or refund being reversed"),
    amount: number("The amount of the payment or refund being reversed"),
    reference: text("Its reference or method, when said"),
  }),
  tool("apply_credit", "Use a client's unused credit (from a payment or credit note) to pay open invoices.", {
    invoice: text("Invoice number to apply it to, exactly as said"),
    client: text("Client name"),
    credit_note: text("Credit note number the credit is from, exactly as said"),
    payment_date: day("Date of the payment the credit is from"),
    amount: number("How much to apply, only when said"),
  }),
]
const contactFields = {
  email: text("Email"),
  phone: text("Phone number"),
  tax_id: text("Tax ID"),
  currency: text("Their currency, as a three-letter code"),
  terms_days: number("Payment terms in days (clients only)"),
  default_tax: text("Default tax by name or rate, or none (clients only)"),
  notes: text("Private notes about them"),
  contractor: { type: "boolean", description: "Is a 1099 contractor (suppliers only)" },
  billing_line1: text("Billing address, first line"),
  billing_line2: text("Billing address, second line"),
  billing_city: text("Billing city"),
  billing_state: text("Billing state or province"),
  billing_postal_code: text("Billing postal or ZIP code"),
  billing_country: text("Billing country"),
  shipping_line1: text("Ship-to address, first line"),
  shipping_line2: text("Ship-to address, second line"),
  shipping_city: text("Ship-to city"),
  shipping_state: text("Ship-to state or province"),
  shipping_postal_code: text("Ship-to postal or ZIP code"),
  shipping_country: text("Ship-to country"),
  contact_name: text("A contact person's name"),
  contact_role: text("That person's job or role"),
  contact_email: text("That person's email"),
  contact_phone: text("That person's phone"),
  contact_primary: { type: "boolean", description: "Make that person the primary contact" },
  exemption_state: text("State of a sales tax exemption (clients only)"),
  exemption_certificate: text("Its certificate number"),
  exemption_expires: day("Its expiry date"),
}
const contacts: ToolSchema[] = [
  tool(
    "add_contact",
    "Add a new supplier, or a new client with more than a name, email and billing address line " +
      "(for just those use add_client).",
    {
      role: choice(["client", "supplier"], "Client or supplier"),
      name: text("Their name"),
      also_other: { type: "boolean", description: "A client who is also a supplier, or the other way round" },
      ...contactFields,
    },
    ["role", "name"],
  ),
  tool(
    "update_contact",
    "Change any detail of a supplier, or of a client. For only a client's name, email or first address " +
      "line use update_client. Leave out name to mean the one that's open.",
    {
      role: choice(["client", "supplier"], "Client or supplier"),
      name: text("Their name now"),
      new_name: text("New name"),
      also_other: { type: "boolean", description: "Whether a client is also a supplier, or the other way round" },
      contact_new_name: text("New name for the contact person"),
      contact_action: choice(["add", "change"], "Add a new contact person, or change the one named"),
      ...contactFields,
    },
    ["role"],
  ),
  tool(
    "archive_contact",
    "Archive or restore a supplier, or restore an archived client. To archive a client, delete_client does it too.",
    {
      role: choice(["client", "supplier"], "Client or supplier"),
      name: text("Their name; leave out to mean the one that's open"),
      action: choice(["archive", "restore"], "Which to do"),
    },
    ["role", "action"],
  ),
]
const itemFields = {
  kind: choice(["service", "product"], "Service or product"),
  price: number("Price of one, in the business's currency"),
  description: text("Description"),
  unit: text("What one of it is, such as hour, box or each"),
  taxable: { type: "boolean", description: "Whether tax applies" },
  sku: text("A product's SKU"),
  barcode: text("A product's barcode"),
  cost: number("What you pay for one product"),
  track_stock: { type: "boolean", description: "Keep track of a product's stock" },
  reorder_level: number("Stock at or below which to reorder"),
  on_hand: number("How many are there now, when stock starts being tracked"),
}

const itemsAndStock: ToolSchema[] = [
  tool("add_item", "Add a service or product to the items list.", { name: text("Item name"), ...itemFields }, ["name"]),
  tool(
    "update_item",
    "Change a saved item. To change how many are in stock, use adjust_stock.",
    { item: text("Its current name"), new_name: text("New name"), ...itemFields },
    ["item"],
  ),
  tool(
    "archive_item",
    "Archive an item, or restore an archived one.",
    { item: text("Item name"), restore: { type: "boolean", description: "true to bring an archived item back" } },
    ["item"],
  ),
  tool(
    "adjust_stock",
    "Change the stock of an item: add some, remove some, or set it to a counted number.",
    {
      item: text("Item name"),
      action: choice(["add", "remove", "count"], "count means this is how many are there now"),
      quantity: number("How many, exactly as said"),
      note: text("Why it changed, as said, such as damaged; needed to add or remove"),
      unit_cost: number("For add, the cost of one"),
    },
    ["item", "action", "quantity"],
  ),
  tool(
    "receive_order",
    "Receive a delivery against a purchase order. Leave out item and quantity to receive everything left. " +
      "Leave out number and supplier to mean the order that's open.",
    {
      number: text("The order's number, exactly as said"),
      supplier: text("Supplier name, when no number was said"),
      item: text("The one item that arrived"),
      quantity: number("How many of it arrived"),
      unit_cost: number("Cost of one"),
      note: text("Note, such as a packing slip number"),
    },
  ),
]
const timeAndExpenses: ToolSchema[] = [
  tool("start_timer", "Start a timer on a project. A timer already running is stopped and kept.", {
    project: text("Project name"),
    client: text("The project's client, if said"),
    note: text("What is being worked on"),
  }),
  tool("stop_timer", "Stop the running timer and keep its time."),
  tool(
    "add_time",
    "Add time already worked to a project.",
    {
      project: text("Project name"),
      client: text("The project's client, if said"),
      duration: text("How long, such as 1:30, 1.5 (hours), 90m or 1h 30m"),
      date: day("Day it was worked, today if not said"),
      note: text("What was done"),
      billable: { type: "boolean", description: "false if it isn't billable" },
    },
    ["duration"],
  ),
  tool(
    "add_project",
    "Create a project for a client.",
    {
      client: text("A saved client's name"),
      name: text("Project name"),
      hourly_rate: number("Rate an hour"),
      currency: text("Three-letter currency code"),
      notes: text("Notes"),
    },
    ["client", "name"],
  ),
  tool("add_expense", "Record money spent, or miles driven. Give amount or miles.", {
    amount: number("How much was spent"),
    miles: number("Miles driven"),
    rate_per_mile: number("Rate per mile"),
    category: text("Expense category, such as Travel, Meals or Supplies"),
    date: day("Date of the expense"),
    supplier: text("A saved supplier's name"),
    description: text("What it was for"),
    payment_method: text("How it was paid, such as Card or Check"),
    client: text("A saved client it was for"),
    project: text("Project it was for"),
    billable: { type: "boolean", description: "true to bill it to the client" },
    currency: text("Three-letter currency code"),
  }),
  tool("bill_work", "Make a draft invoice from a client's unbilled time and expenses. It isn't issued.", {
    client: text("Client name"),
    currency: text("Three-letter currency code, when there is work in more than one"),
    time_lines: choice(["project", "entry"], "One line per project, or one per time entry"),
  }),
]
const reportIds = [
  "profit",
  "aging",
  "sales_by_client",
  "sales_by_item",
  "time",
  "stock_value",
  "tax",
  "year_end",
] as const
const periods = [
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "this_year",
  "last_year",
  "last_12_months",
  "all_time",
] as const
const dates = {
  period: choice(periods, "A named period"),
  from: day("Start of the dates"),
  to: day("End of the dates"),
  currency: text("Currency code, like USD"),
}

const reports: ToolSchema[] = [
  tool(
    "open_report",
    "Open a report, with its dates and options. profit is profit and loss, aging is who owes what, " +
      "accountant is everything for an accountant.",
    {
      report: choice([...reportIds, "accountant"], "Which report"),
      ...dates,
      basis: choice(["invoiced", "cash"], "Count income when invoiced or when paid"),
      year: number("For the year-end report"),
    },
    ["report"],
  ),
  tool("open_statement", "Open a client's statement. Leave out client to mean the one that's open.", {
    client: text("Client name"),
    ...dates,
  }),
  tool("export_csv", "Download a CSV of the list, report or statement that's open, or of the one named.", {
    what: choice(["invoices", "expenses", "stock", ...reportIds], "A list or report, when one was said"),
  }),
]
const settings: ToolSchema[] = [
  tool("set_business_details", "Change the business's own details, shown on its invoices.", {
    name: text("Business name"),
    legal_name: text("Legal name"),
    tax_id: text("Tax ID, such as an EIN"),
    email: text("Business email"),
    phone: text("Business phone"),
    website: text("Website"),
    address_line1: text("Street address"),
    address_line2: text("Second address line"),
    city: text("City"),
    state: text("State"),
    postal_code: text("ZIP or postal code"),
  }),
  tool(
    "add_tax",
    "Add a tax to charge on invoice lines.",
    {
      name: text("The tax's name, like Sales tax"),
      rate: number("Its percentage"),
      jurisdiction: choice(["state", "county", "city", "other"], "Who levies it"),
    },
    ["name", "rate"],
  ),
  tool(
    "archive_tax",
    "Stop offering a tax, or one of its rates, on new documents.",
    { name: text("Its name"), kind: choice(["tax", "rate"], "A tax, or one of the rates it's made of") },
    ["name"],
  ),
]

const goToPage = tool(
  "go_to_page",
  "Go to a page of the app.",
  { page: choice(ONLINE_PAGES, "Which page") },
  ["page"],
)

export const ONLINE_TOOLS: ToolSchema[] = [
  ...TOOLS.map((shared) => (shared.name === "go_to_page" ? goToPage : shared)),
  ...gettingAround,
  ...documents,
  ...recurring,
  ...payments,
  ...contacts,
  ...itemsAndStock,
  ...timeAndExpenses,
  ...reports,
  ...settings,
]
