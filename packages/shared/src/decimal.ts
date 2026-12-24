import { MoneyError } from "./errors.ts"

/** The value is `units / 10^scale`. */
export type Decimal = { units: bigint; scale: number }

const PATTERN = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))$/
const MAX_LENGTH = 40

/** Parses a non-negative decimal string such as "8.875". */
export function parseDecimal(value: string, field: string): Decimal {
  const text = typeof value === "string" ? value.trim() : ""
  if (text === "") throw new MoneyError(field, "is required")
  if (text.length > MAX_LENGTH) throw new MoneyError(field, "is too long")
  if (text.startsWith("-")) throw new MoneyError(field, "can't be negative")
  const match = PATTERN.exec(text)
  if (!match) throw new MoneyError(field, "must be a number such as 12.50")
  const whole = match[1] ?? ""
  const fraction = match[2] ?? match[3] ?? ""
  return { units: BigInt(whole + fraction), scale: fraction.length }
}

export function pow10(exponent: number): bigint {
  return 10n ** BigInt(exponent)
}

export function multiplyDecimals(a: Decimal, b: Decimal): Decimal {
  return { units: a.units * b.units, scale: a.scale + b.scale }
}

export function addDecimals(a: Decimal, b: Decimal): Decimal {
  const scale = Math.max(a.scale, b.scale)
  return { units: unitsAtScale(a, scale) + unitsAtScale(b, scale), scale }
}

export function compareDecimals(a: Decimal, b: Decimal): -1 | 0 | 1 {
  const scale = Math.max(a.scale, b.scale)
  const left = unitsAtScale(a, scale)
  const right = unitsAtScale(b, scale)
  return left < right ? -1 : left > right ? 1 : 0
}

/** `scale` must be at least the value's own, so nothing is rounded away. */
export function unitsAtScale(value: Decimal, scale: number): bigint {
  if (scale < value.scale) throw new RangeError("unitsAtScale can't drop digits")
  return value.units * pow10(scale - value.scale)
}

/** Integer division, rounding half away from zero. */
export function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n
  const n = numerator < 0n ? -numerator : numerator
  const d = denominator < 0n ? -denominator : denominator
  const quotient = (2n * n + d) / (2n * d)
  return negative ? -quotient : quotient
}

export function toSafeNumber(value: bigint, field: string): number {
  if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new MoneyError(field, "is too large")
  }
  return Number(value)
}
