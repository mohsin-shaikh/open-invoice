import { minorDigits } from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { row, rows, transaction, update } from "../query.ts"
import type { Area, Query } from "../store.ts"
import { check, find, record, setArchived, text, upsert, type ProblemInput } from "./common.ts"
import { getOrganization } from "./settings.ts"
import { groupTime, rateProblem, running, TIME_SELECT, type TimeRow } from "./work.ts"

export type ProjectInput = {
  id?: string
  party_id: string
  name: string
  hourly_rate: string | null
  /** Empty takes the client's, else the business's, and keeps it. */
  currency: string | null
  notes: string | null
}

export type ProjectListItem = {
  id: string
  party_id: string
  party_name: string
  name: string
  hourly_rate: string | null
  currency: string
  notes: string | null
  archived_at: string | null
  minutes: { unbilled: number; billed: number; not_billable: number }
  /** Time only, in the project's currency: what per-project lines would come to. */
  unbilled_amount: number
  /** What the invoice lines holding its time come to, drafts included. */
  billed_amount: number
}

export type ProjectFilter = { partyId?: string; includeArchived?: boolean }

const onInvoice = (db: Database, projectId: string) =>
  Boolean(
    row(
      db,
      `SELECT 1 FROM time_entries WHERE project_id = ?1 AND document_line_id IS NOT NULL
       UNION ALL SELECT 1 FROM expenses WHERE project_id = ?1 AND document_line_id IS NOT NULL`,
      [projectId]
    )
  )

export function saveProject(db: Database, input: ProjectInput, actor = "local") {
  return transaction(db, () => {
    const current = input.id ? find(db, "projects", input.id) : undefined
    const problems: ProblemInput[] = []
    const problem = (field: string, message: string) => problems.push({ field, message })
    const client = input.party_id ? find(db, "parties", input.party_id) : undefined
    if (!client?.is_client) problem("party_id", "is required")
    const name = input.name.trim()
    if (!name) problem("name", "is required")
    const moved = current && current.party_id !== input.party_id
    const currency =
      text(input.currency) ??
      (moved ? null : (current?.currency as string | null | undefined)) ??
      ((client?.currency as string | null | undefined) || getOrganization(db).default_currency)
    try {
      minorDigits(currency || getOrganization(db).default_currency)
    } catch {
      problem("currency", "must be a three-letter code such as USD")
    }
    const rate = text(input.hourly_rate)
    const wrong = problems.some((p) => p.field === "currency") ? null : rateProblem(rate, currency || "USD")
    if (wrong) problem("hourly_rate", wrong)
    if (current && onInvoice(db, String(current.id))) {
      const message = "can't change once the project's time or expenses are on an invoice"
      if (moved) problem("party_id", message)
      if (current.currency !== currency) problem("currency", message)
    }
    check(problems)

    const values = { party_id: input.party_id, name, hourly_rate: rate, currency, notes: input.notes || null }
    const id = upsert(db, "projects", input.id, values, actor)
    // Its expenses are for its client.
    if (moved) {
      for (const expense of rows<{ id: string }>(db, "SELECT id FROM expenses WHERE project_id = ?", [id])) {
        update(db, "expenses", expense.id, { client_id: input.party_id }, actor)
      }
    }
    return id
  })
}

export const archiveProject = (db: Database, id: string, archived: boolean, actor = "local") =>
  setArchived(db, "projects", id, archived, actor)

function listProjects(db: Database, where: string[], params: SqlValue[]): ProjectListItem[] {
  const found = rows(
    db,
    `SELECT pr.*, c.name AS party_name,
       coalesce(pr.currency, c.currency, o.default_currency) AS currency
     FROM projects pr JOIN parties c ON c.id = pr.party_id
     JOIN organizations o ON o.id = pr.organization_id
     WHERE ${["1", ...where].join(" AND ")}
     ORDER BY pr.name COLLATE NOCASE, c.name COLLATE NOCASE, pr.id`,
    params
  )
  const ids = `(SELECT value FROM json_each(?))`
  const of = JSON.stringify(found.map(({ id }) => id))
  const entries = new Map<string, TimeRow[]>()
  for (const entry of rows<TimeRow>(
    db,
    `${TIME_SELECT} WHERE t.project_id IN ${ids} AND NOT (${running("t")})
     ORDER BY t.entry_date, t.created_at, t.id`,
    [of]
  )) {
    const own = entries.get(entry.project_id)
    if (own) own.push(entry)
    else entries.set(entry.project_id, [entry])
  }
  const billed = new Map(
    rows<{ project_id: string; amount: number }>(
      db,
      `SELECT project_id, sum(amount) AS amount FROM (
         SELECT DISTINCT t.project_id, l.id, l.amount FROM time_entries t
         JOIN document_lines l ON l.id = t.document_line_id WHERE t.project_id IN ${ids}
       ) GROUP BY project_id`,
      [of]
    ).map((r) => [r.project_id, r.amount])
  )
  return found.map((project) => {
    const own = entries.get(String(project.id)) ?? []
    const unbilled = own.filter((e) => e.is_billable && !e.document_line_id)
    const sum = (list: TimeRow[]) => list.reduce((total, e) => total + e.minutes, 0)
    return {
      ...record<ProjectListItem>(project),
      minutes: {
        unbilled: sum(unbilled),
        billed: sum(own.filter((e) => e.document_line_id)),
        not_billable: sum(own.filter((e) => !e.is_billable && !e.document_line_id)),
      },
      unbilled_amount: groupTime(unbilled).reduce((total, group) => total + group.amount, 0),
      billed_amount: billed.get(String(project.id)) ?? 0,
    }
  })
}

const areas: Area[] = ["work", "parties", "documents", "settings"]

export const projectsQuery = ({ partyId, includeArchived }: ProjectFilter = {}): Query<
  ProjectListItem[]
> => ({
  key: `projects:${partyId ?? ""}:${Boolean(includeArchived)}`,
  areas,
  read: (db) => {
    const where: string[] = []
    if (partyId) where.push("pr.party_id = ?")
    if (!includeArchived) where.push("pr.archived_at IS NULL")
    return listProjects(db, where, partyId ? [partyId] : [])
  },
})

export const projectQuery = (id: string): Query<ProjectListItem | null> => ({
  key: `project:${id}`,
  areas,
  read: (db) => listProjects(db, ["pr.id = ?"], [id])[0] ?? null,
})
