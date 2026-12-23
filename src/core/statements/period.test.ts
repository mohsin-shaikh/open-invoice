import { expect, test } from "vitest"
import { periodId, periodRange, type PeriodId } from "./period"

const range = (period: PeriodId, today: string) => {
  const { from, to } = periodRange(period, today, { from: null, to: null })
  return `${from} ${to}`
}

test("months, quarters and years at their edges", () => {
  expect(range("this_month", "2026-03-01")).toBe("2026-03-01 2026-03-01")
  expect(range("last_month", "2026-01-31")).toBe("2025-12-01 2025-12-31")
  expect(range("last_month", "2028-03-31")).toBe("2028-02-01 2028-02-29")
  expect(range("this_quarter", "2026-03-31")).toBe("2026-01-01 2026-03-31")
  expect(range("this_quarter", "2026-04-01")).toBe("2026-04-01 2026-04-01")
  expect(range("this_quarter", "2026-12-31")).toBe("2026-10-01 2026-12-31")
  expect(range("this_year", "2026-12-31")).toBe("2026-01-01 2026-12-31")
  expect(range("last_12_months", "2026-12-31")).toBe("2026-01-01 2026-12-31")
  expect(range("last_12_months", "2027-02-28")).toBe("2026-03-01 2027-02-28")
  expect(range("last_12_months", "2028-02-28")).toBe("2027-03-01 2028-02-28")
  expect(range("last_12_months", "2028-02-29")).toBe("2027-03-01 2028-02-29")
  expect(range("last_quarter", "2026-02-10")).toBe("2025-10-01 2025-12-31")
  expect(range("last_quarter", "2026-12-31")).toBe("2026-07-01 2026-09-30")
  expect(range("last_year", "2026-01-01")).toBe("2025-01-01 2025-12-31")
  expect(range("all_time", "2026-05-05")).toBe("null 2026-05-05")
})

test("custom dates that are missing or wrong fall back, and so does an unknown preset", () => {
  expect(periodRange("custom", "2026-05-05", { from: "2026-02-30", to: "x" })).toEqual({
    from: null,
    to: "2026-05-05",
  })
  expect(periodId("nope")).toBe("last_12_months")
  expect(periodId("last_month")).toBe("last_month")
})
