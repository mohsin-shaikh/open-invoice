// Apart from amounts.ts so the online assistant's tools, which the model eval loads in Node, can
// use it: every import here says its file's extension.

import { minorDigits, MoneyError, toMinor } from "@open-invoice/shared"
import { decimalProblem } from "../fields/decimal.ts"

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
