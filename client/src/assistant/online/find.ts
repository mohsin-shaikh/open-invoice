// Finds what the person said among a list's rows, without guessing: no row or more than one stops
// the plan with a plain message. Reads the page, so call these from a step's `resolve`.

import type { Live, PlanStep } from "../plan.ts"
import { command } from "./shared.ts"

export type List = {
  /** The page's heading, which its filter and search are named after, like "Invoices". */
  title: string
  path: string
  /** Filters to look through in turn; the first with a match wins. */
  filters: string[]
}

export const LISTS = {
  invoice: { title: "Invoices", path: "/invoices", filters: ["all"] },
  quote: { title: "Quotes", path: "/quotes", filters: ["all"] },
  credit_note: { title: "Credit notes", path: "/credit-notes", filters: ["all"] },
  sales_receipt: { title: "Sales receipts", path: "/sales-receipts", filters: ["all"] },
  purchase_order: { title: "Purchase orders", path: "/purchase-orders", filters: ["all"] },
  client: { title: "Clients", path: "/clients", filters: ["active", "archived"] },
  supplier: { title: "Suppliers", path: "/suppliers", filters: ["active", "archived"] },
  item: { title: "Items", path: "/items", filters: ["active", "archived"] },
  project: { title: "Projects", path: "/time/projects", filters: ["active", "archived"] },
  recurring: { title: "Recurring", path: "/recurring", filters: ["all", "archived"] },
  expense: { title: "Expenses", path: "/expenses", filters: ["all"] },
} satisfies Record<string, List>

export type Row = {
  /** What its menu is for: "Actions for <label>". */
  label: string
  /** The first column, such as a document's number or "Draft". */
  first: string
  /** The other columns by heading, such as `Client` and `Status`. */
  cells: Record<string, string>
}

function rowsOnPage(): Row[] {
  return [...document.querySelectorAll("table.nx-table tbody tr")].flatMap((row) => {
    const label = row.querySelector('button[aria-label^="Actions for "]')?.getAttribute("aria-label")?.slice(12)
    if (label === undefined) return []
    const cells = [...row.querySelectorAll("td")]
    return [
      {
        label,
        first: cells[0]?.textContent?.trim() ?? "",
        cells: Object.fromEntries(
          cells.flatMap((cell) => {
            const heading = cell.getAttribute("data-label")
            return heading && !cell.hasAttribute("data-empty") ? [[heading, cell.textContent?.trim() ?? ""]] : []
          }),
        ),
      },
    ]
  })
}

const heading = () => document.querySelector("main h1")?.textContent?.trim()

// How long a slow computer gets to read a list, or to draw what was searched for.
const LOADING = 15_000

/**
 * Waits until the list shows the result of this filter and search. A list draws nothing until it
 * has been read, and an empty one has neither: then there's nothing to wait for. False when the
 * list never got there, which says nothing about what's in it.
 */
export async function showList(live: Live, list: List, filter: string, search: string): Promise<boolean> {
  const there = () => live.path() === list.path && heading() === list.title
  if (!(await live.wait(there, LOADING))) return false
  if (!document.querySelector("main .nx-tools")) return true
  const lower = list.title.toLowerCase()
  const entry = (label: string) => live.entries().find((found) => found.label === label)
  const box = () => document.querySelector<HTMLInputElement>("main .nx-search input")
  if (!(await live.wait(() => Boolean(entry(`Search ${lower}`)), LOADING))) return false
  const steps: PlanStep[] = []
  if (entry(`Filter ${lower}`)) steps.push({ ref: `Filter ${lower}`, action: "setValue", args: [filter] })
  steps.push({ ref: `Search ${lower}`, action: "setValue", args: [search] })
  for (const step of steps) if (!(await live.act([step]))) return false
  const shown = () =>
    box()?.value === search &&
    entry(`Search ${lower}`)?.value === search &&
    (!entry(`Filter ${lower}`) || entry(`Filter ${lower}`)!.value === filter)
  if (!(await live.wait(shown, LOADING))) return false
  // What's drawn with them.
  await new Promise((resolve) => setTimeout(resolve, 30))
  return true
}

/** Gets to a list's page, searching it for `search`, and returns the rows that match. */
export async function findRows(
  live: Live,
  list: List,
  search: string,
  matches: (row: Row) => boolean,
): Promise<{ rows: Row[]; more: boolean } | { problem: string }> {
  // A list behind a tab is opened by the caller.
  if (live.path() !== list.path && !(await live.act(command(list.title))))
    return { problem: `I couldn't open ${list.title}.` }
  let found: Row[] = []
  let more = false
  for (const filter of list.filters) {
    if (!(await showList(live, list, filter, search))) return { problem: `I couldn't load ${list.title}. Ask again.` }
    found = rowsOnPage().filter(matches)
    more = Boolean(document.querySelector(`[aria-label="${list.title} pages"]`))
    if (found.length) break
  }
  return { rows: found, more }
}

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim()
const words = (text: string) => fold(text).split(/[^\p{L}\p{N}&]+/u).filter(Boolean)

/** The rows whose name is what was said, or else the ones with all of its words. */
export function byName(rows: Row[], said: string, nameOf: (row: Row) => string | undefined): Row[] {
  const exact = rows.filter((row) => fold(nameOf(row) ?? "") === fold(said))
  if (exact.length) return exact
  const wanted = words(said)
  return rows.filter((row) => {
    const has = words(nameOf(row) ?? "")
    return wanted.length > 0 && wanted.every((word) => has.includes(word))
  })
}

/** A document number as said, without the words around it. */
export const saidNumber = (raw: string) => raw.trim().replace(/^(?:#|no\.\s*|number\s+)/i, "").trim()

/** A number with a prefix has to be the whole of it; bare digits are the digits at its end. */
export function isNumber(number: string, said: string) {
  const wanted = saidNumber(said)
  if (!/^\d+$/.test(wanted)) return number.toLowerCase() === wanted.toLowerCase()
  const digits = /\d+$/.exec(number)?.[0]
  return digits !== undefined && Number(digits) === Number(wanted)
}

/** The one row, or a plain message saying there's none or which ones there are. */
export function theOne(
  found: { rows: Row[]; more: boolean },
  what: string,
  said: string,
  { bare = false }: { bare?: boolean } = {},
): Row | { problem: string } {
  const { rows, more } = found
  // Another could be on a page that isn't shown.
  if (more && (bare || rows.length !== 1))
    return { problem: `There are too many to be sure which ${what} you mean. Say its whole number or name.` }
  if (!rows.length) return { problem: `I couldn't find ${article(what)} ${what} for “${said}”.` }
  if (rows.length === 1) return rows[0]
  const names = rows.map((row) => (row.first === "Draft" ? `a draft for ${row.label.replace(/^draft for /, "")}` : row.first))
  const list = [...names.slice(0, 5), ...(names.length > 5 ? ["…"] : [])].join(", ")
  return { problem: `More than one ${what} matches “${said}”: ${list}. Say which one.` }
}

const article = (word: string) => (/^[aeiou]/.test(word) ? "an" : "a")

export const isProblem = <T extends object>(value: T): value is Extract<T, { problem: string }> =>
  "problem" in value
