import { formatMoney } from "@open-invoice/shared"
import { formatDate } from "../read"

export const PLACEHOLDERS = [
  ["client", "The primary contact’s name, else the client’s"],
  ["number", "Invoice number"],
  ["balance", "What’s left to pay"],
  ["due_date", "Due date, or “on receipt” when there is none"],
  ["days_late", "Days past the due date, 0 when not late"],
  ["business", "Your business name"],
] as const

export type ReminderValues = Record<(typeof PLACEHOLDERS)[number][0], string>

export type ReminderFacts = {
  client: string
  number: string
  balance: number
  currency: string
  due_date: string | null
  business: string
  today: string
}

export function reminderValues(facts: ReminderFacts): ReminderValues {
  const { client, number, balance, currency, due_date, business, today } = facts
  const late = due_date ? (Date.parse(today) - Date.parse(due_date)) / 86_400_000 : 0
  return {
    client,
    number,
    balance: formatMoney(balance, currency),
    due_date: due_date ? formatDate(due_date) : "on receipt",
    days_late: String(Math.max(0, late)),
    business,
  }
}

/** Placeholders it doesn't know stay as typed, and nothing inside a value is filled in again. */
export const fillReminder = (template: string, values: ReminderValues) =>
  template.replace(/\{(\w+)\}/g, (typed, name: string) =>
    Object.hasOwn(values, name) ? values[name as keyof ReminderValues] : typed,
  )

/** Longer links are cut off or ignored by some mail apps and browsers. */
export const MAILTO_LIMIT = 2000

// A lone half of an emoji would make encodeURIComponent throw.
const encode = (text: string) => encodeURIComponent(text.replace(/\p{Surrogate}/gu, "\uFFFD"))
const oneLine = (text: string) => text.replace(/[\p{Cc}\u2028\u2029]+/gu, " ").trim()

export function mailtoHref(to: string, subject: string, message: string) {
  const addresses = oneLine(to)
    .split(/[,;]/)
    .map((address) => address.trim())
    .filter(Boolean)
    // Everything that could end the address or start a header stays encoded.
    .map((address) => encode(address).replaceAll("%40", "@"))
  const body = message.replace(/\r\n?|\n/g, "\r\n")
  return `mailto:${addresses.join(",")}?subject=${encode(oneLine(subject))}&body=${encode(body)}`
}
