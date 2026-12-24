// Items and stock: add_item, update_item, archive_item, adjust_stock and receive_order. See
// docs/phase-10.md.

import type { Live, PlanStep, Resolved } from "../plan.ts"
import { byName, findRows, isProblem, LISTS, showList, theOne, type Row } from "./find.ts"
import { goToPage, openFromList } from "./navigate.ts"
import { amount, check, fill, noDialog, on, own, saved, tap } from "./pick.ts"
import { command, flag, later, moduleOff, press, textArg, type Handlers, type OnlineCursor } from "./shared.ts"

const PRICE = /^Price \([A-Z]{3}\)$/

/** The numbers said, cleaned, or nothing when one of them isn't a number. */
function numbers(tool: string, args: Record<string, unknown>, keys: string[], cursor: OnlineCursor) {
  const found: Record<string, string | undefined> = {}
  for (const key of keys) {
    const value = amount(textArg(args, key))
    if (value === null) {
      cursor.notes.push(`${tool}: “${textArg(args, key)}” isn't a number, 0 or more.`)
      return undefined
    }
    found[key] = value
  }
  return found
}

/** Fills the item form, which is open, and saves it. `stock` is whether tracking was asked about. */
function itemForm(args: Record<string, unknown>, values: Record<string, string | undefined>, name: string): PlanStep[] {
  const kind = textArg(args, "kind")
  const tracks = flag(args.track_stock) ?? (values.on_hand !== undefined || values.reorder_level !== undefined ? true : undefined)
  const product = "only products have that. Say it's a product."
  return [
    ...(kind === "product" || kind === "service" ? fill("Kind of item", kind) : []),
    ...fill("Item name", name || undefined),
    ...fill("Description", textArg(args, "description")),
    ...fill("Unit", textArg(args, "unit")),
    ...check("Taxable", flag(args.taxable)),
    ...fill(PRICE, values.price),
    ...fill("SKU", textArg(args, "sku"), `There's no SKU here: ${product}`),
    ...fill("Barcode", textArg(args, "barcode"), `There's no barcode here: ${product}`),
    ...fill("Cost", values.cost, `There's no cost here: ${product}`),
    ...check("Keep track of stock", tracks, `There's no stock to track: ${product}`),
    ...fill("Reorder level", values.reorder_level, "There's no reorder level: the item's stock isn't tracked."),
    ...fill("On hand now", values.on_hand, "Its stock is already tracked, so ask to count or adjust it instead."),
    // With a starting count, the app asks the person before this is pressed.
    tap("Save"),
    saved("Saved item", (live) => live.path() === "/items"),
  ]
}

const ITEM_NUMBERS = ["price", "cost", "reorder_level", "on_hand"]

const needsStock = (args: Record<string, unknown>) =>
  flag(args.track_stock) !== undefined || textArg(args, "on_hand") !== undefined || textArg(args, "reorder_level") !== undefined

const stockCheck = (args: Record<string, unknown>): PlanStep[] =>
  needsStock(args)
    ? [later("Stock", async (live) => (await moduleOff(live, "stock")) ?? [])]
    : []

/** The row of the Stock list for the item said, whose name is opened to its page. */
function openStock(item: string): PlanStep {
  return later(`Find ${item}`, async (live): Promise<Resolved> => {
    const off = await moduleOff(live, "stock")
    if (off) return off
    if (live.path() !== "/stock" && !(await live.act(command("Stock")))) return { problem: "I couldn't open Stock." }
    const none = `I couldn't find a tracked item called “${item}”.`
    const list = { title: "Stock", path: "/stock", filters: ["all"] }
    if (!(await showList(live, list, "all", item))) return { problem: "I couldn't load Stock. Ask again." }
    const links = [...document.querySelectorAll<HTMLAnchorElement>('table[aria-label="Stock"] tbody td:first-child a')]
    const rows: Row[] = links.map((link) => ({ label: link.textContent!.trim(), first: link.getAttribute("href")!, cells: {} }))
    const more = Boolean(document.querySelector('[aria-label="Stock pages"]'))
    const row = theOne({ rows: byName(rows, item, (found) => found.label), more }, "tracked item", item)
    if (isProblem(row)) return row.problem.startsWith("I couldn't") ? { problem: none } : row
    links.find((link) => link.getAttribute("href") === row.first)!.click()
    if (!(await live.wait(() => live.path() === row.first && Boolean(own(live, "Count"))))) return { problem: "I couldn't open the item." }
    return []
  })
}

/** Opens the Count or Adjust dialog of the item's page. */
const openDialog = (label: string) => on(label, "setOpen", [true])

const orderPage = /^\/purchase-orders\/(?!new$)[^/]+$/
const receivable = (row: Row) => /^(Ordered|Partly received)/.test(row.cells.Status ?? "")
const status = () => document.querySelector("main .nx-title > :not(h1)")?.textContent?.trim().toLowerCase()

type Line = { name: string; input?: HTMLInputElement }

function receiveLines(): Line[] {
  return [...document.querySelectorAll<HTMLElement>("fieldset.nx-receive-line")].map((set) => ({
    name: set.querySelector("legend")!.textContent!.trim(),
    input: set.querySelector("input") ?? undefined,
  }))
}

/** What goes in the dialog for the lines said, cleared for the rest. */
function arrived(item: string | undefined, quantity: string | undefined, cost: string | undefined, note: string | undefined) {
  return later("Delivery", async (live): Promise<Resolved> => {
    const close = async (problem: string) => {
      const cancel = own(live, "Cancel") ?? own(live, "Close")
      if (cancel) await live.act([{ ref: cancel, action: "press" }])
      return { problem }
    }
    if (!(await live.wait(() => Boolean(document.querySelector(".nx-receive-dialog")))))
      return { problem: "I couldn't open the delivery." }
    const lines = receiveLines()
    if (!lines.length) return close("Nothing on this order is tracked in stock, so there's nothing to receive.")
    let meant: Line[] = lines
    if (item !== undefined) {
      const rows = byName(lines.map((line) => ({ label: line.name, first: "", cells: {} })), item, (row) => row.label)
      meant = lines.filter((line) => rows.some((row) => row.label === line.name))
      if (!meant.length) return close(`There's no “${item}” on this order.`)
      if (meant.length > 1) return close(`More than one line matches “${item}”. Receive it by hand.`)
    } else if ((quantity !== undefined || cost !== undefined) && lines.length > 1) {
      return close(`Say which item arrived: ${lines.map((line) => line.name).join(", ")}.`)
    }
    if (quantity === undefined && !meant.some((line) => line.input?.value)) return close("It has nothing left to come.")
    // A line's fields go by its name when there's more than one line.
    const field = (line: Line, label: string) => (lines.length > 1 ? `${line.name} > ${label}` : label)
    const set = (ref: string, value: string): PlanStep => ({ ref, action: "setValue", args: [value] })
    return [
      ...lines.filter((line) => !meant.includes(line)).map((line) => set(field(line, "Quantity"), "")),
      ...(quantity === undefined ? [] : [set(field(meant[0], "Quantity"), quantity)]),
      ...(cost === undefined ? [] : [set(field(meant[0], "Cost of one"), cost)]),
      ...(note === undefined ? [] : [set("Note", note)]),
      press("Receive"),
      saved("Received", noDialog),
    ]
  })
}

export const stockHandlers: Handlers = {
  add_item(args, cursor) {
    const name = textArg(args, "name")
    const values = numbers("add_item", args, ITEM_NUMBERS, cursor)
    if (!values) return []
    if (!name) {
      cursor.notes.push("add_item: say what the item is called.")
      return []
    }
    const productOnly = ["sku", "barcode"].some((key) => textArg(args, key) !== undefined) || values.cost !== undefined
    const kind = textArg(args, "kind") ?? (productOnly || needsStock(args) ? "product" : undefined)
    const steps = goToPage("items", cursor)
    cursor.path = "/items"
    return [
      ...stockCheck(args),
      ...steps,
      // An empty list has this button twice; either will do.
      tap("New item"),
      ...itemForm({ ...args, kind }, values, name),
    ]
  },

  update_item(args, cursor) {
    const item = textArg(args, "item")
    const values = numbers("update_item", args, ITEM_NUMBERS, cursor)
    if (!values) return []
    const changes = ["new_name", "kind", "description", "unit", "sku", "barcode", ...ITEM_NUMBERS]
    const changed =
      changes.some((key) => textArg(args, key) !== undefined) ||
      flag(args.taxable) !== undefined ||
      flag(args.track_stock) !== undefined
    if (!item || !changed) {
      cursor.notes.push("update_item: say which item, and what to change.")
      return []
    }
    cursor.path = "/items"
    cursor.labels = []
    return [
      ...stockCheck(args),
      openFromList("item", { name: item }, { action: "Edit" }),
      later("Item form", async (live) =>
        (await live.wait(() => /^\/items\/[^/]+\/edit$/.test(live.path()) && Boolean(own(live, "Item name"))))
          ? []
          : { problem: "I couldn't open the item." }),
      ...itemForm(args, values, textArg(args, "new_name") ?? ""),
    ]
  },

  archive_item(args, cursor) {
    const item = textArg(args, "item")
    if (!item) {
      cursor.notes.push("archive_item: say which item.")
      return []
    }
    const restore = flag(args.restore) === true
    const action = restore ? "Restore" : "Archive"
    const steps = goToPage("items", cursor)
    return [
      ...steps,
      later(`${action} ${item}`, async (live: Live) => {
        const find = async (filter: string) => {
          const list = { ...LISTS.item, filters: [filter] }
          const found = await findRows(live, list, item, () => true)
          if (isProblem(found)) return found
          return { ...found, rows: byName(found.rows, item, (row) => row.first.replace(/(?:Below zero|To reorder)$/, "")) }
        }
        const found = await find(restore ? "archived" : "active")
        if (isProblem(found)) return found
        if (!found.rows.length) {
          const other = await find(restore ? "active" : "archived")
          if (!isProblem(other) && other.rows.length)
            return { problem: `${other.rows[0].label} ${restore ? "isn't archived" : "is already archived"}.`, said: true }
        }
        const row = theOne(found, "item", item)
        if (isProblem(row)) return row
        // Finding it in the other filter above may have left that one showing.
        await find(restore ? "archived" : "active")
        return [press(`Actions for ${row.label}`, [action])]
      }),
    ]
  },

  adjust_stock(args, cursor) {
    const item = textArg(args, "item")
    const action = textArg(args, "action")
    const values = numbers("adjust_stock", args, ["quantity", "unit_cost"], cursor)
    if (!values) return []
    const { quantity, unit_cost } = values
    const note = textArg(args, "note")
    if (!item || quantity === undefined || (action !== "add" && action !== "remove" && action !== "count")) {
      cursor.notes.push("adjust_stock: say which item, how many, and whether to add, remove or count.")
      return []
    }
    if (action !== "count" && !Number(quantity)) {
      cursor.notes.push("adjust_stock: how many must be above 0.")
      return []
    }
    if (action !== "count" && !note) {
      cursor.notes.push("adjust_stock: say why the stock changes, such as damaged or found. The app keeps the reason.")
      return []
    }
    cursor.path = "/stock/:id"
    cursor.labels = []
    // Both dialogs' Save asks the person first.
    const steps =
      action === "count"
        ? [openDialog("Count"), ...fill("What's there", quantity), ...fill("Note", note)]
        : [
            openDialog("Adjust"),
            ...fill("Change", action === "add" ? "add" : "take"),
            ...fill("How many", quantity),
            ...fill("Why", note),
            ...(action === "add" ? fill("Cost of one", unit_cost) : []),
          ]
    return [openStock(item), ...steps, tap("Save"), saved("Saved the stock", noDialog)]
  },

  receive_order(args, cursor) {
    const number = textArg(args, "number")
    const supplier = textArg(args, "supplier")
    const values = numbers("receive_order", args, ["quantity", "unit_cost"], cursor)
    if (!values) return []
    if (values.quantity !== undefined && !Number(values.quantity)) {
      cursor.notes.push("receive_order: how many must be above 0.")
      return []
    }
    cursor.path = "/purchase-orders/:id"
    cursor.labels = []
    return [
      later(`Receive ${number ?? supplier ?? "this order"}`, async (live) => {
        const off = await moduleOff(live, "stock")
        if (off) return off
        const open = () =>
          later("Order", async (live) => {
            if (!(await live.wait(() => orderPage.test(live.path()) && status() !== undefined)))
              return { problem: "I couldn't open the purchase order." }
            if (!(await live.wait(() => Boolean(own(live, "Receive…")), 1_000))) {
              const heading = document.querySelector("main h1")?.textContent?.trim()
              return { problem: `${heading} can't be received: it's ${status()}.` }
            }
            return [press("Receive…"), arrived(textArg(args, "item"), values.quantity, values.unit_cost, textArg(args, "note"))]
          })
        if (number || supplier)
          return [
            openFromList("purchase_order", { number, name: supplier }, { only: number ? undefined : receivable }),
            open(),
          ]
        if (!orderPage.test(live.path())) return { problem: "Say which purchase order, or open it first." }
        return [open()]
      }),
    ]
  },
}
