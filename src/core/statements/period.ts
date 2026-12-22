import { addDays, isDate } from "../../db/repos/common"

export const PERIODS = [
  { value: "this_month", label: "This month" },
  { value: "last_month", label: "Last month" },
  { value: "this_quarter", label: "This quarter" },
  { value: "this_year", label: "This year" },
  { value: "last_12_months", label: "Last 12 months" },
  { value: "all_time", label: "All time" },
  { value: "custom", label: "Custom dates" },
] as const

export type PeriodId = (typeof PERIODS)[number]["value"]

export const periodId = (value: string | null): PeriodId =>
  PERIODS.find((period) => period.value === value)?.value ?? "last_12_months"

/** `from` null means since the start. */
export function periodRange(
  period: PeriodId,
  today: string,
  custom: { from: string | null; to: string | null },
): { from: string | null; to: string } {
  const year = today.slice(0, 4)
  const month = Number(today.slice(5, 7))
  const firstOf = (value: number) => `${year}-${String(value).padStart(2, "0")}-01`
  switch (period) {
    case "this_month":
      return { from: firstOf(month), to: today }
    case "last_month": {
      const to = addDays(firstOf(month), -1)
      return { from: `${to.slice(0, 8)}01`, to }
    }
    case "this_quarter":
      return { from: firstOf(month - ((month - 1) % 3)), to: today }
    case "this_year":
      return { from: `${year}-01-01`, to: today }
    case "last_12_months": {
      // From tomorrow a year ago, which also comes out right around February 29.
      const next = addDays(today, 1)
      const from = `${Number(next.slice(0, 4)) - 1}${next.slice(4)}`
      return { from: from.replace(/-02-29$/, "-03-01"), to: today }
    }
    case "all_time":
      return { from: null, to: today }
    case "custom": {
      const date = (value: string | null) => (value && isDate(value) ? value : null)
      return { from: date(custom.from), to: date(custom.to) ?? today }
    }
  }
}
