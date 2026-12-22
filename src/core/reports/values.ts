import { formatMoney, minorToDecimal } from "@open-invoice/shared"
import type { Unit } from "../../db/repos/reports"
import { formatDuration } from "../../db/repos/time"
import { formatQuantity } from "../items/stockFormat"

export function formatAmount(unit: Unit, amount: number | string, currency: string) {
  if (unit === "quantity") return formatQuantity(String(amount))
  if (unit === "minutes") return formatDuration(Number(amount))
  return formatMoney(Number(amount), currency)
}

/** As a CSV has it: a plain decimal, or whole minutes. */
export const plainAmount = (unit: Unit, amount: number | string, currency: string) =>
  unit === "money" ? minorToDecimal(Number(amount), currency) : String(amount)
