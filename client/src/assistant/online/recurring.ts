// Recurring invoices: create_recurring and recurring_action. A schedule only ever makes drafts
// (createDueDrafts saves them, and never issues), so neither asks the person first.

import type { LiveEntry, PlanStep, Resolved } from "../plan.ts"
import { byName, findRows, isProblem, LISTS, theOne, type Row } from "./find.ts"
import {
  command,
  has,
  isDay,
  later,
  moduleOff,
  numberArg,
  pick,
  press,
  set,
  textArg,
  type Handlers,
} from "./shared.ts"

type Field = LiveEntry & { section?: unknown }

/** The schedule's name, which shares its label with the lines' names. */
const scheduleName = (name: string) =>
  later("Name", async (live) => {
    const field = (live.entries() as Field[]).find(
      (entry) => entry.label === "Name" && !/^Line \d+$/.test(String(entry.section ?? "")),
    )
    return typeof field?.ref === "string" ? [set(field.ref, name)] : { problem: "I couldn't name it." }
  })

const saved = () =>
  later("Saved", async (live) => {
    if (await live.wait(() => /^\/recurring\/(?!new$)[^/]+$/.test(live.path()))) return []
    const why = [...document.querySelectorAll('main [role="alert"], main .nx-field-problem')]
      .map((found) => found.textContent?.trim())
      .filter(Boolean)
    return { problem: `It couldn't be saved. ${[...new Set(why)].join(" ")}`.trim() }
  }, { checks: true })

type Action = "pause" | "resume" | "archive" | "restore"

// Which list filters to look through, what the row has to say, and what to press.
const ACTIONS: Record<Action, { button: string; filters: string[]; can: (state: string) => boolean }> = {
  pause: { button: "Pause", filters: ["active", "all", "archived"], can: (s) => s === "Active" },
  resume: { button: "Resume", filters: ["paused", "all", "archived"], can: (s) => s === "Paused" },
  archive: { button: "Archive", filters: ["all", "archived"], can: (s) => s !== "Archived" },
  restore: { button: "Restore", filters: ["archived", "all"], can: (s) => s === "Archived" },
}

const done: Record<Action, string> = { pause: "paused", resume: "resumed", archive: "archived", restore: "restored" }

// A row whose draft failed says so instead of "Active".
const stateOf = (row: Row) => {
  const state = row.cells.State ?? ""
  return state.startsWith("Draft not created") ? "Active" : state
}

const cant = (name: string, action: Action, state: string) => ({
  problem: `${name} can't be ${done[action]}: it's ${state.toLowerCase()}.`,
})

/** Finds the schedule said, by its name or else its client, and presses its row's action. */
function onRow(action: Action, said: string): PlanStep {
  const { button, filters, can } = ACTIONS[action]
  return later(`${button} ${said}`, async (live): Promise<Resolved> => {
    const meant = (row: Row) =>
      byName([row], said, (r) => r.first).length > 0 || byName([row], said, (r) => r.cells.Client).length > 0
    const found = await findRows(live, { ...LISTS.recurring, filters }, said, meant)
    if (isProblem(found)) return found
    const named = byName(found.rows, said, (row) => row.first)
    const rows = named.length ? named : byName(found.rows, said, (row) => row.cells.Client)
    const row = theOne({ rows, more: found.more }, "recurring invoice", said)
    if (isProblem(row)) return row
    if (!can(stateOf(row))) return cant(row.first, action, stateOf(row))
    return [{ ...press(`Actions for ${row.label}`, [button]), of: "record" }]
  })
}

function onOpenPage(action: Action): PlanStep {
  const { button } = ACTIONS[action]
  return later(button, async (live) => {
    if (!/^\/recurring\/(?!new$)[^/]+$/.test(live.path()))
      return { problem: "Say which recurring invoice, or open it first." }
    if (!(await live.wait(() => has(live, button), 1_000))) {
      const name = document.querySelector("main h1")?.textContent?.trim() ?? "It"
      const state = document.querySelector("main .nx-title > :not(h1)")?.textContent?.trim() ?? "like that"
      return cant(name, action, state)
    }
    return [press(button)]
  })
}

export const recurringHandlers: Handlers = {
  create_recurring(args, cursor) {
    const client = textArg(args, "client")
    const description = textArg(args, "description")
    const rate = numberArg(args, "rate")
    if (!client || !description || rate === undefined) {
      cursor.notes.push("create_recurring: say the client, what it's for and the price.")
      return []
    }
    const dates = [textArg(args, "start_date"), textArg(args, "end_date")]
    const bad = dates.find((value) => value && !isDay(value))
    if (bad) {
      cursor.notes.push(`create_recurring: “${bad}” isn't a date.`)
      return []
    }
    const [start, end] = dates
    const name = textArg(args, "name")
    const frequency = textArg(args, "frequency")
    const every = numberArg(args, "every")
    const terms = numberArg(args, "terms_days")
    const po = textArg(args, "po_number")
    cursor.path = ""
    cursor.labels = []
    const fill: PlanStep[] = [
      ...(every === undefined ? [] : [set("Repeat every", String(every))]),
      ...(frequency ? [set("Period", frequency)] : []),
      ...(start ? [set("Start date", start)] : []),
      ...(end ? [set("End date", end)] : []),
      ...(terms === undefined ? [] : [set("Payment terms (days)", String(terms))]),
      ...(po ? [set("PO number", po)] : []),
      set("Line 1 > Name", description),
      set("Line 1 > Quantity", numberArg(args, "quantity") ?? 1),
      set("Line 1 > Unit price", rate),
      ...(name ? [scheduleName(name)] : []),
    ]
    return [
      // Found on the clients' list first: the form's picker would add a new client for a name
      // it doesn't have.
      later("New recurring invoice", async (live) => {
        const off = await moduleOff(live, "recurring")
        if (off) return off
        const found = await findRows(live, { ...LISTS.client, filters: ["active"] }, client, () => true)
        if (isProblem(found)) return found
        const row = theOne(
          { rows: byName(found.rows, client, (r) => r.label), more: found.more },
          "client",
          client,
        )
        if (isProblem(row)) return row
        return [
          ...command("New recurring invoice"),
          later("New recurring invoice form", async (live) =>
            (await live.wait(() => live.path() === "/recurring/new" && has(live, "Start date")))
              ? [...pick("Client", row.label), ...fill]
              : { problem: "I couldn't start a recurring invoice." },
          ),
        ]
      }),
      press("Save"),
      saved(),
    ]
  },

  recurring_action(args, cursor) {
    const action = String(args.action) as Action
    if (!Object.hasOwn(ACTIONS, action)) return []
    const name = textArg(args, "name")
    cursor.path = ""
    cursor.labels = []
    return [
      later(ACTIONS[action].button, async (live) => {
        const off = await moduleOff(live, "recurring")
        return off ?? [name ? onRow(action, name) : onOpenPage(action)]
      }),
    ]
  },
}
