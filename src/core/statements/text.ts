import { formatMoney, minorToDecimal } from "@open-invoice/shared"
import type { Statement, StatementLine } from "../../db/repos/statements"
import { csvCell } from "../invoices/csv"

export const entryName = ({ type, number }: StatementLine) =>
  type === "invoice"
    ? `Invoice ${number}`
    : type === "credit_note"
      ? `Credit note ${number}`
      : type === "refund"
        ? "Refund"
        : "Payment"

export const entryPath = ({ type, id }: StatementLine) =>
  `${type === "invoice" ? "invoices" : type === "credit_note" ? "credit-notes" : "payments"}/${id}`

/** A balance below zero is the client's money, so it says so instead of showing a minus. */
export const balanceText = (minor: number, currency: string, credit = "credit") =>
  minor < 0 ? `${formatMoney(-minor, currency)} ${credit}` : formatMoney(minor, currency)

type CsvInput = { statement: Statement; currency: string; from: string | null; to: string }

export function statementCsv({ statement, currency, from, to }: CsvInput) {
  const money = (minor: number) => minorToDecimal(minor, currency)
  const header = [
    "Date",
    "Type",
    "Number",
    "Reference",
    "Charge",
    "Credit",
    "Balance (negative is credit)",
    "Currency",
  ]
  const balanceRow = (date: string, label: string, balance: number) =>
    [date, label, "", "", "", "", money(balance), currency]
  const labels = { invoice: "Invoice", credit_note: "Credit note", payment: "Payment", refund: "Refund" }
  const rows = [
    header,
    balanceRow(from ?? "", "Opening balance", statement.opening),
    ...statement.lines.map((line) => [
      line.date,
      labels[line.type],
      line.number ?? "",
      line.reference ?? "",
      line.charge ? money(line.charge) : "",
      line.credit ? money(line.credit) : "",
      money(line.balance),
      currency,
    ]),
    balanceRow(to, "Closing balance", statement.closing),
  ]
  // The leading mark keeps Excel from mangling text that isn't plain ASCII.
  return "\uFEFF" + rows.map((row) => row.map(csvCell).join(",")).join("\r\n")
}
