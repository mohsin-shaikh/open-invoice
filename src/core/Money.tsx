export type MoneyProps = {
  amount: number
  currency: string
  locale?: string
}

function formatMoney({ amount, currency, locale = "en-US" }: MoneyProps) {
  const format = new Intl.NumberFormat(locale, { style: "currency", currency })
  const digits = format.resolvedOptions().maximumFractionDigits ?? 2
  const units = String(Math.abs(amount)).padStart(digits + 1, "0")
  const point = units.length - digits
  const decimal = `${amount < 0 ? "-" : ""}${units.slice(0, point)}.${units.slice(point)}`
  // Formatting the decimal string keeps large amounts exact; dividing would not.
  return format.format(decimal as `${number}`)
}

export function Money(props: MoneyProps) {
  return <span className="nx-money">{formatMoney(props)}</span>
}
