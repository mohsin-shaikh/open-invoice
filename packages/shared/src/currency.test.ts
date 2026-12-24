import { describe, expect, test } from "vitest"
import { formatMoney, minorDigits, minorToDecimal, MoneyError, toMinor } from "./index.ts"

const plain = (text: string) => text.replace(/\s/g, " ")

describe("currency helpers", () => {
  test("minor digits per currency", () => {
    expect([minorDigits("USD"), minorDigits("JPY"), minorDigits("KWD")]).toEqual([2, 0, 3])
    expect(() => minorDigits("dollars")).toThrow(MoneyError)
  })

  test("major decimal string to minor units", () => {
    expect(toMinor("10.50", "USD")).toBe(1050)
    expect(toMinor("10.505", "USD")).toBe(1051)
    expect(toMinor("1.005", "USD")).toBe(101)
    expect(toMinor(".5", "USD")).toBe(50)
    expect(toMinor("1000.5", "JPY")).toBe(1001)
    expect(toMinor("2.469", "KWD")).toBe(2469)
    expect(toMinor("90071992547409.91", "USD")).toBe(9007199254740991)
  })

  test("bad input names the field", () => {
    for (const value of ["", "  ", "-1", "1e3", "1,000", ".", "abc"]) {
      expect(() => toMinor(value, "USD", "fee")).toThrow(
        expect.objectContaining({ name: "MoneyError", field: "fee" })
      )
    }
    expect(() => toMinor("90071992547409.92", "USD")).toThrow(MoneyError)
  })

  test("minor units to decimal string", () => {
    expect(minorToDecimal(1050, "USD")).toBe("10.50")
    expect(minorToDecimal(5, "USD")).toBe("0.05")
    expect(minorToDecimal(-5, "KWD")).toBe("-0.005")
    expect(minorToDecimal(1001, "JPY")).toBe("1001")
    expect(() => minorToDecimal(1.5, "USD")).toThrow(MoneyError)
  })

  test("formats from minor units without losing digits", () => {
    expect(formatMoney(123456789, "USD")).toBe("$1,234,567.89")
    expect(formatMoney(9007199254740991, "USD")).toBe("$90,071,992,547,409.91")
    expect(formatMoney(-5, "USD")).toBe("-$0.05")
    expect(formatMoney(1001, "JPY")).toBe("¥1,001")
    expect(plain(formatMoney(2469, "KWD"))).toBe("KWD 2.469")
  })
})
