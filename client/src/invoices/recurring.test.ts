import { describe, expect, test } from "vitest"
import { dueDraft, isDue, nextOccurrence, shiftDate } from "./recurring"
import { blankInvoice } from "./invoice"

describe("recurring schedules", () => {
  test("shifts dates by the interval", () => {
    expect(shiftDate("2026-12-20", "weekly", 1)).toBe("2026-12-27")
    expect(shiftDate("2026-12-31", "monthly", 1)).toBe("2027-01-31")
    expect(shiftDate("2026-05-31", "monthly", 1)).toBe("2026-06-30")
    expect(shiftDate("2026-12-20", "quarterly", 1)).toBe("2027-03-20")
    expect(shiftDate("2026-12-20", "yearly", 2)).toBe("2028-12-20")
    expect(shiftDate("2026-12-20", "monthly", 3)).toBe("2027-03-20")
  })

  test("a schedule that fell behind skips to the next future date", () => {
    // A monthly schedule that missed four dates jumps to the next one after today.
    expect(nextOccurrence("2026-08-01", "monthly", 1, "2026-12-20")).toBe("2027-01-01")
    // A date already in the future stays put.
    expect(nextOccurrence("2027-01-01", "monthly", 1, "2026-12-20")).toBe("2027-01-01")
    // Exactly today counts as due, not skipped.
    expect(nextOccurrence("2026-12-20", "weekly", 1, "2026-12-20")).toBe("2026-12-20")
  })

  test("isDue covers today and past, not future", () => {
    const schedule = { ...blankSchedule(), nextDate: "2026-12-20" }
    expect(isDue(schedule, "2026-12-20")).toBe(true)
    expect(isDue({ ...schedule, nextDate: "2026-12-19" }, "2026-12-20")).toBe(true)
    expect(isDue({ ...schedule, nextDate: "2026-12-21" }, "2026-12-20")).toBe(false)
    expect(isDue({ ...schedule, nextDate: null }, "2026-12-20")).toBe(false)
  })

  test("generates a draft with a fresh id, no issue date, and due in 30 days", () => {
    const template = blankInvoice({ number: "INV-0009" })
    const due = dueDraft({ ...blankSchedule(), template, nextDate: "2026-12-01" }, new Date(2026, 11, 20))
    expect(due).toBeTruthy()
    expect(due!.id).toBeTruthy()
    expect(due!.id).not.toBe(template.id)
    expect(due!.status).toBe("draft")
    expect(due!.issueDate).toBeNull()
    expect(due!.dueDate).toBe("2027-01-19")
    expect(due!.number).toBe("INV-0009")
    expect(due!.items.map((item) => item.id)).not.toEqual(template.items.map((item) => item.id))
  })

  test("returns nothing when the schedule is not due", () => {
    const schedule = { ...blankSchedule(), nextDate: "2027-01-01" }
    expect(dueDraft(schedule, new Date(2026, 11, 20))).toBeNull()
  })
})

function blankSchedule() {
  return {
    id: crypto.randomUUID(),
    template: blankInvoice(),
    interval: "monthly" as const,
    intervalCount: 1,
    nextDate: null as string | null,
    lastGenerated: null,
  }
}