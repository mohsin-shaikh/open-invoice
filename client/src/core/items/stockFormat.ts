import { formatCurrencyDecimal, formatQuantity } from "@open-invoice/shared"

export { formatQuantity }

/** "+3" or "-2", and "0" for no change. */
export const formatChange = (value: string) =>
  value === "0" || value.startsWith("-") ? formatQuantity(value) : `+${formatQuantity(value)}`

// Costs are decimal strings, formatted without going through a float.
export const formatCost = (value: string, currency: string) => formatCurrencyDecimal(value, currency, 6)
