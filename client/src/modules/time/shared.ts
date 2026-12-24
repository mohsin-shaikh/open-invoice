import { projectsQuery } from "../../db/repos/projects"
import type { TimeListItem } from "../../db/repos/time"

export const allProjects = projectsQuery({ includeArchived: true })

export const BAD_DURATION = "Type a time such as 1:30, 1.5, 90m or 1h 30m."

export const invoiceName = (entry: TimeListItem) => entry.document_number ?? "a draft invoice"

export const isRunning = (entry: TimeListItem) => Boolean(entry.started_at) && !entry.ended_at

export const totalMinutes = (entries: readonly TimeListItem[]) =>
  entries.reduce((sum, entry) => (isRunning(entry) ? sum : sum + entry.minutes), 0)
