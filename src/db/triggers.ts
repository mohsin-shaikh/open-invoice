import type { Database } from "sql.js"
import { columnNames, now, recordTables, rows } from "./query.ts"

const appendOnly = ["payments", "payment_allocations", "stock_movements", "events", "images"]

// The only columns that may change once a document isn't a draft. Every other column, new ones too, is frozen.
const changeable = [
  "status",
  "accepted_at",
  "declined_at",
  "closed_at",
  "voided_at",
  "revision",
  "updated_at",
  "updated_by",
]

function refuse(db: Database, name: string, event: string, table: string, message: string, when?: string) {
  db.exec(
    `CREATE TRIGGER ${name} BEFORE ${event} ON ${table} ${when ? `WHEN ${when}` : ""}
     BEGIN SELECT RAISE(ABORT, '${message.replaceAll("'", "''")}'); END`
  )
}

// Kept in the change's own columns, not repeated in its data.
const inChange = ["revision", "updated_by"]

// An object of the row's columns, less those removed: `json_remove` ignores the path "$._".
function history(db: Database, table: string) {
  const columns = columnNames(db, table).filter((column) => !inChange.includes(column))
  const all = columns.map((column) => `'${column}', NEW."${column}"`).join(", ")
  const without = (omit: (column: string) => string) => {
    const paths = columns.map((column) => {
      // `now` is one instant for a whole statement, so this is also the change's created_at.
      const when = column === "updated_at" ? `NEW.updated_at = ${now}` : omit(column)
      return `CASE WHEN ${when} THEN '$.${column}' ELSE '$._' END`
    })
    return `json_remove(json_object(${all}), ${paths.join(", ")})`
  }
  for (const [event, row, data] of [
    ["INSERT", "NEW", without((column) => `NEW."${column}" IS NULL`)],
    ["UPDATE", "NEW", without((column) => `NEW."${column}" IS OLD."${column}"`)],
    ["DELETE", "OLD", "NULL"],
  ]) {
    db.exec(
      `CREATE TRIGGER ${table}_history_${event.toLowerCase()} AFTER ${event} ON ${table} BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('${table}', ${row}.id, '${event.toLowerCase()}', ${row}.revision, ${row}.updated_by, ${data});
       END`
    )
  }
}

// OR REPLACE deletes the conflicting row without firing delete triggers, so no conflict may get that far.
function noReplace(db: Database, table: string) {
  refuse(
    db,
    `${table}_insert_existing`,
    "INSERT",
    table,
    `${table}: a row with this id already exists`,
    `EXISTS (SELECT 1 FROM ${table} WHERE id = NEW.id)`
  )
  refuse(db, `${table}_update_id`, "UPDATE", table, `${table}: an id can't change`, "NEW.id IS NOT OLD.id")

  const keys = rows<{ name: string }>(
    db,
    `SELECT name FROM pragma_index_list(?) WHERE "unique" = 1 AND origin <> 'pk'`,
    [table]
  )
  keys.forEach((index, i) => {
    const columns = rows<{ name: string }>(db, "SELECT name FROM pragma_index_info(?)", [index.name])
    const same = columns.map(({ name }) => `"${name}" = NEW."${name}"`).join(" AND ")
    for (const [event, self] of [
      ["INSERT", "NEW.id"],
      ["UPDATE", "OLD.id"],
    ]) {
      refuse(
        db,
        `${table}_unique_${i}_${event.toLowerCase()}`,
        event,
        table,
        `UNIQUE constraint failed: ${table} (${columns.map(({ name }) => name).join(", ")})`,
        `EXISTS (SELECT 1 FROM ${table} WHERE ${same} AND id <> ${self})`
      )
    }
  })
}

function issuedDocuments(db: Database) {
  const timestamps = ["issued_at", "accepted_at", "declined_at", "closed_at", "voided_at"]
  refuse(
    db,
    "documents_insert_draft",
    "INSERT",
    "documents",
    "a document starts as a draft",
    `NEW.status IS NOT 'draft' OR ${timestamps.map((column) => `NEW.${column} IS NOT NULL`).join(" OR ")}`
  )

  const frozen = columnNames(db, "documents").filter((column) => !changeable.includes(column))
  refuse(
    db,
    "documents_update_issued",
    "UPDATE",
    "documents",
    "an issued document can't change",
    `OLD.status <> 'draft' AND (${frozen.map((c) => `NEW."${c}" IS NOT OLD."${c}"`).join(" OR ")})`
  )
  // Which types can be accepted, declined or closed is a CHECK on the table.
  refuse(
    db,
    "documents_update_status",
    "UPDATE",
    "documents",
    "the document can't move to that status",
    `NEW.status IS NOT OLD.status
     AND NOT (OLD.status = 'draft' AND NEW.status = 'issued')
     AND NOT (OLD.status = 'issued' AND NEW.status IN ('accepted', 'declined', 'closed', 'void'))
     AND NOT (OLD.status = 'accepted' AND NEW.status = 'void')`
  )
  const entered = (status: string) => `NEW.status = '${status}' AND OLD.status <> '${status}'`
  const transitions = {
    issued_at: "OLD.status = 'draft' AND NEW.status = 'issued'",
    accepted_at: entered("accepted"),
    declined_at: entered("declined"),
    closed_at: entered("closed"),
    voided_at: entered("void"),
  }
  refuse(
    db,
    "documents_update_timestamps",
    "UPDATE",
    "documents",
    "a status timestamp is set only when the document gets that status",
    Object.entries(transitions)
      .map(([column, allowed]) => `(NEW.${column} IS NOT OLD.${column} AND NOT (${allowed}))`)
      .join(" OR ")
  )
  refuse(
    db,
    "documents_delete_issued",
    "DELETE",
    "documents",
    "an issued document can't be deleted",
    "OLD.status <> 'draft'"
  )

  const children = [
    [
      "document_lines",
      "document_id",
      (ids: string) => `SELECT 1 FROM documents d WHERE d.id IN (${ids}) AND d.status <> 'draft'`,
    ],
    [
      "line_taxes",
      "document_line_id",
      (ids: string) =>
        `SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
         WHERE l.id IN (${ids}) AND d.status <> 'draft'`,
    ],
  ] as const
  for (const [table, parent, issued] of children) {
    for (const [event, ids] of [
      ["INSERT", `NEW.${parent}`],
      ["UPDATE", `OLD.${parent}, NEW.${parent}`],
      ["DELETE", `OLD.${parent}`],
    ]) {
      refuse(
        db,
        `${table}_${event.toLowerCase()}_issued`,
        event,
        table,
        "the lines of an issued document can't change",
        `EXISTS (${issued(ids)})`
      )
    }
  }
}

// What an invoice charged for, so it's fixed once the invoice is issued.
const billed = {
  time_entries: ["project_id", "entry_date", "minutes", "hourly_rate", "is_billable"],
  expenses: ["client_id", "project_id", "expense_date", "amount", "currency", "miles", "mileage_rate", "is_billable"],
}

const onLine = (id: string, document: string) =>
  `EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = ${id} AND ${document})`

function billedWork(db: Database) {
  // A void invoice isn't "issued": its work is freed just after its status changes.
  const issued = onLine("OLD.document_line_id", "d.status NOT IN ('draft', 'void')")
  const draft = onLine("NEW.document_line_id", "d.type = 'invoice' AND d.status = 'draft'")
  const linked = `NEW.document_line_id IS NOT NULL AND NOT ${draft}`
  for (const [table, columns] of Object.entries(billed)) {
    const message = `${table}: only a draft invoice's line can bill work`
    refuse(db, `${table}_link_insert`, "INSERT", table, message, linked)
    refuse(
      db,
      `${table}_link_update`,
      "UPDATE",
      table,
      message,
      `NEW.document_line_id IS NOT OLD.document_line_id AND ${linked}`
    )
    refuse(
      db,
      `${table}_link_move`,
      "UPDATE",
      table,
      `${table}: work is on one invoice line at most`,
      `NEW.document_line_id <> OLD.document_line_id`
    )
    const changed = [...columns, "document_line_id"].map((c) => `NEW."${c}" IS NOT OLD."${c}"`)
    refuse(
      db,
      `${table}_update_issued`,
      "UPDATE",
      table,
      `${table}: work on an issued invoice can't change`,
      `(${changed.join(" OR ")}) AND ${issued}`
    )
    refuse(
      db,
      `${table}_delete_issued`,
      "DELETE",
      table,
      `${table}: work on an issued invoice can't be deleted`,
      issued
    )
  }
}

const isRunning = (row: string) => `${row}started_at IS NOT NULL AND ${row}ended_at IS NULL`

// Not a unique index: noReplace would read its columns and ignore which rows it covers.
function timers(db: Database) {
  for (const event of ["INSERT", "UPDATE"]) {
    refuse(
      db,
      `time_entries_one_timer_${event.toLowerCase()}`,
      event,
      "time_entries",
      "time_entries: a timer is already running",
      `${isRunning("NEW.")} AND EXISTS (SELECT 1 FROM time_entries WHERE ${isRunning("")} AND id <> NEW.id)`
    )
    // Issuing its invoice would leave a timer that can't be stopped.
    refuse(
      db,
      `time_entries_running_unbilled_${event.toLowerCase()}`,
      event,
      "time_entries",
      "time_entries: a running timer can't be billed",
      `${isRunning("NEW.")} AND NEW.document_line_id IS NOT NULL`
    )
  }
}

export function createTriggers(db: Database) {
  for (const table of recordTables(db)) {
    history(db, table)
    noReplace(db, table)
    refuse(
      db,
      `${table}_revision`,
      "UPDATE",
      table,
      `${table}: an update must add 1 to revision`,
      "NEW.revision IS NOT OLD.revision + 1"
    )
  }
  for (const table of appendOnly) {
    for (const event of ["UPDATE", "DELETE"]) {
      refuse(db, `${table}_${event.toLowerCase()}_refused`, event, table, `${table} are only ever added`)
    }
  }
  issuedDocuments(db)
  billedWork(db)
  timers(db)
}
