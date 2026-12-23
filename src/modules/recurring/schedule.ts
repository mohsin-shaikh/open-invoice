import type { Frequency, ScheduleState } from "../../db/repos/schedules"
import { scheduleStates } from "../../core/documentStates"
import { formatDate } from "../../core/read"
import { formatList } from "@open-invoice/shared"

export const UNITS: Record<Frequency, string> = {
  weekly: "week",
  monthly: "month",
  quarterly: "quarter",
  yearly: "year",
}

export const howOften = (rule: { frequency: Frequency; interval_count: number }) =>
  rule.interval_count === 1
    ? `Every ${UNITS[rule.frequency]}`
    : `Every ${rule.interval_count} ${UNITS[rule.frequency]}s`

export const scheduleName = (schedule: { name: string; party_name: string }) =>
  schedule.name || schedule.party_name

export const scheduleState = (state: ScheduleState) => scheduleStates[state]

export const listDates = (dates: readonly string[]) => formatList(dates.map(formatDate))
