import type { Database, SqlJsStatic, SqlValue } from "sql.js"
import type { Client } from "../clients/client"
import { invoiceStatus, type Invoice, type LineItem, type Payment } from "../invoices/invoice"
import type { Recurring, RecurringInterval } from "../invoices/recurring"

export type InvoiceSummary = { id: string; number: string; toName: string }

// sql.js resets pragmas such as foreign_keys on every export, so line items are deleted
// by hand rather than through ON DELETE CASCADE.
const invoicesSchema = `
  CREATE TABLE invoices (
    id TEXT PRIMARY KEY,
    number TEXT NOT NULL,
    issue_date TEXT,
    due_date TEXT,
    currency TEXT NOT NULL,
    from_name TEXT NOT NULL,
    from_email TEXT NOT NULL,
    from_address TEXT NOT NULL,
    to_name TEXT NOT NULL,
    to_email TEXT NOT NULL,
    to_address TEXT NOT NULL,
    tax_rate REAL,
    discount REAL,
    notes TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE line_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices (id),
    position INTEGER NOT NULL,
    description TEXT NOT NULL,
    quantity REAL,
    rate REAL
  );
  CREATE INDEX line_items_by_invoice ON line_items (invoice_id, position);
`

// Each invoice keeps its own copy of the client's details, so editing a client never
// rewrites invoices already sent.
function addClients(db: Database) {
  db.exec(`
    CREATE TABLE clients (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL,
      address TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    ALTER TABLE invoices ADD COLUMN client_id TEXT REFERENCES clients (id);
    CREATE INDEX invoices_by_client ON invoices (client_id);
  `)
  const clientIds = new Map<string, string>()
  const billed = rows(
    db,
    "SELECT id, to_name, to_email, to_address FROM invoices WHERE trim(to_name) <> '' ORDER BY rowid",
  )
  for (const invoice of billed) {
    const name = String(invoice.to_name).trim()
    let id = clientIds.get(name.toLowerCase())
    if (id) {
      db.run("UPDATE clients SET email = ?, address = ? WHERE id = ?", [
        invoice.to_email,
        invoice.to_address,
        id,
      ])
    } else {
      id = crypto.randomUUID()
      clientIds.set(name.toLowerCase(), id)
      db.run("INSERT INTO clients (id, name, email, address, created_at) VALUES (?, ?, ?, ?, ?)", [
        id,
        name,
        invoice.to_email,
        invoice.to_address,
        new Date().toISOString(),
      ])
    }
    db.run("UPDATE invoices SET client_id = ? WHERE id = ?", [id, invoice.id])
  }
}

function addStatus(db: Database) {
  db.exec(`ALTER TABLE invoices ADD COLUMN status TEXT NOT NULL DEFAULT 'draft'`)
}

function addPayments(db: Database) {
  db.exec(`
    CREATE TABLE payments (
      id TEXT PRIMARY KEY,
      invoice_id TEXT NOT NULL REFERENCES invoices (id),
      paid_on TEXT NOT NULL,
      amount REAL NOT NULL,
      method TEXT NOT NULL,
      note TEXT NOT NULL
    );
    CREATE INDEX payments_by_invoice ON payments (invoice_id, paid_on);
  `)
}

function addRecurring(db: Database) {
  db.exec(`
    CREATE TABLE recurring (
      id TEXT PRIMARY KEY,
      template TEXT NOT NULL,
      interval TEXT NOT NULL,
      interval_count INTEGER NOT NULL DEFAULT 1,
      next_date TEXT,
      last_generated TEXT,
      created_at TEXT NOT NULL
    );
  `)
}

const migrations: ((db: Database) => void)[] = [
  (db) => db.exec(invoicesSchema),
  addClients,
  addStatus,
  addPayments,
  addRecurring,
]
const schemaVersion = migrations.length

export class NotAnInvoiceDatabase extends Error {}

function rows(db: Database, sql: string, params: SqlValue[] = []) {
  const statement = db.prepare(sql, params)
  const result: Record<string, SqlValue>[] = []
  try {
    while (statement.step()) result.push(statement.getAsObject())
  } finally {
    statement.free()
  }
  return result
}

function transaction(db: Database, run: () => void) {
  db.exec("BEGIN")
  try {
    run()
    db.exec("COMMIT")
  } catch (error) {
    db.exec("ROLLBACK")
    throw error
  }
}

export function openInvoiceDb(SQL: SqlJsStatic, bytes?: Uint8Array) {
  const db = bytes?.length ? new SQL.Database(bytes) : new SQL.Database()
  try {
    const version = Number(rows(db, "PRAGMA user_version")[0].user_version)
    if (version === 0) {
      if (rows(db, "SELECT name FROM sqlite_master LIMIT 1").length) {
        throw new NotAnInvoiceDatabase("This SQLite file belongs to another app.")
      }
    }
    if (version > schemaVersion) {
      throw new NotAnInvoiceDatabase(
        "This file was made by a newer version of the Open Invoice.",
      )
    }
    if (version < schemaVersion) {
      transaction(db, () => {
        for (const migrate of migrations.slice(version)) migrate(db)
        db.exec(`PRAGMA user_version = ${schemaVersion}`)
      })
    }
    linkByName(db)
  } catch (error) {
    db.close()
    if (error instanceof NotAnInvoiceDatabase) throw error
    throw new NotAnInvoiceDatabase("This file isn't a SQLite database.")
  }
  return db
}

// Links invoices billed by name to the one saved client with that name (ignoring case and spaces),
// so client counts and the client page include them. An invoice whose client was typed into
// "Client name" (as the assistant does) instead of picked from "Saved client" was left unlinked.
function linkByName(db: Database) {
  const sameName = "lower(trim(clients.name)) = lower(trim(invoices.to_name))"
  db.run(
    `UPDATE invoices SET client_id = (SELECT id FROM clients WHERE ${sameName})
     WHERE client_id IS NULL AND trim(to_name) <> ''
       AND (SELECT count(*) FROM clients WHERE ${sameName}) = 1`,
  )
}

export function listInvoices(db: Database): InvoiceSummary[] {
  return rows(db, "SELECT id, number, to_name FROM invoices ORDER BY rowid DESC").map((row) => ({
    id: String(row.id),
    number: String(row.number),
    toName: String(row.to_name),
  }))
}

const text = (value: SqlValue) => (value == null ? "" : String(value))
const numberOrNull = (value: SqlValue) => (value == null ? null : Number(value))

export function getInvoice(db: Database, id: string): Invoice | null {
  const [row] = rows(db, "SELECT * FROM invoices WHERE id = ?", [id])
  if (!row) return null
  const items: LineItem[] = rows(
    db,
    "SELECT id, description, quantity, rate FROM line_items WHERE invoice_id = ? ORDER BY position",
    [id],
  ).map((item) => ({
    id: String(item.id),
    description: text(item.description),
    quantity: numberOrNull(item.quantity),
    rate: numberOrNull(item.rate),
  }))
  return {
    id,
    clientId: row.client_id == null ? null : String(row.client_id),
    number: text(row.number),
    issueDate: row.issue_date == null ? null : String(row.issue_date),
    dueDate: row.due_date == null ? null : String(row.due_date),
    currency: text(row.currency),
    status: invoiceStatus(row.status),
    fromName: text(row.from_name),
    fromEmail: text(row.from_email),
    fromAddress: text(row.from_address),
    toName: text(row.to_name),
    toEmail: text(row.to_email),
    toAddress: text(row.to_address),
    items,
    taxRate: numberOrNull(row.tax_rate),
    discount: numberOrNull(row.discount),
    notes: text(row.notes),
  }
}

export function allInvoices(db: Database): Invoice[] {
  return listInvoices(db).map((summary) => getInvoice(db, summary.id)!)
}

export function invoicePayments(db: Database, id: string): Payment[] {
  return rows(db, "SELECT * FROM payments WHERE invoice_id = ? ORDER BY paid_on, rowid", [id]).map(
    (row) => ({
      id: String(row.id),
      paidOn: text(row.paid_on),
      amount: Number(row.amount),
      method: text(row.method),
      note: text(row.note),
    }),
  )
}

export function allPayments(db: Database): Map<string, Payment[]> {
  const byInvoice = new Map<string, Payment[]>()
  for (const row of rows(db, "SELECT * FROM payments ORDER BY paid_on, rowid")) {
    const invoiceId = String(row.invoice_id)
    const list = byInvoice.get(invoiceId) ?? []
    list.push({
      id: String(row.id),
      paidOn: text(row.paid_on),
      amount: Number(row.amount),
      method: text(row.method),
      note: text(row.note),
    })
    byInvoice.set(invoiceId, list)
  }
  return byInvoice
}

export function putPayment(db: Database, invoiceId: string, payment: Payment) {
  transaction(db, () => {
    db.run(
      `INSERT INTO payments (id, invoice_id, paid_on, amount, method, note)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         paid_on = excluded.paid_on, amount = excluded.amount,
         method = excluded.method, note = excluded.note`,
      [payment.id, invoiceId, payment.paidOn, payment.amount, payment.method, payment.note],
    )
  })
}

export function deletePayment(db: Database, id: string) {
  db.run("DELETE FROM payments WHERE id = ?", [id])
}

export function listRecurring(db: Database): Recurring[] {
  return rows(db, "SELECT * FROM recurring ORDER BY rowid").map((row) => ({
    id: String(row.id),
    template: JSON.parse(text(row.template)) as Invoice,
    interval: (["weekly", "monthly", "quarterly", "yearly"].includes(text(row.interval))
      ? text(row.interval)
      : "monthly") as RecurringInterval,
    intervalCount: Math.max(1, Number(row.interval_count)),
    nextDate: row.next_date == null ? null : text(row.next_date),
    lastGenerated: row.last_generated == null ? null : text(row.last_generated),
  }))
}

export function putRecurring(db: Database, recurring: Recurring) {
  transaction(db, () => {
    db.run(
      `INSERT INTO recurring (id, template, interval, interval_count, next_date, last_generated, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         template = excluded.template, interval = excluded.interval,
         interval_count = excluded.interval_count, next_date = excluded.next_date,
         last_generated = excluded.last_generated`,
      [
        recurring.id,
        JSON.stringify(recurring.template),
        recurring.interval,
        recurring.intervalCount,
        recurring.nextDate,
        recurring.lastGenerated,
        new Date().toISOString(),
      ],
    )
  })
}

export function deleteRecurring(db: Database, id: string) {
  db.run("DELETE FROM recurring WHERE id = ?", [id])
}

export function putInvoice(db: Database, invoice: Invoice) {
  transaction(db, () => {
    db.run(
      `INSERT INTO invoices (id, client_id, number, issue_date, due_date, currency, status, from_name, from_email,
         from_address, to_name, to_email, to_address, tax_rate, discount, notes, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         client_id = excluded.client_id, number = excluded.number, issue_date = excluded.issue_date,
         due_date = excluded.due_date, currency = excluded.currency, status = excluded.status,
         from_name = excluded.from_name, from_email = excluded.from_email,
         from_address = excluded.from_address, to_name = excluded.to_name,
         to_email = excluded.to_email, to_address = excluded.to_address,
         tax_rate = excluded.tax_rate, discount = excluded.discount,
         notes = excluded.notes, updated_at = excluded.updated_at`,
      [
        invoice.id,
        invoice.clientId,
        invoice.number,
        invoice.issueDate,
        invoice.dueDate,
        invoice.currency,
        invoice.status,
        invoice.fromName,
        invoice.fromEmail,
        invoice.fromAddress,
        invoice.toName,
        invoice.toEmail,
        invoice.toAddress,
        invoice.taxRate,
        invoice.discount,
        invoice.notes,
        new Date().toISOString(),
      ],
    )
    db.run("DELETE FROM line_items WHERE invoice_id = ?", [invoice.id])
    invoice.items.forEach((item, position) =>
      db.run(
        "INSERT INTO line_items (id, invoice_id, position, description, quantity, rate) VALUES (?, ?, ?, ?, ?, ?)",
        [item.id, invoice.id, position, item.description, item.quantity, item.rate],
      ),
    )
    linkByName(db)
  })
}

export function deleteInvoice(db: Database, id: string) {
  transaction(db, () => {
    db.run("DELETE FROM line_items WHERE invoice_id = ?", [id])
    db.run("DELETE FROM payments WHERE invoice_id = ?", [id])
    db.run("DELETE FROM invoices WHERE id = ?", [id])
  })
}

export type ClientSummary = Client & { invoiceCount: number }

export function listClients(db: Database): ClientSummary[] {
  return rows(
    db,
    `SELECT clients.*, count(invoices.id) AS invoice_count
     FROM clients LEFT JOIN invoices ON invoices.client_id = clients.id
     GROUP BY clients.id
     ORDER BY clients.name COLLATE NOCASE`,
  ).map((row) => ({
    id: String(row.id),
    name: text(row.name),
    email: text(row.email),
    address: text(row.address),
    invoiceCount: Number(row.invoice_count),
  }))
}

export function putClient(db: Database, client: Client) {
  db.run(
    `INSERT INTO clients (id, name, email, address, created_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name, email = excluded.email, address = excluded.address`,
    [client.id, client.name, client.email, client.address, new Date().toISOString()],
  )
  linkByName(db)
}

export function deleteClient(db: Database, id: string) {
  transaction(db, () => {
    db.run("UPDATE invoices SET client_id = NULL WHERE client_id = ?", [id])
    db.run("DELETE FROM clients WHERE id = ?", [id])
  })
}
