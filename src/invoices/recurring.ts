import type { Invoice } from "./invoice"
import { isoDay } from "./invoice"

export type RecurringInterval = "weekly" | "monthly" | "quarterly" | "yearly"

export const recurringIntervals = [
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "quarterly", label: "Quarterly" },
  { value: "yearly", label: "Yearly" },
] as const

export type Recurring = {
  id: string
  template: Invoice
  interval: RecurringInterval
  intervalCount: number
  // The next scheduled date, set when the schedule is created or edited.
  nextDate: string | null
  lastGenerated: string | null
}

export function blankRecurring(
  template: Invoice,
  start: RecurringInterval = "monthly",
  today = new Date(),
): Recurring {
  return {
    id: crypto.randomUUID(),
    template,
    interval: start,
    intervalCount: 1,
    nextDate: isoDay(today),
    lastGenerated: null,
  }
}

export function shiftDate(iso: string, interval: RecurringInterval, count: number): string {
  const [year, month, day] = iso.split("-").map(Number)
  const date = new Date(year, month - 1, day)
  if (interval === "weekly") {
    date.setDate(date.getDate() + 7 * count)
    return isoDay(date)
  }
  // Calendar intervals clamp to the end of a short month: May 31 + 1 month is
  // June 30, not July 1. A monthly bill should not skip a month over length.
  const months = (interval === "quarterly" ? 3 : interval === "monthly" ? 1 : 0) * count
  const totalMonths = month - 1 + months + (interval === "yearly" ? 12 * count : 0)
  const targetYear = year + Math.floor(totalMonths / 12)
  const targetMonth = ((totalMonths % 12) + 12) % 12
  const lastDay = new Date(targetYear, targetMonth + 1, 0).getDate()
  return isoDay(new Date(targetYear, targetMonth, Math.min(day, lastDay)))
}

// The next occurrence on or after `today`. A schedule that fell behind skips
// straight past every missed date, so generating never stacks up drafts.
export function nextOccurrence(
  from: string,
  interval: RecurringInterval,
  intervalCount: number,
  today: string,
): string {
  let next = from
  let guard = 0
  while (next < today && guard++ < 1000) next = shiftDate(next, interval, intervalCount)
  return next
}

// Drafts are due when the schedule date has arrived.
export function isDue(recurring: Recurring, today: string) {
  return recurring.nextDate !== null && recurring.nextDate <= today
}

// The next draft for a schedule: a copy of the template with the due date set,
// the issue date left blank until the invoice is actually issued.
export function dueDraft(recurring: Recurring, today: Date): Invoice | null {
  if (!isDue(recurring, isoDay(today))) return null
  const due = new Date(today)
  due.setDate(due.getDate() + 30)
  return {
    ...recurring.template,
    id: crypto.randomUUID(),
    status: "draft",
    issueDate: null,
    dueDate: isoDay(due),
    items: recurring.template.items.map((item) => ({ ...item, id: crypto.randomUUID() })),
  }
}