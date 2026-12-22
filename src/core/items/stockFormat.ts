// Quantities and costs are decimal strings, which Intl formats without going through a float.
const quantity = new Intl.NumberFormat("en-US", { maximumFractionDigits: 6 })

export const formatQuantity = (value: string) => quantity.format(value as `${number}`)

/** "+3" or "-2", and "0" for no change. */
export const formatChange = (value: string) =>
  value === "0" || value.startsWith("-") ? formatQuantity(value) : `+${formatQuantity(value)}`

export const formatCost = (value: string, currency: string) =>
  new Intl.NumberFormat("en-US", { style: "currency", currency, maximumFractionDigits: 6 }).format(
    value as `${number}`,
  )
