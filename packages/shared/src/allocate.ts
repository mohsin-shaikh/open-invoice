import { toSafeNumber } from "./decimal.ts"
import { MoneyError } from "./errors.ts"

/** Largest remainder on bigints. Ties go to the earlier weight. */
export function allocateUnits(total: bigint, weights: readonly bigint[], field: string): bigint[] {
  if (total < 0n) throw new MoneyError(field, "can't be negative")
  if (weights.some((weight) => weight < 0n)) throw new MoneyError(field, "has a negative weight")
  const sum = weights.reduce((a, b) => a + b, 0n)
  if (sum === 0n) {
    if (total !== 0n) throw new MoneyError(field, "can't be split: every weight is zero")
    return weights.map(() => 0n)
  }
  const shares = weights.map((weight) => (total * weight) / sum)
  const remainders = weights.map((weight) => (total * weight) % sum)
  let left = total - shares.reduce((a, b) => a + b, 0n)
  const order = weights
    .map((_, index) => index)
    .sort((a, b) => (remainders[a] === remainders[b] ? a - b : remainders[a] > remainders[b] ? -1 : 1))
  for (const index of order) {
    if (left === 0n) break
    shares[index] += 1n
    left -= 1n
  }
  return shares
}

/** Splits `total` minor units in proportion to `weights`; the shares add up to it exactly. */
export function allocate(
  total: number,
  weights: readonly (number | bigint)[],
  field = "amount"
): number[] {
  if (!Number.isSafeInteger(total)) throw new MoneyError(field, "must be a safe integer")
  const units = weights.map((weight) => {
    if (typeof weight === "number" && !Number.isSafeInteger(weight)) {
      throw new MoneyError(field, "has a weight that isn't a safe integer")
    }
    return BigInt(weight)
  })
  return allocateUnits(BigInt(total), units, field).map((share) => toSafeNumber(share, field))
}
