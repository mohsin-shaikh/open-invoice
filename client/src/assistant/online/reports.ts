// Reports, statements and exports: open_report, open_statement and export_csv. Nothing here writes
// to the books.

import type { ModuleId } from "../../db/repos/settings.ts"
import type { Live, PlanStep, Resolved } from "../plan.ts"
import { openFromList } from "./navigate.ts"
import { command, has, isDay, later, moduleOff, numberArg, press, set, textArg, type Handlers, type OnlineCursor } from "./shared.ts"

type Control = "period" | "basis" | "currency" | "year"

// As in core/reports/state.ts, under the names the model is given.
const REPORTS: Record<string, { title: string; path: string; controls: Control[]; module?: ModuleId }> = {
  profit: { title: "Profit and loss", path: "/reports/profit", controls: ["period", "basis", "currency"] },
  aging: { title: "Who owes what", path: "/reports/aging", controls: ["currency"] },
  sales_by_client: { title: "Sales by client", path: "/reports/clients", controls: ["period", "currency"] },
  sales_by_item: { title: "Sales by item", path: "/reports/items", controls: ["period", "currency"] },
  time: { title: "Time by project", path: "/reports/time", controls: ["period"], module: "time" },
  stock_value: { title: "Stock value", path: "/reports/stock", controls: [], module: "stock" },
  tax: { title: "Sales tax", path: "/reports/tax", controls: ["period", "basis", "currency"] },
  year_end: { title: "Year-end", path: "/reports/year-end", controls: ["year", "basis"] },
  accountant: { title: "Everything for an accountant", path: "/reports/export", controls: ["period", "basis"] },
}

const LISTS: Record<string, { path: string; command: string; module?: ModuleId }> = {
  invoices: { path: "/invoices", command: "Invoices" },
  expenses: { path: "/expenses", command: "Expenses", module: "expenses" },
  stock: { path: "/stock", command: "Stock", module: "stock" },
}

const PERIODS = [
  "this_month",
  "last_month",
  "this_quarter",
  "last_quarter",
  "this_year",
  "last_year",
  "last_12_months",
  "all_time",
]

const items = (live: Live, label: string) => live.entries().find((entry) => entry.label === label)?.items ?? []

/** Clicks a link in the page: the bridge offers nothing on these. */
function link(label: string, selector: string, there: (path: string) => boolean): PlanStep {
  return later(label, async (live) => {
    const found = () => document.querySelector<HTMLAnchorElement>(selector)
    if (!(await live.wait(() => Boolean(found())))) return { problem: `I couldn't find the way to ${label}.` }
    found()!.click()
    return (await live.wait(() => there(live.path()))) ? [] : { problem: `I couldn't open ${label}.` }
  })
}

/** Gets to a report, unless it's the one that's open. */
function toReport(id: string): PlanStep {
  const { title, path, module } = REPORTS[id]
  return later(title, async (live): Promise<Resolved> => {
    const off = module && (await moduleOff(live, module))
    if (off) return off
    if (live.path() === path) return []
    return [
      ...command("Reports"),
      link(title, `main a[href="${path}"], main a[href^="${path}?"]`, (now) => now === path),
    ]
  })
}

type Dates = { period?: string; from?: string; to?: string; currency?: string }

/** What was said about dates and currency, or why it can't be used. */
function saidDates(args: Record<string, unknown>, today: Date): Dates | { problem: string } {
  const period = textArg(args, "period")
  const from = textArg(args, "from")
  let to = textArg(args, "to")
  const bad = [from, to].find((value) => value && !isDay(value))
  if (bad) return { problem: `“${bad}” isn't a date.` }
  if (period && !PERIODS.includes(period)) return { problem: `I don't know the period “${period}”.` }
  // Custom dates otherwise end where the period on screen did.
  if (from && !to) {
    const pad = (value: number) => String(value).padStart(2, "0")
    to = `${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`
  }
  if (from && to && from > to) return { problem: "The start date is after the end date." }
  const currency = textArg(args, "currency")?.toUpperCase()
  return { period: from || to ? "custom" : period, from, to, currency }
}

/** Waits for a field, then sets it. */
const choose = (label: string, value: string): PlanStep =>
  later(label, async (live) =>
    (await live.wait(() => has(live, label), 2_000)) ? [set(label, value)] : { problem: `There's no ${label} here.` },
  )

const dateSteps = ({ period, from, to }: Dates): PlanStep[] => [
  ...(period ? [choose("Period", period)] : []),
  ...(from ? [choose("From", from)] : []),
  ...(to ? [choose("To", to)] : []),
]

/** The currency, which a report with only one doesn't offer. */
const currencyStep = (currency: string) =>
  later("Currency", async (live) => {
    const shown = () => document.querySelector(".nx-report-facts .nx-muted")?.textContent ?? ""
    await live.wait(() => has(live, "Currency") || shown().includes(currency), 1_000)
    if (items(live, "Currency").some((item) => item.value === currency)) return [set("Currency", currency)]
    if (!has(live, "Currency") && shown().includes(currency)) return []
    return { problem: `There's nothing in ${currency} here.`, said: true }
  })

const moved = (cursor: OnlineCursor) => {
  cursor.path = ""
  cursor.labels = []
}

const statementPath = /^\/clients\/[^/]+\/statement$/
const clientPath = /^\/clients\/(?!new$)[^/]+$/

const exportButton = () =>
  [...document.querySelectorAll<HTMLButtonElement>("main button")].find(
    (button) => button.textContent?.trim() === "Export CSV",
  )
const exportable = (path: string) =>
  Object.values(LISTS).some((list) => list.path === path) ||
  (/^\/reports\/[^/]+$/.test(path) && path !== "/reports/export") ||
  statementPath.test(path)

const download = () =>
  later("Export CSV", async (live) => {
    if (!exportable(live.path()))
      return { problem: "There's no CSV for this page. Say which list or report you want.", said: true }
    const ready = () => {
      const button = exportButton()
      return Boolean(button && !button.disabled && button.getAttribute("aria-disabled") !== "true")
    }
    return (await live.wait(ready, 2_000)) ? [press("Export CSV")] : { problem: "There's nothing to export here.", said: true }
  })

export const reportsHandlers: Handlers = {
  open_report(args, cursor) {
    const id = String(args.report)
    if (!Object.hasOwn(REPORTS, id)) {
      cursor.notes.push("open_report: there's no such report.")
      return []
    }
    const { title, controls } = REPORTS[id]
    const dates = saidDates(args, cursor.today)
    if ("problem" in dates) {
      cursor.notes.push(`open_report: ${dates.problem}`)
      return []
    }
    const basis = textArg(args, "basis")
    const year = numberArg(args, "year")
    const unwanted = [
      dates.period && !controls.includes("period") && "period",
      dates.currency && !controls.includes("currency") && "currency",
      basis && !controls.includes("basis") && "choice of when income counts",
      year !== undefined && !controls.includes("year") && "year",
    ].find(Boolean)
    if (unwanted) {
      cursor.notes.push(`open_report: ${title} has no ${unwanted}.`)
      return []
    }
    if (basis && basis !== "invoiced" && basis !== "cash") {
      cursor.notes.push("open_report: income counts when invoiced or when paid.")
      return []
    }
    moved(cursor)
    return [
      toReport(id),
      ...dateSteps(dates),
      ...(basis ? [choose("When income counts", basis)] : []),
      ...(year === undefined
        ? []
        : [
            later("Year", async (live) => {
              await live.wait(() => has(live, "Year"), 2_000)
              return items(live, "Year").some((item) => item.value === String(year))
                ? [set("Year", String(year))]
                : { problem: `There's no report for ${year}.`, said: true }
            }),
          ]),
      ...(dates.currency ? [currencyStep(dates.currency)] : []),
    ]
  },

  open_statement(args, cursor) {
    const dates = saidDates(args, cursor.today)
    if ("problem" in dates) {
      cursor.notes.push(`open_statement: ${dates.problem}`)
      return []
    }
    const client = textArg(args, "client")
    moved(cursor)
    const toStatement = later("Statement", async (live) => {
      if (statementPath.test(live.path())) return []
      if (!(await live.wait(() => clientPath.test(live.path()))))
        return { problem: "Say which client, or open them first." }
      return [link("Statement", 'main a[href$="/statement"]', (path) => statementPath.test(path))]
    })
    const changes: PlanStep[] = [
      ...dateSteps(dates),
      ...(dates.currency ? [currencyStep(dates.currency)] : []),
    ]
    return [
      ...(client ? [openFromList("client", { name: client })] : []),
      toStatement,
      ...(changes.length
        ? [
            later("Statement choices", async (live) =>
              (await live.wait(() => has(live, "Period"), 2_000))
                ? changes
                : { problem: "There's nothing to put on this client's statement yet.", said: true },
            ),
          ]
        : []),
    ]
  },

  export_csv(args, cursor) {
    const what = textArg(args, "what")
    if (what !== undefined && !Object.hasOwn(LISTS, what) && (!Object.hasOwn(REPORTS, what) || what === "accountant")) {
      cursor.notes.push("export_csv: there's no CSV of that.")
      return []
    }
    if (what === undefined) return [download()]
    moved(cursor)
    if (Object.hasOwn(REPORTS, what)) return [toReport(what), download()]
    const list = LISTS[what]
    return [
      later(list.command, async (live): Promise<Resolved> => {
        const off = list.module && (await moduleOff(live, list.module))
        if (off) return off
        if (live.path() === list.path) return []
        return [
          ...command(list.command),
          later(`${list.command} page`, async (live) =>
            (await live.wait(() => live.path() === list.path)) ? [] : { problem: `I couldn't open ${list.command}.` },
          ),
        ]
      }),
      download(),
    ]
  },
}
