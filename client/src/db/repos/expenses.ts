import { lineAmount, minorDigits, parseDecimal } from "@open-invoice/shared"
import type { Database, SqlValue } from "sql.js"
import { insert, rows, transaction } from "../query.ts"
import type { Area, Query } from "../store.ts"
import {
  check,
  find,
  isDate,
  organizationId,
  record,
  setArchived,
  text,
  upsert,
  type ProblemInput,
} from "./common.ts"
import { READS } from "./documents.ts"

export type ExpenseInput = {
  id?: string
  expense_date: string
  /** In the currency's smallest unit. Worked out, and so ignored, for mileage. */
  amount: number
  currency: string
  miles: string | null
  mileage_rate: string | null
  category_id: string
  supplier_id: string | null
  client_id: string | null
  /** Its client is used, so `client_id` may be empty. */
  project_id: string | null
  description: string | null
  payment_method: string | null
  receipt_path: string | null
  is_billable: boolean
}

export type DeletedExpense = Omit<ExpenseInput, "id">

export type ExpenseListItem = Omit<ExpenseInput, "id" | "category_id"> & {
  id: string
  category_id: string
  category_name: string
  supplier_name: string | null
  client_name: string | null
  project_name: string | null
  /** The invoice it's on, its number and its state. */
  document_id: string | null
  document_number: string | null
  document_state: string | null
}

export type ExpenseFilter = { from?: string; to?: string; partyId?: string; projectId?: string }

export type Category = {
  id: string
  name: string
  schedule_c_line: string | null
  archived_at: string | null
}

/** Miles × rate, rounded once, as the line that bills it comes to. */
export const mileageAmount = (miles: string, rate: string, currency: string) =>
  lineAmount(miles, rate, currency, "miles")

/** What an invoice charged for. */
const BILLED = [
  "client_id",
  "project_id",
  "expense_date",
  "amount",
  "currency",
  "miles",
  "mileage_rate",
  "is_billable",
] as const

export function saveExpense(db: Database, input: ExpenseInput, actor = "local") {
  return transaction(db, () => {
    const current = input.id ? find(db, "expenses", input.id) : undefined
    const problems: ProblemInput[] = []
    const problem = (field: string, message: string) => problems.push({ field, message })

    if (!isDate(input.expense_date)) problem("expense_date", "must be a date")
    let currency = true
    try {
      minorDigits(input.currency)
    } catch {
      currency = false
      problem("currency", "must be a three-letter code such as USD")
    }

    const miles = text(input.miles)
    const rate = text(input.mileage_rate)
    let amount = input.amount
    if (miles === null && rate === null) {
      if (!Number.isSafeInteger(amount) || amount <= 0) problem("amount", "must be more than zero")
    } else {
      let readable = true
      for (const [field, value] of [
        ["miles", miles],
        ["mileage_rate", rate],
      ] as const) {
        try {
          parseDecimal(value ?? "", field)
        } catch (error) {
          readable = false
          problem(field, (error as Error).message.slice(field.length + 1))
        }
      }
      if (readable && currency) {
        try {
          amount = mileageAmount(miles!, rate!, input.currency)
          if (amount === 0) problem("miles", "come to nothing")
        } catch {
          problem("miles", "come to too large an amount")
        }
      }
    }

    const category = input.category_id ? find(db, "expense_categories", input.category_id) : undefined
    if (!category) problem("category_id", "is required")
    const supplier = text(input.supplier_id)
    if (supplier && !find(db, "parties", supplier)) problem("supplier_id", "doesn't exist")

    const projectId = text(input.project_id)
    const project = projectId ? find(db, "projects", projectId) : undefined
    let client = text(input.client_id)
    if (projectId && !project) problem("project_id", "doesn't exist")
    else if (project) {
      if (client && client !== project.party_id) problem("client_id", "isn't the project's client")
      client = String(project.party_id)
    } else if (client && !find(db, "parties", client)?.is_client) {
      problem("client_id", "isn't a client")
    }
    if (input.is_billable && !client) problem("client_id", "is required for a billable expense")

    const values = {
      expense_date: input.expense_date,
      amount,
      currency: input.currency,
      miles,
      mileage_rate: rate,
      category_id: input.category_id,
      supplier_id: supplier,
      client_id: client,
      project_id: projectId,
      description: text(input.description),
      payment_method: text(input.payment_method),
      receipt_path: text(input.receipt_path),
      is_billable: Number(input.is_billable),
    }
    if (current?.document_line_id) {
      for (const column of BILLED) {
        if (current[column] !== values[column]) {
          problem(column, "can't change while the expense is on an invoice")
        }
      }
    }
    check(problems)
    return upsert(db, "expenses", input.id, values, actor)
  })
}

// A delete has no row to put the actor on, so its history keeps the last writer's.
export function deleteExpense(db: Database, id: string, _actor = "local"): DeletedExpense {
  return transaction(db, () => {
    const found = find(db, "expenses", id)
    if (!found) throw new Error(`No expense ${id}`)
    if (found.document_line_id) {
      check([{ field: "id", message: "is on an invoice: take it off there first" }])
    }
    db.run("DELETE FROM expenses WHERE id = ?", [id])
    const { id: _id, document_line_id: _line, ...values } = record<
      ExpenseInput & { document_line_id: string | null }
    >(found, ["is_billable"])
    return values
  })
}

/** The same values under a new ID, not on any invoice. */
export function restoreExpense(db: Database, deleted: DeletedExpense, actor = "local") {
  return transaction(db, () => {
    // The project may have moved to another client since.
    const project = deleted.project_id ? find(db, "projects", deleted.project_id) : undefined
    const values = {
      organization_id: organizationId(db),
      ...deleted,
      client_id: project ? String(project.party_id) : deleted.client_id,
    }
    return insert(db, "expenses", values, actor)
  })
}

function listExpenses(db: Database, where: string[], params: SqlValue[]): ExpenseListItem[] {
  return rows(
    db,
    `SELECT e.*, cat.name AS category_name, s.name AS supplier_name, c.name AS client_name,
       pr.name AS project_name, d.id AS document_id, d.number AS document_number,
       (SELECT state FROM document_states st WHERE st.document_id = d.id) AS document_state
     FROM expenses e
     LEFT JOIN expense_categories cat ON cat.id = e.category_id
     LEFT JOIN parties s ON s.id = e.supplier_id
     LEFT JOIN parties c ON c.id = e.client_id
     LEFT JOIN projects pr ON pr.id = e.project_id
     LEFT JOIN document_lines l ON l.id = e.document_line_id
     LEFT JOIN documents d ON d.id = l.document_id
     ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY e.expense_date DESC, e.created_at DESC, e.id`,
    params
  ).map((found) => {
    const { document_line_id: _line, ...expense } = record<
      ExpenseListItem & { document_line_id: string | null }
    >(found, ["is_billable"])
    return expense
  })
}

const areas: Area[] = [...READS, "expenses", "work"]

export const expensesQuery = ({ from, to, partyId, projectId }: ExpenseFilter = {}): Query<
  ExpenseListItem[]
> => ({
  key: `expenses:${from ?? ""}:${to ?? ""}:${partyId ?? ""}:${projectId ?? ""}`,
  areas,
  daily: true,
  read: (db) => {
    const where: string[] = []
    const params: SqlValue[] = []
    for (const [condition, value] of [
      ["e.expense_date >= ?", from],
      ["e.expense_date <= ?", to],
      ["e.client_id = ?", partyId],
      ["e.project_id = ?", projectId],
    ] as const) {
      if (!value) continue
      where.push(condition)
      params.push(value)
    }
    return listExpenses(db, where, params)
  },
})

export const expenseQuery = (id: string): Query<ExpenseListItem | null> => ({
  key: `expense:${id}`,
  areas,
  daily: true,
  read: (db) => listExpenses(db, ["e.id = ?"], [id])[0] ?? null,
})

export function saveCategory(
  db: Database,
  input: { id?: string; name: string; schedule_c_line: string | null },
  actor = "local"
) {
  return transaction(db, () => {
    const name = input.name.trim()
    check(name ? [] : [{ field: "name", message: "is required" }])
    const values = { name, schedule_c_line: text(input.schedule_c_line) }
    return upsert(db, "expense_categories", input.id, values, actor)
  })
}

export const archiveCategory = (db: Database, id: string, archived: boolean, actor = "local") =>
  setArchived(db, "expense_categories", id, archived, actor)

export const categoriesQuery = ({ includeArchived }: { includeArchived?: boolean } = {}): Query<
  Category[]
> => ({
  key: `categories:${Boolean(includeArchived)}`,
  areas: ["expenses"],
  read: (db) =>
    rows(
      db,
      `SELECT * FROM expense_categories ${includeArchived ? "" : "WHERE archived_at IS NULL"}
       ORDER BY name COLLATE NOCASE, id`
    ).map((found) => record<Category>(found)),
})
