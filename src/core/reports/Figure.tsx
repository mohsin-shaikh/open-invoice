import { use } from "react"
import { Link } from "react-router"
import type { Sum, Unit } from "../../db/repos/reports"
import { href } from "../modules"
import { ReportContext } from "./context"
import { formatAmount } from "./values"

export type FigureProps = {
  /** From a report's row: its key is the only one records are asked by. */
  sum: Sum<number> | Sum<string>
  /** What the amount is, for its link's name. */
  label: string
  unit?: Unit
  /** Of money, if not the one picked. */
  currency?: string
  /** Nothing is behind it, so there's nothing to open. */
  empty?: boolean
}

/** An amount that opens the records it adds up. */
export function Figure({ sum, label, unit = "money", currency, empty }: FigureProps) {
  const { report, state } = use(ReportContext)!
  const text = formatAmount(unit, sum.amount, currency ?? state.currency)
  if (empty) return <span className="nx-money">{text}</span>
  const query = new URLSearchParams(state.search)
  query.set("report", report)
  query.set("figure", sum.figure)
  return (
    <Link
      className="nx-money"
      to={`${href("reports/records")}?${query}`}
      aria-label={`${label}, ${text}`}
    >
      {text}
    </Link>
  )
}
