// Time and expenses: start_timer, stop_timer, add_time, add_project, add_expense and bill_work. See
// docs/phase-10.md. Nothing here discards a timer or deletes time or expenses.

import { isoDay, type PlanStep, type Resolved } from "../plan.ts"
import { byName } from "./find.ts"
import { formatMoney } from "@open-invoice/shared"
import { goToPage } from "./navigate.ts"
import { amount, check, choose, fill, noDialog, own, saved, tap } from "./pick.ts"
import { command, flag, isDay, later, moduleOff, press, textArg, type Handlers, type OnlineCursor } from "./shared.ts"
import type { ModuleId } from "../../db/repos/settings.ts"

const EDITOR = "/invoices/:id/edit"

const moduleStep = (...needed: ModuleId[]): PlanStep =>
  later("Module", async (live) => (await moduleOff(live, ...needed)) ?? [])

function badDate(tool: string, date: string | undefined, cursor: OnlineCursor) {
  if (date === undefined || isDay(date)) return false
  cursor.notes.push(`${tool}: “${date}” isn't a date.`)
  return true
}

/** "1:30", "1.5" hours, "90m" or "1h 30m", as the page reads it, from a minute to a day. */
function duration(value: string) {
  const typed = value.trim().toLowerCase().replace(/\s*(hours?|hrs?)\b/g, "h").replace(/\s*(minutes?|mins?)\b/g, "m")
  const clock = /^(\d+):([0-5]\d)$/.exec(typed)
  const decimal = /^(\d+(\.\d*)?|\.\d+)h?$/.exec(typed)
  const units = /^(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+)m)?$/.exec(typed)
  const minutes = clock
    ? Number(clock[1]) * 60 + Number(clock[2])
    : decimal
      ? Math.round(Number(decimal[1]) * 60)
      : units && (units[1] || units[2])
        ? Math.round(Number(units[1] ?? 0) * 60) + Number(units[2] ?? 0)
        : NaN
  return minutes >= 1 && minutes <= 24 * 60 ? typed : undefined
}

/** The form offers to remember a new rate, ticked. Nobody asked for that. */
const forgetRate = later("Keep this rate", async (live) => {
  const box = own(live, "Keep this rate for next time")
  return box ? [{ ref: box, action: "setChecked", args: [false] }] : []
})

const running = () => Boolean(document.querySelector(".nx-timer, .nx-topbar-timer"))

/** Which project is meant, on a form whose picker shows each one's client. */
const project = (args: Record<string, unknown>, cancel?: Parameters<typeof choose>[1]["cancel"]): PlanStep => {
  const said = textArg(args, "project")
  const client = textArg(args, "client")
  return choose("Project", { what: "project", said, detail: client, cancel, ask: "Say which project" })
}

/** A link in the list of clients with work to bill. */
function billClient(said: string | undefined): PlanStep {
  return later("Client", async (live): Promise<Resolved> => {
    const list = () => [...document.querySelectorAll<HTMLAnchorElement>(".nx-money-list a")]
    const loaded = () => live.path() === "/bill" && (list().length > 0 || Boolean(document.querySelector(".nx-bill h2")))
    await live.wait(loaded, 2_000)
    const links = list()
    const rows = links.map((link) => ({ label: link.textContent!.trim(), first: link.getAttribute("href")!, cells: {} }))
    const found = said ? byName(rows, said, (row) => row.label) : rows
    if (!found.length)
      return { problem: said ? `There's nothing to bill for “${said}”.` : "There's nothing to bill yet.", said: true }
    if (found.length > 1)
      return { problem: `Say which client: ${found.slice(0, 8).map((row) => row.label).join(", ")}.` }
    links.find((link) => link.getAttribute("href") === found[0].first)!.click()
    if (!(await live.wait(() => Boolean(own(live, "Create draft")), 3_000)))
      return { problem: `There's nothing to bill for ${found[0].label}.`, said: true }
    return []
  })
}

export const workHandlers: Handlers = {
  start_timer(args, cursor) {
    cursor.labels = []
    const note = textArg(args, "note")
    const cancel = async (live: Parameters<NonNullable<PlanStep["resolve"]>>[0]) => {
      const button = own(live, "Cancel")
      if (button) await live.act([{ ref: button, action: "press" }])
    }
    cursor.path = ""
    return [
      moduleStep("time"),
      // The pages with a project field of their own are left first.
      later("Timer", async (live) => [
        ...(/^\/(time|expenses)(\/|$)/.test(live.path()) ? command("Invoices") : []),
        ...command("Start timer"),
        later("Project", async (live) => {
          if (!(await live.wait(() => Boolean(document.querySelector(".nx-time-dialog")))))
            return { problem: "I couldn't start a timer." }
          if (!(await live.wait(() => Boolean(own(live, "Start")), 1_000))) {
            await cancel(live)
            return { problem: "There are no projects yet. Add one first." }
          }
          return [project(args, cancel)]
        }),
        ...fill("Note", note),
        tap("Start"),
        saved("Started", noDialog),
      ]),
    ]
  },

  stop_timer(_args, cursor) {
    cursor.path = "/time"
    cursor.labels = []
    return [
      later("Stop timer", async (live) => {
        const off = await moduleOff(live, "time")
        if (off) return off
        if (!running()) return { problem: "No timer is running.", said: true }
        return [
          ...command("Time"),
          later("Running timer", async (live) => {
            const row = () => live.entries().map((entry) => String(entry.label)).find((label) => label.startsWith("Actions for the running timer on "))
            if (!(await live.wait(() => Boolean(row())))) return { problem: "I couldn't find the running timer on the Time page." }
            return [press(row()!, ["Stop timer"]), saved("Stopped", () => !running())]
          }),
        ]
      }),
    ]
  },

  add_time(args, cursor) {
    const said = textArg(args, "duration")
    const length = said && duration(said)
    const date = textArg(args, "date")
    if (!length) {
      cursor.notes.push(
        said
          ? `add_time: “${said}” isn't a length of time from a minute to 24 hours, such as 1:30, 1.5 or 90m.`
          : "add_time: say how long it took.",
      )
      return []
    }
    if (badDate("add_time", date, cursor)) return []
    cursor.path = "/time"
    cursor.labels = []
    return [
      moduleStep("time"),
      ...command("Time"),
      project(args),
      // The form keeps what was last chosen, so what wasn't said goes back to today and billable.
      ...fill("Date", date ?? isoDay(cursor.today)),
      ...fill("Duration", length),
      ...fill("Note", textArg(args, "note")),
      ...check("Billable", flag(args.billable) ?? true),
      tap("Add time"),
      saved("Added time", () => !(document.getElementById("quick-minutes") as HTMLInputElement | null)?.value),
    ]
  },

  add_project(args, cursor) {
    const client = textArg(args, "client")
    const name = textArg(args, "name")
    const rate = amount(textArg(args, "hourly_rate"))
    const currency = textArg(args, "currency")?.toUpperCase()
    if (!client || !name) {
      cursor.notes.push("add_project: say the client and what the project is called.")
      return []
    }
    if (rate === null) {
      cursor.notes.push(`add_project: “${textArg(args, "hourly_rate")}” isn't a rate.`)
      return []
    }
    const steps = goToPage("projects", cursor)
    cursor.path = "/time/projects/:id"
    return [
      moduleStep("time"),
      ...steps,
      tap("New project"),
      choose("Client", { what: "client", said: client }),
      ...fill("Name", name),
      ...fill("Hourly rate", rate),
      ...(currency ? [choose("Currency", { what: "currency", said: currency, byValue: true })] : []),
      ...fill("Notes", textArg(args, "notes")),
      tap("Save"),
      saved("Saved project", (live) => /^\/time\/projects\/(?!new$)[^/]+$/.test(live.path())),
    ]
  },

  add_expense(args, cursor) {
    const total = amount(textArg(args, "amount"))
    const miles = amount(textArg(args, "miles"))
    const rate = amount(textArg(args, "rate_per_mile"))
    const date = textArg(args, "date")
    if (total === null || miles === null || rate === null) {
      cursor.notes.push("add_expense: the amount, miles and rate must be numbers, 0 or more.")
      return []
    }
    if (total === undefined && miles === undefined) {
      cursor.notes.push("add_expense: say how much it was, or how many miles.")
      return []
    }
    if (total !== undefined && miles !== undefined) {
      cursor.notes.push("add_expense: say an amount or miles, not both.")
      return []
    }
    if (badDate("add_expense", date, cursor)) return []
    const currency = textArg(args, "currency")?.toUpperCase()
    const category = textArg(args, "category")
    const supplier = textArg(args, "supplier")
    const method = textArg(args, "payment_method")
    const client = textArg(args, "client")
    const projectSaid = textArg(args, "project")
    const billable = flag(args.billable)
    cursor.path = "/expenses"
    cursor.labels = []
    return [
      moduleStep("expenses"),
      ...(projectSaid ? [moduleStep("time")] : []),
      ...command("New expense"),
      ...(miles !== undefined ? fill("Enter as", "mileage") : []),
      ...fill("Date", date),
      ...(currency ? [choose("Currency", { what: "currency", said: currency, byValue: true })] : []),
      ...(total !== undefined ? fill(/^Amount \(/, total) : []),
      ...fill("Miles", miles),
      ...fill(/^Rate per mile/, miles === undefined ? undefined : rate),
      ...(miles === undefined ? [] : [forgetRate]),
      // Mileage starts on the category for car costs; any other expense has to have one said.
      ...(category || miles === undefined
        ? [choose("Category", { what: "category", said: category, ask: "Say which category" })]
        : []),
      ...(supplier ? [choose("Supplier", { what: "supplier", said: supplier })] : []),
      ...fill("Description", textArg(args, "description")),
      ...(method ? [choose("Payment method", { what: "payment method", said: method })] : []),
      ...(client ? [choose("Client", { what: "client", said: client })] : []),
      ...(projectSaid ? [choose("Project", { what: "project", said: projectSaid, detail: client })] : []),
      ...check("Billable to the client", billable),
      tap("Save"),
      saved("Saved expense", (live) => live.path() !== "/expenses/new"),
    ]
  },

  bill_work(args, cursor) {
    const client = textArg(args, "client")
    const currency = textArg(args, "currency")?.toUpperCase()
    const lines = textArg(args, "time_lines")
    cursor.path = EDITOR
    cursor.labels = []
    cursor.unknownLines = true
    return [
      moduleStep("time", "expenses"),
      ...command("Bill work"),
      billClient(client),
      later("Currency", async (live) => {
        const choice = live.entries().find((entry) => entry.label === "Currency" && entry.component === "segmented-control")
        const codes = choice?.items?.map((item) => item.value) ?? []
        // With one currency there's no choice to read, so the amounts' own sign says which it is.
        const sign = (text: string) => text.replace(/[\d.,\s-]/g, "")
        const shown = sign(document.querySelector(".nx-bill .nx-money")?.textContent ?? "")
        if (currency && (codes.length ? !codes.includes(currency) : shown !== sign(formatMoney(0, currency))))
          return { problem: `There's no work to bill in ${currency}.` }
        if (!codes.length) return []
        if (!currency) return { problem: `There's work in ${codes.join(" and ")}. Say which currency.` }
        return [{ ref: String(choice!.ref), action: "setValue", args: [currency] }]
      }),
      ...(lines === "entry" || lines === "project" ? fill("Time lines", lines, "There's no time to bill.") : []),
      later("Create draft", async () => [press("Create draft")]),
      saved("Made the draft", (live) => /^\/invoices\/[^/]+\/edit$/.test(live.path())),
    ]
  },
}
