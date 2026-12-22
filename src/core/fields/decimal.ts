import { MoneyError, parseDecimal } from "@open-invoice/shared"

/** "$1,234.50" as "1234.50". Text that isn't a number comes back as typed, so saving refuses it. */
export function normalizeDecimal(text: string) {
  const trimmed = text.trim()
  const bare = trimmed.replace(/^\$\s*/, "")
  if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(bare)) return bare.replaceAll(",", "")
  return /^(\d+(\.\d*)?|\.\d+)$/.test(bare) ? bare : trimmed
}

export function decimalProblem(text: string): string | undefined {
  if (!text.trim()) return undefined
  if (/^\s*\$?\s*-/.test(text)) return "Can't be negative."
  try {
    parseDecimal(normalizeDecimal(text), "value")
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    return error.message.endsWith("too long") ? "Is too long." : "Enter a number, such as 12.50."
  }
}
