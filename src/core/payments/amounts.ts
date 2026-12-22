import { formatMoney, minorDigits, minorToDecimal, MoneyError, toMinor } from "@open-invoice/shared"
import { suggestAllocations, type Allocation, type OpenInvoice } from "../../db/repos/payments"
import { decimalProblem, fieldId } from "../fields"

/** What's wrong with typed money, if it has to be more than zero. */
export function amountProblem(text: string, currency: string) {
  if (!text.trim()) return "Enter an amount."
  const problem = decimalProblem(text)
  if (problem) return problem
  const digits = minorDigits(currency)
  if ((text.split(".")[1]?.replace(/0+$/, "").length ?? 0) > digits) {
    return digits ? `Use at most ${digits} decimals.` : "Use a whole amount."
  }
  try {
    if (toMinor(text, currency) <= 0) return "Enter more than zero."
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    return "Is too long."
  }
}

/** Typed money in the currency's smallest unit, or 0 for anything that can't be used. */
export const readAmount = (text: string, currency: string) =>
  amountProblem(text, currency) ? 0 : toMinor(text, currency)

export const money = formatMoney

/** What was typed for each invoice; nothing is the same as leaving it out. */
export type Amounts = Record<string, string>

export const allocationId = (document_id: string) => fieldId(`allocation-${document_id}`)

/** `available` over the invoices: `first`, if given, then the oldest due. */
export function filled(
  invoices: OpenInvoice[],
  available: number,
  currency: string,
  first?: string,
): Amounts {
  const own = invoices.find((invoice) => invoice.id === first)
  const part = own ? Math.min(available, own.balance) : 0
  const rest = suggestAllocations(
    invoices.filter((invoice) => invoice !== own),
    available - part,
  )
  const all = part > 0 ? [{ document_id: own!.id, amount: part }, ...rest] : rest
  return Object.fromEntries(
    all.map(({ document_id, amount }) => [document_id, minorToDecimal(amount, currency)]),
  )
}

/** What the fields add up to, and what's wrong with any of them. */
export function readAllocations(invoices: OpenInvoice[], amounts: Amounts, currency: string) {
  const allocations: Allocation[] = []
  const errors: Record<string, string> = {}
  for (const { id, balance } of invoices) {
    const text = amounts[id]?.trim()
    // Zero says "none of it", the same as an empty field.
    if (!text || /^0*\.?0*$/.test(text)) continue
    const amount = readAmount(text, currency)
    const problem =
      amountProblem(text, currency) ??
      (amount > balance ? "That is more than the balance." : undefined)
    if (problem) errors[id] = problem
    if (amount > 0) allocations.push({ document_id: id, amount })
  }
  const total = allocations.reduce((sum, { amount }) => sum + amount, 0)
  return { allocations, errors, total }
}
