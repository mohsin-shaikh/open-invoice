import { addDecimals, parseDecimal, type Decimal } from "@open-invoice/shared"
import type { Jurisdiction } from "../../db/repos/taxes"

export const jurisdictions: { value: Jurisdiction; label: string }[] = [
  { value: "state", label: "State" },
  { value: "county", label: "County" },
  { value: "city", label: "City" },
  { value: "other", label: "Other" },
]

/** The sum of percent rates such as "6.25" and "1.125", as a decimal string. */
export function combinedRate(rates: readonly string[]) {
  const { units, scale } = rates.reduce<Decimal>(
    (sum, rate) => addDecimals(sum, parseDecimal(rate, "rate")),
    { units: 0n, scale: 0 },
  )
  const digits = String(units).padStart(scale + 1, "0")
  const point = digits.length - scale
  const fraction = digits.slice(point).replace(/0+$/, "")
  return fraction ? `${digits.slice(0, point)}.${fraction}` : digits.slice(0, point)
}
