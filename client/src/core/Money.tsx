import { formatMoney } from "@open-invoice/shared"

export type MoneyProps = {
  amount: number
  currency: string
}

export function Money({ amount, currency }: MoneyProps) {
  return <span className="nx-money">{formatMoney(amount, currency)}</span>
}
