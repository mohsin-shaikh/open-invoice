// What every report keeps in the address, and what it says about itself.
import { useSearchParams } from "react-router"
import { isDate } from "../../db/repos/common"
import { reportCurrenciesQuery, type Basis, type ReportSpec } from "../../db/repos/reports"
import { settingQuery } from "../../db/repos/settings"
import { formatDate, today, useRead } from "../read"
import { PERIODS, periodId, periodRange, type PeriodId } from "../statements/period"

export type ReportId = ReportSpec["report"] | "export"

export type Control = "period" | "basis" | "currency" | "year"

type ReportInfo = { title: string; path: string; controls: readonly Control[] }

export const REPORTS: Record<ReportId, ReportInfo> = {
  profit: { title: "Profit and loss", path: "reports/profit", controls: ["period", "basis", "currency"] },
  aging: { title: "Who owes what", path: "reports/aging", controls: ["currency"] },
  clients: { title: "Sales by client", path: "reports/clients", controls: ["period", "currency"] },
  items: { title: "Sales by item", path: "reports/items", controls: ["period", "currency"] },
  time: { title: "Time by project", path: "reports/time", controls: ["period"] },
  stock: { title: "Stock value", path: "reports/stock", controls: [] },
  tax: { title: "Sales tax", path: "reports/tax", controls: ["period", "basis", "currency"] },
  year: { title: "Year-end", path: "reports/year-end", controls: ["year", "basis"] },
  export: { title: "Everything for an accountant", path: "reports/export", controls: ["period", "basis"] },
}

export const BASES: readonly { value: Basis; label: string }[] = [
  { value: "invoiced", label: "When invoiced" },
  { value: "cash", label: "When paid" },
]

const CARRIED = ["period", "from", "to", "basis", "currency", "year", "on"] as const

export type Changes = Partial<Record<(typeof CARRIED)[number], string | null>>

/** The queries' start of a period that has none. It's never shown. */
const START = "0001-01-01"

const isYear = (value: string, today: string) =>
  /^\d{4}$/.test(value) && value >= "1900" && value <= today.slice(0, 4)

/** The part of the address that goes along from report to report, as "?…" or "". */
export function carried(params: URLSearchParams) {
  const kept = new URLSearchParams()
  for (const key of CARRIED) {
    const value = params.get(key)
    if (value !== null) kept.set(key, value)
  }
  const text = String(kept)
  return text && `?${text}`
}

export type ReportState = {
  today: string
  period: PeriodId
  /** Null when the period has no start; pass `start` to queries. */
  from: string | null
  start: string
  to: string
  /** Custom dates the wrong way round. */
  backwards: boolean
  basis: Basis
  currency: string
  /** The business's first. */
  currencies: string[]
  year: number
  /** The date stock is valued on, which may be later than today if the address says so. */
  on: string
  /** See `carried`. */
  search: string
  set: (changes: Changes) => void
}

/** Undefined while first loading. Anything wrong in the address falls back to the default. */
export function useReportState(): ReportState | undefined {
  const [params, setParams] = useSearchParams()
  const setting = useRead(settingQuery("report_basis"))
  const currencies = useRead(reportCurrenciesQuery)
  if (!setting || !currencies) return undefined
  const date = today()
  const period = periodId(params.get("period"), "this_year")
  const range = periodRange(period, date, { from: params.get("from"), to: params.get("to") })
  const from = range.from === START ? null : range.from
  const basis = BASES.find(({ value }) => value === params.get("basis"))?.value ?? setting
  const year = params.get("year") ?? ""
  const on = params.get("on") ?? ""
  return {
    today: date,
    period,
    from,
    start: from ?? START,
    to: range.to,
    backwards: from !== null && from > range.to,
    basis,
    currency: currencies.find((code) => code === params.get("currency")) ?? currencies[0],
    currencies,
    year: isYear(year, date) ? Number(year) : Number(date.slice(0, 4)),
    on: isDate(on) ? on : date,
    search: carried(params),
    set: (changes) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          for (const [key, value] of Object.entries(changes)) {
            if (value === null) next.delete(key)
            else next.set(key, value)
          }
          return next
        },
        { replace: true },
      ),
  }
}

/** Whether something in the address is wrong, where falling back would answer another question. */
export function badAddress(params: URLSearchParams, state: ReportState) {
  const wrong = (key: string, valid: (value: string) => boolean) => {
    const value = params.get(key)
    return value !== null && value !== "" && !valid(value)
  }
  return (
    wrong("period", (value) => PERIODS.some((period) => period.value === value)) ||
    wrong("from", isDate) ||
    wrong("to", isDate) ||
    wrong("basis", (value) => BASES.some((basis) => basis.value === value)) ||
    wrong("currency", (value) => state.currencies.includes(value)) ||
    wrong("year", (value) => isYear(value, state.today)) ||
    wrong("on", (value) => isDate(value) && value <= state.today) ||
    state.backwards
  )
}

/** What a report's queries are asked, the same for its figures and for their records. */
export function specFor<R extends ReportSpec["report"]>(report: R, state: ReportState) {
  const { start: from, to, currency, basis, today, on, year } = state
  const specs: Record<ReportSpec["report"], object> = {
    profit: { report, currency, basis, from, to },
    tax: { report, currency, basis, from, to },
    clients: { report, currency, from, to },
    items: { report, currency, from, to },
    aging: { report, currency, today },
    time: { report, from, to },
    stock: { report, on },
    year: { report, year, basis },
  }
  return specs[report] as ReportSpec & { report: R }
}

/** The period, basis and currency a report is showing: in words, or short for a file's name. */
export function reportFacts(report: ReportId, state: ReportState, short = false) {
  const { controls } = REPORTS[report]
  const { from, to, today, on, year, basis } = state
  const date = (value: string) => (short ? value : formatDate(value))
  const facts: string[] = []
  if (controls.includes("period")) {
    facts.push(from ? `${date(from)} to ${date(to)}` : `${short ? "up to" : "Up to"} ${date(to)}`)
  }
  if (report === "aging") facts.push(`${short ? "as of" : "As of"} ${date(today)}`)
  if (report === "stock") facts.push(`${short ? "as of" : "At the end of"} ${date(on)}`)
  if (report === "year") facts.push(String(year))
  // Sales by client and by item have no other basis.
  const invoiced = report === "clients" || report === "items"
  if (controls.includes("basis") || invoiced) {
    const counted = invoiced ? "invoiced" : basis
    const words = counted === "cash" ? "paid" : "invoiced"
    facts.push(short ? counted : `Income counted when ${words}`)
  }
  if (controls.includes("currency")) facts.push(state.currency)
  else if (report === "stock" || report === "year") facts.push(state.currencies[0])
  return facts
}
