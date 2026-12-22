import { useQuery } from "../db/hooks"
import type { Query } from "../db/store"

/** Undefined while first loading; a failed read goes to the error boundary. */
export function useRead<T>(query: Query<T>) {
  const { data, error } = useQuery(query)
  if (error) throw error
  return data
}

const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" })

/** An ISO date such as 2026-01-31 as "Jan 31, 2026", or a dash when there is none. */
export const formatDate = (value: string | null | undefined) =>
  value ? dates.format(new Date(`${value}T00:00:00Z`)) : "–"

/** Today on this computer's calendar, as an ISO date. */
export function today() {
  const now = new Date()
  const two = (value: number) => String(value).padStart(2, "0")
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
}
