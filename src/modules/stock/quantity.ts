import { quantityUnits, unitsText } from "../../db/repos/stock"
import { formatChange } from "../../core/items/stockFormat"

/** A typed quantity that's zero or more, in millionths. Null if it isn't one. */
export function typedUnits(value: string) {
  const units = quantityUnits(value)
  return units === null || units < 0n ? null : units
}

export const BAD_QUANTITY = "Enter a number, 0 or more, with at most 6 decimals."

/** What counting `counted` against `expected` would change, such as "+2". Empty if it isn't typed. */
export function difference(counted: string, expected: string) {
  const units = typedUnits(counted)
  if (units === null) return ""
  return formatChange(unitsText(units - (quantityUnits(expected) ?? 0n)))
}
