import { divideRounded, parseDecimal, pow10, toSafeNumber } from "./decimal.ts"
import { MoneyError } from "./errors.ts"
import { LOCALE } from "./format.ts"

const digits = new Map<string, number>()

/** Digits after the point in the currency's smallest unit: 2 for USD, 0 for JPY, 3 for KWD. */
export function minorDigits(currency: string): number {
  let found = digits.get(currency)
  if (found === undefined) {
    if (!/^[A-Z]{3}$/.test(currency)) {
      throw new MoneyError("currency", "must be a three-letter code such as USD")
    }
    const format = new Intl.NumberFormat(LOCALE, { style: "currency", currency })
    found = format.resolvedOptions().maximumFractionDigits ?? 2
    digits.set(currency, found)
  }
  return found
}

/** "10.50" in USD is 1050. Extra decimals are rounded half away from zero. */
export function toMinor(value: string, currency: string, field = "amount"): number {
  const scaleUp = pow10(minorDigits(currency))
  const { units, scale } = parseDecimal(value, field)
  return toSafeNumber(divideRounded(units * scaleUp, pow10(scale)), field)
}

/** 1050 in USD is "10.50". */
export function minorToDecimal(minor: number, currency: string, field = "amount"): string {
  if (!Number.isSafeInteger(minor)) throw new MoneyError(field, "must be a safe integer")
  const places = minorDigits(currency)
  const sign = minor < 0 ? "-" : ""
  const text = String(Math.abs(minor)).padStart(places + 1, "0")
  if (places === 0) return sign + text
  return `${sign}${text.slice(0, -places)}.${text.slice(-places)}`
}

export function formatMoney(minor: number, currency: string): string {
  const places = minorDigits(currency)
  const format = new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency,
    minimumFractionDigits: places,
    maximumFractionDigits: places,
  })
  // Passed as a string, which Intl formats exactly.
  return format.format(minorToDecimal(minor, currency) as Intl.StringNumericLiteral)
}
