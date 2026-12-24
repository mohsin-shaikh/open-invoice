import { describe, expect, test } from "vitest"
import {
  currencyName,
  formatCompactMoney,
  formatCount,
  formatCurrencyDecimal,
  formatDateTime,
  formatDay,
  formatDecimal,
  formatList,
  formatLocalDay,
  formatMoney,
  formatMonth,
  formatQuantity,
  formatWeekdayDay,
  regionName,
} from "./index.ts"

describe("dates", () => {
  // Read as UTC, so the day is right whatever the machine's time zone is.
  test("an ISO date shows its own day", () => {
    expect(formatDay("2026-01-31")).toBe("Jan 31, 2026")
    expect(formatDay("2026-01-01")).toBe("Jan 1, 2026")
    expect(formatWeekdayDay("2026-01-31")).toBe("Sat, Jan 31, 2026")
  })

  test("a month shows as short or long, on its own day", () => {
    expect(formatMonth("2026-03", "short")).toBe("Mar")
    expect(formatMonth("2026-03", "long")).toBe("March 2026")
    expect(formatMonth("2026-01", "long")).toBe("January 2026")
  })

  // Built from local parts, so the expected text is the same in every time zone.
  test("a moment shows in this computer's time zone", () => {
    expect(formatDateTime(new Date(2026, 0, 31, 14, 5))).toBe("Jan 31, 2026, 2:05 PM")
    expect(formatLocalDay(new Date(2026, 0, 31, 23, 30))).toBe("Jan 31, 2026")
  })
})

describe("numbers", () => {
  test("counts are grouped", () => {
    expect(formatCount(12)).toBe("12")
    expect(formatCount(1234567)).toBe("1,234,567")
  })

  test("quantities keep up to six decimals", () => {
    expect(formatQuantity("1234.1234567")).toBe("1,234.123457")
    expect(formatQuantity("2.5")).toBe("2.5")
  })

  test("decimal strings keep every decimal they have", () => {
    expect(formatDecimal("1.2345", 2)).toBe("1.2345")
    expect(formatDecimal("2.50", 0)).toBe("2.5")
    expect(formatDecimal("3", 0)).toBe("3")
    expect(formatDecimal("10", 2, { style: "currency", currency: "USD" })).toBe("$10.00")
  })

  test("decimal money keeps its digits up to the given maximum", () => {
    expect(formatCurrencyDecimal("12.3456789", "USD", 6)).toBe("$12.345679")
    expect(formatCurrencyDecimal("12.5", "USD", 10)).toBe("$12.50")
  })
})

describe("money", () => {
  test("minor units are shown as money, exactly", () => {
    expect(formatMoney(123456, "USD")).toBe("$1,234.56")
    expect(formatMoney(-5, "USD")).toBe("-$0.05")
    expect(formatMoney(9007199254740991, "USD")).toBe("$90,071,992,547,409.91")
  })

  test("compact money is shortened only when asked", () => {
    expect(formatCompactMoney("1234.5", "USD", true)).toBe("$1.2K")
    expect(formatCompactMoney("1234.5", "USD", false)).toBe("$1,234.50")
  })
})

describe("lists and names", () => {
  test("a list reads as English", () => {
    expect(formatList(["Jan 1, 2026", "Feb 2, 2026", "Mar 3, 2026"])).toBe(
      "Jan 1, 2026, Feb 2, 2026, and Mar 3, 2026",
    )
  })

  test("codes have names", () => {
    expect(regionName("US")).toBe("United States")
    expect(currencyName("INR")).toBe("Indian Rupee")
  })
})

// Any quoted locale such as "en-US" or 'en-GB' outside format.ts is a formatter that should be there.
describe("locales live in format.ts", () => {
  const sources = import.meta.glob(
    ["/client/src/core/**/*.{ts,tsx}", "/client/src/modules/**/*.{ts,tsx}", "/client/src/db/**/*.{ts,tsx}", "/packages/shared/src/**/*.{ts,tsx}"],
    { query: "?raw", import: "default", eager: true },
  ) as Record<string, string>
  const checked = Object.keys(sources).filter(
    (path) => !/\.test\.tsx?$/.test(path) && !path.endsWith("/packages/shared/src/format.ts"),
  )

  test("the guard finds the files it checks", () => {
    expect(checked.length).toBeGreaterThan(100)
  })

  test("no other file names a locale", () => {
    const locale = /(["'`])[a-z]{2}-[A-Z]{2}\1/
    expect(checked.filter((path) => locale.test(sources[path]))).toEqual([])
  })
})
