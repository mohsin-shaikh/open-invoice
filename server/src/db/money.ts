// Money and event numbers are whole. D1 gives a number, which past the safe range is no longer exact.

import { AmountError } from "./errors.ts"

export function readWhole(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) throw new AmountError()
  return value
}

export function checkAmount(amount: number) {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new AmountError()
  return amount
}
