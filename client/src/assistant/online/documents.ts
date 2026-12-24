// Documents: create_document, document_action, set_document_details, edit_line and remove_line, and
// the on-device model's invoice tools, which find their invoice without guessing here.

import { finishCreate, stepsFor } from "../needle/tools.ts"
import type { Live, PlanStep, Resolved } from "../plan.ts"
import { findRows, isNumber, isProblem, LISTS, byName, saidNumber, theOne, type Row } from "./find.ts"
import { openFromList } from "./navigate.ts"
import {
  command,
  dialog,
  has,
  heading,
  isDay,
  later,
  leaveEditor,
  moduleOff,
  numberArg,
  pick,
  press,
  set,
  status,
  textArg,
  toEditor,
  type Handlers,
  type OnlineCursor,
} from "./shared.ts"
import type { ModuleId } from "../../db/repos/settings.ts"
import type { ToolCall } from "@open-invoice/shared"

type Kind = "invoice" | "quote" | "credit_note" | "sales_receipt" | "purchase_order"

const KINDS: Record<Kind, { noun: string; path: string; party: string; module?: ModuleId }> = {
  invoice: { noun: "invoice", path: "/invoices", party: "Client" },
  quote: { noun: "quote", path: "/quotes", party: "Client", module: "quotes" },
  credit_note: { noun: "credit note", path: "/credit-notes", party: "Client" },
  sales_receipt: { noun: "sales receipt", path: "/sales-receipts", party: "Customer", module: "stock" },
  purchase_order: { noun: "purchase order", path: "/purchase-orders", party: "Supplier", module: "stock" },
}

const BUTTONS: Record<string, Partial<Record<Kind, string>>> = {
  issue: {
    invoice: "Issue…",
    quote: "Issue…",
    credit_note: "Issue…",
    sales_receipt: "Take payment…",
    purchase_order: "Order…",
  },
  copy: { invoice: "Copy", quote: "Copy", sales_receipt: "Copy", purchase_order: "Copy" },
  print: {
    invoice: "Print / Save PDF",
    quote: "Print / Save PDF",
    credit_note: "Print / Save PDF",
    sales_receipt: "Print / Save PDF",
    purchase_order: "Print / Save PDF",
  },
  remind: { invoice: "Remind…" },
  void: {
    invoice: "Void…",
    quote: "Void…",
    credit_note: "Void…",
    sales_receipt: "Void…",
    purchase_order: "Void…",
  },
  delete: {
    invoice: "Delete",
    quote: "Delete",
    credit_note: "Delete",
    sales_receipt: "Delete",
    purchase_order: "Delete",
  },
  accept: { quote: "Accept" },
  decline: { quote: "Decline…" },
  invoice: { quote: "Create invoice…" },
  make_recurring: { invoice: "Make recurring" },
  credit: { invoice: "Credit note", sales_receipt: "Return…" },
}

const VOID_BUTTON: Record<Kind, string> = {
  invoice: "Void invoice",
  quote: "Void quote",
  credit_note: "Void credit note",
  sales_receipt: "Void receipt",
  purchase_order: "Void order",
}

const actionWords: Record<string, string> = {
  issue: "issued",
  copy: "copied",
  print: "printed",
  remind: "reminded",
  void: "voided",
  delete: "deleted",
  accept: "accepted",
  decline: "declined",
  invoice: "turned into an invoice",
  make_recurring: "made recurring",
  credit: "credited",
}

const OWED = ["Sent", "Partly paid", "Overdue"]

// Which rows an action can be meant for, when only a name was said.
const forAction: Record<string, (status: string) => boolean> = {
  issue: (status) => status === "Draft",
  delete: (status) => status === "Draft",
  remind: (status) => OWED.includes(status),
  void: (status) => status !== "Draft" && status !== "Void",
  credit: (status) => status !== "Draft" && status !== "Void",
  accept: (status) => status === "Sent" || status === "Expired",
  decline: (status) => status === "Sent" || status === "Expired",
  invoice: (status) => ["Sent", "Expired", "Accepted"].includes(status),
}

const recordPage = (kind: Kind) => new RegExp(`^${KINDS[kind].path}/(?!new$)[^/]+$`)
const editorPage = (kind: Kind) => new RegExp(`^${KINDS[kind].path}/(new|[^/]+/edit)$`)

/** Waits for a button to be on the page, and presses it, or says why it can't be. */
function button(kind: Kind, action: string, label: string): PlanStep {
  return later(label, async (live) => {
    if (!(await live.wait(() => has(live, label), 2_000))) {
      const state = status()
      return {
        problem: `${heading() || "This"} can't be ${actionWords[action]}${state ? `: it's ${state.toLowerCase()}` : ""}.`,
      }
    }
    return [press(label), ...after(kind, action)]
  })
}

// A dialog's buttons are pressed through the dialog, which may go by one of their names.
const asking = (live: Live, button: string) =>
  live.entries().find((entry) => entry.buttons?.includes(button)) as { label: string } | undefined

/** Waits for the question and presses its button. Without one, says what stands in the way. */
function confirm(label: string, button: () => string | undefined): PlanStep {
  return later(label, async (live) => {
    const found = () => {
      const name = button()
      const question = name ? asking(live, name) : undefined
      return question && ([press(question.label, [name!])] as PlanStep[])
    }
    if (!(await live.wait(() => Boolean(found()) || Boolean(asking(live, "Close")))))
      return { problem: "I couldn't finish: the question didn't come up." }
    const steps = found()
    if (steps) return steps
    const why = dialog()?.querySelector("h2")?.textContent?.trim() ?? "It can't be done yet"
    const blocking = [...(dialog()?.querySelectorAll('li, [data-level="error"]') ?? [])].map((item) =>
      item.textContent?.replace(/^Fix: /, "").trim(),
    )
    await live.act([press(asking(live, "Close")!.label, ["Close"])])
    return { problem: `${why.replace(/[.?]$/, "")}.${blocking.length ? ` In the way: ${blocking.join("; ")}.` : ""}` }
  })
}

// What a button's dialog needs. Issuing has a different button for each kind and setting.
function after(kind: Kind, action: string): PlanStep[] {
  // What comes next is meant for the new draft, not the document it was made from.
  if (action === "copy" || action === "credit") return [toEditor]
  if (action === "void") return [confirm(VOID_BUTTON[kind], () => VOID_BUTTON[kind])]
  if (action === "decline") return [confirm("Decline quote", () => "Decline quote")]
  if (action === "invoice") return [confirm("Create invoice", () => "Create invoice"), toEditor]
  if (action !== "issue") return []
  const marked = () => document.querySelector('[role="alertdialog"] [data-agent-confirm]')?.textContent?.trim()
  return [confirm("Confirm", marked)]
}

/** Opens the document said, or takes the one that's open, and does one thing to it. */
function documentAction(kind: Kind, action: string, said: { number?: string; client?: string }): PlanStep[] {
  const { noun, module } = KINDS[kind]
  const label = BUTTONS[action][kind]!
  const number = said.number && saidNumber(said.number)
  const destroys = action === "void" || action === "delete"
  const act = later(
    `${label.replace("…", "")} ${number ?? said.client ?? `this ${noun}`}`,
    async (live): Promise<Resolved> => {
      const needed = action === "make_recurring" ? "recurring" : module
      const off = needed && (await moduleOff(live, needed))
      if (off) return off
      const onIt = () => recordPage(kind).test(live.path()) || editorPage(kind).test(live.path())
      if (number || said.client) {
        const open = openFromList(
          kind,
          { number, name: said.client },
          { only: number ? undefined : (row: Row) => forAction[action]?.(row.cells.Status ?? "") ?? true },
        )
        return [open, opened(kind, action, label)]
      }
      if (!onIt()) return { problem: `Say which ${noun}, or open it first.` }
      if (editorPage(kind).test(live.path())) {
        // The editor has its own button for issuing, and nothing for the rest.
        if (action === "issue") return [button(kind, action, label)]
        if (!has(live, "Done")) return { problem: `This ${noun} hasn't been saved yet.` }
        return [leaveEditor(press("Done")), opened(kind, action, label)]
      }
      return [button(kind, action, label)]
    },
    { destroys },
  )
  return [act]
}

// Once the document's page is there.
const opened = (kind: Kind, action: string, label: string) =>
  later(label.replace("…", ""), async (live) => {
    if (!(await live.wait(() => recordPage(kind).test(live.path()) && heading() !== "")))
      return { problem: `I couldn't open the ${KINDS[kind].noun}.` }
    return [button(kind, action, label)]
  })

// Where each action leaves the plan.
const EDITOR = "/invoices/:id/edit"
const VIEW = "/invoices/:id"

/** Gets the open draft into its editor, which the tools that change it need. */
const editor = (): PlanStep =>
  later("Draft", async (live) => {
    const form = () => /\/(new|[^/]+\/edit)$/.test(live.path()) && has(live, "Notes")
    const record = () => /^\/(invoices|quotes|credit-notes|sales-receipts|purchase-orders)\/[^/]+$/.test(live.path())
    // A press on the way here may still be moving.
    await live.wait(() => form() || (record() && heading() !== ""))
    if (form()) return []
    if (!record()) return { problem: "Open the draft first, then ask again." }
    if (!(await live.wait(() => has(live, "Edit"), 1_000))) return { problem: "Only drafts can be changed." }
    return [press("Edit"), later("Editor", async (live) =>
      (await live.wait(form)) ? [] : { problem: "I couldn't open the draft." })]
  })

/** The lines on the editor, shipping last, as the page names and numbers them. */
function lines() {
  return [...document.querySelectorAll("fieldset.nx-line")].map((line) => {
    const name = line.querySelector("legend")!.textContent!.trim()
    const field = [...line.querySelectorAll("label")].find((label) => label.textContent?.trim() === "Name")
    const input = field && document.getElementById(field.htmlFor)
    return { name, typed: (input as HTMLInputElement | null)?.value.trim() ?? "" }
  })
}

/** The line a call means: by number, by what it's named, or the only one. */
function lineMeant(line: number | undefined, item: string | undefined): { name: string } | { problem: string } {
  const all = lines()
  if (item !== undefined && /^shipping$/i.test(item)) {
    const shipping = all.find((found) => found.name === "Shipping")
    return shipping ?? { problem: "There's no shipping line." }
  }
  const goods = all.filter((found) => found.name !== "Shipping")
  if (item !== undefined) {
    const lower = item.toLowerCase()
    let found = all.filter((entry) => entry.typed.toLowerCase() === lower)
    if (!found.length) {
      const wanted = lower.split(/\s+/)
      found = all.filter((entry) => {
        const has = entry.typed.toLowerCase().split(/\s+/)
        return wanted.every((word) => has.includes(word))
      })
    }
    if (found.length === 1) return found[0]
    return {
      problem: found.length ? `More than one line is “${item}”. Say its number.` : `There's no line “${item}”.`,
    }
  }
  if (line !== undefined) return goods[line - 1] ?? { problem: `There's no line ${line}.` }
  if (goods.length === 1) return goods[0]
  return { problem: "Say which line." }
}

const lineSteps = (name: string, args: Record<string, unknown>, nameKey: string) =>
  (
    [
      ["Name", textArg(args, nameKey)],
      ["Description", nameKey === "new_name" ? textArg(args, "description") : undefined],
      ["Quantity", numberArg(args, "quantity")],
      [name === "Shipping" ? "Amount" : "Unit price", numberArg(args, "rate")],
    ] as const
  ).flatMap(([field, value]) => (value === undefined ? [] : [set(`${name} > ${field}`, value)]))

// The on-device model's invoice tools: the same steps, with the row found without guessing.
function onInvoiceRow(call: ToolCall, cursor: OnlineCursor): PlanStep[] {
  const raw = textArg(call.arguments, "number")
  const number = raw && saidNumber(raw)
  const steps = stepsFor(call, cursor)
  if (!number) return steps
  // The shared mapping writes every number as INV-0000; one with a prefix stays as it was said.
  const digits = number.match(/\d+/)?.[0]
  if (!digits) return steps
  const padded = `INV-${digits.padStart(4, "0")}`
  const said = /^\d+$/.test(number) ? padded : number.toUpperCase()
  const rename = (text: string) => text.split(padded).join(said)
  // The number the row turns out to have.
  let actual = said
  return steps.map((step) => {
    const renamed: PlanStep = {
      ...step,
      ref: rename(step.ref),
      ...(step.args ? { args: step.args.map((arg) => (typeof arg === "string" ? rename(arg) : arg)) } : {}),
    }
    if (renamed.ref === `Actions for ${said}`) {
      return {
        ...renamed,
        of: "record" as const,
        async resolve(live: Live) {
          const search = /^\d+$/.test(number) ? String(Number(number)) : number
          const found = await findRows(live, LISTS.invoice, search, (row) => isNumber(row.first, number))
          if (isProblem(found)) return found
          const row = theOne(found, "invoice", number, { bare: /^\d+$/.test(number) })
          if (isProblem(row)) return row
          actual = row.first
          const state = row.cells.Status
          if (call.name === "mark_paid" && !OWED.includes(state))
            return { problem: `${actual} has nothing owed on it: it's ${state.toLowerCase()}.` }
          if (call.name === "delete_invoice" && state === "Void") return { problem: `${actual} is already void.` }
          return [{ ...renamed, ref: `Actions for ${row.label}`, of: "record" as const, exact: true }]
        },
      }
    }
    if (renamed.ref === `Void ${said}?`) {
      return {
        ...renamed,
        destroys: true,
        resolve: async () => [{ ...renamed, ref: `Void ${actual}?` }],
      }
    }
    return renamed
  })
}

const sharedInvoiceTools: Handlers = Object.fromEntries(
  ["open_invoice", "find_invoice", "mark_paid", "delete_invoice"].map((name) => [
    name,
    (args, cursor) => onInvoiceRow({ name, arguments: args }, cursor),
  ]),
)

export const documentHandlers: Handlers = {
  ...sharedInvoiceTools,

  delete_draft(args, cursor) {
    const client = textArg(args, "client")
    const call = { name: "delete_draft", arguments: args }
    const steps = stepsFor(call, cursor)
    if (!client) return steps
    return steps.map((step) =>
      step.ref !== `Actions for draft for ${client}`
        ? step
        : {
            ...step,
            of: "record" as const,
            async resolve(live: Live) {
              const found = await findRows(live, LISTS.invoice, "draft", (row) => row.first === "Draft")
              if (isProblem(found)) return found
              const rows = byName(found.rows, client, (row) => row.cells.Client)
              const row = theOne({ rows, more: found.more }, "draft invoice", client)
              if (isProblem(row)) return row
              return [{ ...step, resolve: undefined, ref: `Actions for ${row.label}`, exact: true }]
            },
          },
    )
  },

  // Another invoice asked for in the same command is another invoice.
  create_invoice(args, cursor) {
    const steps: PlanStep[] = []
    if (cursor.askedInvoice) {
      steps.push(...finishCreate(cursor))
      cursor.madeInvoice = false
    }
    cursor.askedInvoice = true
    return [...steps, ...stepsFor({ name: "create_invoice", arguments: args }, cursor)]
  },

  // The client that's open isn't the one meant when this plan has just been on another.
  update_client(args, cursor) {
    if (cursor.changedClient && textArg(args, "client") && /^\/clients\/:id/.test(cursor.path)) {
      cursor.path = ""
      cursor.labels = []
    }
    cursor.changedClient = true
    return stepsFor({ name: "update_client", arguments: args }, cursor)
  },
  add_client(args, cursor) {
    cursor.changedClient = true
    return stepsFor({ name: "add_client", arguments: args }, cursor)
  },

  // A document opened or copied by this plan has lines nobody has counted.
  add_line_item(args, cursor) {
    if (!cursor.unknownLines) return stepsFor({ name: "add_line_item", arguments: args }, cursor)
    return [
      editor(),
      press("Add line"),
      later("New line", async () => {
        const goods = lines().filter((line) => line.name !== "Shipping")
        return lineSteps(goods.at(-1)!.name, args, "description")
      }),
    ]
  },

  create_document(args, cursor) {
    const kind = String(args.kind) as Exclude<Kind, "invoice">
    if (!Object.hasOwn(KINDS, kind)) return []
    const { noun, path, party, module } = KINDS[kind]
    const client = textArg(args, "client")
    const line = { description: textArg(args, "description"), quantity: numberArg(args, "quantity"), rate: numberArg(args, "rate") }
    const hasLine = Object.values(line).some((value) => value !== undefined)

    if (kind === "credit_note") {
      if (hasLine) {
        cursor.notes.push("create_document: a credit note starts with all of its invoice's lines. Ask for it without an amount, then change them.")
        return []
      }
      const number = textArg(args, "number")
      cursor.path = EDITOR
      cursor.unknownLines = true
      cursor.labels = []
      return documentAction("invoice", "credit", { number, client })
    }

    cursor.path = EDITOR
    cursor.labels = []
    cursor.items = 1
    cursor.unknownLines = false
    cursor.madeInvoice = false
    cursor.firstItemFree = !hasLine
    // With nothing to fill in, nothing is saved, and the editor is left open.
    cursor.creating = Boolean(client || hasLine)
    const start = later(`New ${noun}`, async (live) => {
      const off = module && (await moduleOff(live, module))
      if (off) return off
      return [
        ...command(`New ${noun}`),
        later(`New ${noun} form`, async (live) =>
          (await live.wait(() => live.path() === `${path}/new` && has(live, "Notes")))
            ? []
            : { problem: `I couldn't start a ${noun}.` }),
      ]
    })
    const chosen = client ? pick(party, client) : []
    return [start, ...chosen, ...lineSteps("Line 1", args, "description")]
  },

  document_action(args, cursor) {
    const kind = String(args.kind) as Kind
    const action = String(args.action)
    if (!Object.hasOwn(KINDS, kind) || !Object.hasOwn(BUTTONS, action)) return []
    if (!BUTTONS[action][kind]) {
      cursor.notes.push(`document_action: a ${KINDS[kind].noun} can't be ${actionWords[action]}.`)
      return []
    }
    const said = { number: textArg(args, "number"), client: textArg(args, "client") }
    const editing = action === "copy" || action === "credit" || action === "invoice"
    cursor.path = editing ? EDITOR : VIEW
    cursor.unknownLines = editing
    cursor.labels = []
    return documentAction(kind, action, said)
  },

  set_document_details(args, cursor) {
    const steps: PlanStep[] = []
    for (const key of ["issue_date", "due_date"]) {
      const value = textArg(args, key)
      if (value && !isDay(value)) {
        cursor.notes.push(`set_document_details: “${value}” isn't a date.`)
        return []
      }
    }
    const field = (labels: string[], value: string | number, what: string) =>
      later(labels[0], async (live) => {
        const label = labels.find((candidate) => has(live, candidate))
        return label ? [set(label, value)] : { problem: `This document has no ${what}.` }
      })
    const issued = textArg(args, "issue_date")
    const due = textArg(args, "due_date")
    const po = textArg(args, "po_number")
    const terms = textArg(args, "terms")
    const shipping = numberArg(args, "shipping")
    if (issued) steps.push(set("Issue date", issued))
    if (due) steps.push(field(["Due date", "Valid until", "Deliver by"], due, "due date"))
    if (po) steps.push(field(["PO number", "Reference"], po, "PO number"))
    if (terms) steps.push(set("Terms", terms))
    if (shipping !== undefined) {
      steps.push(
        later("Shipping", async (live) => [
          ...(has(live, "Add shipping") ? [press("Add shipping")] : []),
          set("Shipping > Amount", shipping),
        ]),
      )
    }
    if (!steps.length) {
      cursor.notes.push("set_document_details: say what to set.")
      return []
    }
    return [editor(), ...steps]
  },

  edit_line(args, cursor) {
    const line = numberArg(args, "line")
    const item = textArg(args, "item")
    if (!["new_name", "description", "quantity", "rate"].some((key) => textArg(args, key) !== undefined)) {
      cursor.notes.push("edit_line: say what to change on the line.")
      return []
    }
    return [
      editor(),
      later(`Line ${item ?? line ?? ""}`.trim(), async () => {
        const found = lineMeant(line, item)
        return isProblem(found) ? found : lineSteps(found.name, args, "new_name")
      }),
    ]
  },

  remove_line(args, cursor) {
    const line = numberArg(args, "line")
    const item = textArg(args, "item")
    // Numbers mean the lines as the person saw them, before this plan removed any.
    const now = line === undefined ? undefined : line - cursor.removed.filter((gone) => gone < line).length
    if (line !== undefined) cursor.removed.push(line)
    cursor.items = Math.max(0, cursor.items - 1)
    return [
      editor(),
      later(`Remove line ${item ?? line ?? ""}`.trim(), async () => {
        const found = lineMeant(now, item)
        return isProblem(found) ? found : [press(`Remove ${found.name.toLowerCase()}`)]
      }),
    ]
  },
}
