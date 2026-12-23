import type { WorkIds } from "../../db/repos/billing"
import { formatDuration } from "../../db/repos/time"

export type Counts = { time: number; minutes: number; expenses: number }

/** "2:30 from 3 time entries and 1 expense" */
export function countsText({ time, minutes, expenses }: Counts) {
  return [
    time && `${formatDuration(minutes)} from ${time} time ${time === 1 ? "entry" : "entries"}`,
    expenses && `${expenses} ${expenses === 1 ? "expense" : "expenses"}`,
  ]
    .filter(Boolean)
    .join(" and ")
}

/** All the work these lines bill. */
export const workOf = (lines: readonly { billed?: WorkIds }[]): WorkIds => ({
  time: lines.flatMap((line) => line.billed?.time ?? []),
  expenses: lines.flatMap((line) => line.billed?.expenses ?? []),
})
