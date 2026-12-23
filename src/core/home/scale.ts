import { formatCompactMoney, formatMonth, minorDigits } from "@open-invoice/shared"

/** The top of the axis: a round amount, in minor units, that halves evenly. */
export function niceMax(value: number, unit: number) {
  const whole = Math.max(Math.ceil(value / unit), 1)
  const power = 10 ** (String(whole).length - 1)
  const step = [1, 2, 4, 5, 10].find((candidate) => candidate * power >= whole)!
  return step * power * unit
}

/** An amount in minor units, short as "$1.2K" or, with `compact` off, in full. */
export function compactMoney(amount: number, currency: string, compact = true) {
  const digits = minorDigits(currency)
  const units = String(Math.abs(Math.round(amount))).padStart(digits + 1, "0")
  const point = units.length - digits
  const sign = Math.round(amount) < 0 ? "-" : ""
  const decimal = `${sign}${units.slice(0, point)}.${units.slice(point)}`
  return formatCompactMoney(decimal, currency, compact)
}

/** "2026-03" as "Mar", or "March 2026". */
export function monthName(month: string, length: "short" | "long") {
  return formatMonth(month, length)
}
