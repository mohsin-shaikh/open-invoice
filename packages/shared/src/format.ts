/** The one locale the app shows numbers, dates and lists in. */
export const LOCALE = "en-US"

const dayMedium = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeZone: "UTC" })
const dayWeekday = new Intl.DateTimeFormat(LOCALE, {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
})
const monthShort = new Intl.DateTimeFormat(LOCALE, { month: "short", timeZone: "UTC" })
const monthLong = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" })
const dateTime = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "short" })
const localDay = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium" })
const counts = new Intl.NumberFormat(LOCALE)
const quantities = new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 6 })
const list = new Intl.ListFormat(LOCALE)
const regions = new Intl.DisplayNames(LOCALE, { type: "region" })
const currencies = new Intl.DisplayNames(LOCALE, { type: "currency" })

// An ISO date is read as UTC, so it shows the same day in every time zone.
const atUtc = (isoDate: string) => new Date(`${isoDate}T00:00:00Z`)

/** "2026-01-31" as "Jan 31, 2026". */
export const formatDay = (isoDate: string) => dayMedium.format(atUtc(isoDate))

/** "2026-01-31" as "Sat, Jan 31, 2026". */
export const formatWeekdayDay = (isoDate: string) => dayWeekday.format(atUtc(isoDate))

/** "2026-03" as "Mar", or as "March 2026" when `length` is "long". */
export const formatMonth = (month: string, length: "short" | "long") =>
  (length === "long" ? monthLong : monthShort).format(new Date(`${month}-01T00:00:00Z`))

/** A moment in this computer's time zone, as "Jan 31, 2026, 2:05 PM". */
export const formatDateTime = (date: Date) => dateTime.format(date)

/** A moment in this computer's time zone, as its day only: "Jan 31, 2026". */
export const formatLocalDay = (date: Date) => localDay.format(date)

/** A whole count with separators, as "1,234". */
export const formatCount = (count: number) => counts.format(count)

/** A decimal string, with up to six decimals, read exactly. */
export const formatQuantity = (value: string) => quantities.format(value as `${number}`)

/** A decimal string as money, with up to `maximumFractionDigits` decimals. */
export const formatCurrencyDecimal = (value: string, currency: string, maximumFractionDigits: number) =>
  new Intl.NumberFormat(LOCALE, { style: "currency", currency, maximumFractionDigits }).format(value as `${number}`)

/**
 * A decimal string with at least `minimumFractionDigits` decimals and every one it has. Nothing is
 * rounded, so "1.2345" keeps all four decimals.
 */
export function formatDecimal(value: string, minimumFractionDigits: number, options: Intl.NumberFormatOptions = {}) {
  const decimals = (value.split(".")[1] ?? "").replace(/0+$/, "").length
  const format = new Intl.NumberFormat(LOCALE, {
    ...options,
    minimumFractionDigits,
    maximumFractionDigits: Math.max(minimumFractionDigits, decimals),
  })
  return format.format(value as Intl.StringNumericLiteral)
}

/** A decimal string of money, shortened as "$1.2K" when `compact` is on. */
export function formatCompactMoney(decimal: string, currency: string, compact: boolean) {
  return new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency,
    ...(compact && { notation: "compact", minimumFractionDigits: 0, maximumFractionDigits: 1 }),
  }).format(decimal as `${number}`)
}

/** Items as "a, b, and c". */
export const formatList = (items: readonly string[]) => list.format(items)

/** A region code such as "US" as "United States", or undefined when the code has no name. */
export const regionName = (code: string) => regions.of(code)

/** A currency code such as "USD" as "US Dollar". */
export const currencyName = (code: string) => currencies.of(code)
