import type { Database, SqlJsStatic, SqlValue } from "sql.js"
import type { Client } from "../clients/client"
import {
  fromMinor,
  isoDay,
  lineAmount,
  nextNumber,
  toMinor,
  totals,
  type Invoice,
  type LineItem,
  type Payment,
} from "../invoices/invoice"
import type { Recurring, RecurringInterval } from "../invoices/recurring"
import { addBillingSchema } from "./billingSchema"
import { decimal, fromPercent, numberOrNull, rows, text, toPercent, transaction } from "./query"

export type InvoiceSummary = { id: string; number: string; toName: string }

// sql.js resets pragmas such as foreign_keys on every export, so an invoice's items, payments and
// events are deleted by hand rather than through ON DELETE CASCADE.
//
// The migrations up to addRecurring build the tables older files have. addBillingSchema replaces
// them with the current ones.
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
  addBillingSchema,
]
const schemaVersion = migrations.length

export class NotAnInvoiceDatabase extends Error {}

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
        for (const row of rows(db, "SELECT id FROM invoices")) recalculate(db, String(row.id))
        syncOrganization(db)
        db.exec(`PRAGMA user_version = ${schemaVersion}`)
      })
    }
    linkByName(db)
    markOverdue(db)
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
  const sameName =
    "lower(trim(clients.name)) = lower(trim(json_extract(invoices.client_snapshot, '$.name')))"
  db.run(
    `UPDATE invoices SET client_id = (SELECT id FROM clients WHERE ${sameName})
     WHERE client_id IS NULL AND trim(json_extract(client_snapshot, '$.name')) <> ''
       AND (SELECT count(*) FROM clients WHERE ${sameName}) = 1`,
  )
  const invoiceClient = "(SELECT client_id FROM invoices WHERE invoices.id = payments.invoice_id)"
  db.run(
    `UPDATE payments SET client_id = ${invoiceClient}
     WHERE invoice_id IS NOT NULL AND client_id IS NOT ${invoiceClient}`,
  )
}

// An invoice turns overdue as days pass, not when it's saved, so this runs when a file opens.
function markOverdue(db: Database) {
  db.run(
    `UPDATE invoices SET status = 'overdue'
     WHERE status IN ('sent', 'partially_paid') AND due_date < ? AND balance_due > 0`,
    [isoDay(new Date())],
  )
}

// Until there's a settings page, the organization follows the newest invoice, which is also where
// a new draft takes its sender from.
function syncOrganization(db: Database) {
  const [latest] = rows(
    db,
    "SELECT currency, organization_snapshot FROM invoices ORDER BY rowid DESC LIMIT 1",
  )
  if (!latest) return
  const from = JSON.parse(text(latest.organization_snapshot))
  const numbers = rows(db, "SELECT invoice_number FROM invoices ORDER BY rowid DESC")
  const [, prefix, next] = /^(.*?)(\d+)$/.exec(
    nextNumber(numbers.map((row) => text(row.invoice_number))),
  )!
  db.run(
    `UPDATE organizations SET name = ?, email = ?, address_line1 = ?, default_currency = ?,
       invoice_prefix = ?, next_invoice_no = ?`,
    [from.name, from.email, from.address, latest.currency, prefix, Number(next)],
  )
}

function addEvent(db: Database, invoiceId: string, type: string, metadata?: object) {
  db.run(
    "INSERT INTO invoice_events (id, invoice_id, event_type, metadata, created_at) VALUES (?, ?, ?, ?, ?)",
    [
      crypto.randomUUID(),
      invoiceId,
      type,
      metadata ? JSON.stringify(metadata) : null,
      new Date().toISOString(),
    ],
  )
}

// Refreshes everything worked out from an invoice's items and payments: its totals, its status and
// each line's share of the tax. The totals are the amounts the invoice shows.
function recalculate(db: Database, id: string) {
  const invoice = getInvoice(db, id)
  if (!invoice) return
  const minor = (value: number) => toMinor(value, invoice.currency)
  const sums = totals(invoice)
  const total = minor(sums.total)
  const payments = invoicePayments(db, id)
  const paid = payments.reduce((sum, payment) => sum + minor(payment.amount), 0)

  let status: string = invoice.status
  let balance = total
  if (status === "paid") balance = 0
  else if (status === "sent") {
    balance = Math.max(0, total - paid)
    if (payments.length && balance === 0) status = "paid"
    else if (balance > 0 && invoice.dueDate && invoice.dueDate < isoDay(new Date()))
      status = "overdue"
    else if (paid > 0) status = "partially_paid"
  }
  const tax = minor(sums.tax)
  db.run(
    `UPDATE invoices SET subtotal = ?, discount_total = ?, tax_total = ?, grand_total = ?,
       amount_paid = ?, balance_due = ?, status = ? WHERE id = ?`,
    [minor(sums.subtotal), minor(sums.discount), tax, total, paid, balance, status, id],
  )

  // Rounding the running share, not each line's own, makes the lines add up to the tax exactly.
  let running = 0
  let shared = 0
  for (const item of invoice.items) {
    running += lineAmount(item)
    const upTo = sums.subtotal ? Math.round((tax * running) / sums.subtotal) : 0
    const share = upTo - shared
    shared = upTo
    db.run("UPDATE invoice_items SET tax_rate = ?, tax_amount = ?, line_total = ? WHERE id = ?", [
      toPercent(invoice.taxRate ?? 0),
      share,
      minor(lineAmount(item)) + share,
      item.id,
    ])
  }
}

export function listInvoices(db: Database): InvoiceSummary[] {
  return rows(
    db,
    `SELECT id, invoice_number, json_extract(client_snapshot, '$.name') AS client_name
     FROM invoices ORDER BY rowid DESC`,
  ).map((row) => ({
    id: String(row.id),
    number: text(row.invoice_number),
    toName: text(row.client_name),
  }))
}

export function getInvoice(db: Database, id: string): Invoice | null {
  const [row] = rows(db, "SELECT * FROM invoices WHERE id = ?", [id])
  if (!row) return null
  const items: LineItem[] = rows(
    db,
    "SELECT id, name, quantity, unit_price FROM invoice_items WHERE invoice_id = ? ORDER BY sort_order",
    [id],
  ).map((item) => ({
    id: String(item.id),
    description: text(item.name),
    quantity: numberOrNull(item.quantity),
    rate: numberOrNull(item.unit_price),
  }))
  const from = JSON.parse(text(row.organization_snapshot))
  const to = JSON.parse(text(row.client_snapshot))
  return {
    id,
    clientId: row.client_id == null ? null : String(row.client_id),
    number: text(row.invoice_number),
    issueDate: row.issue_date == null ? null : String(row.issue_date),
    dueDate: row.due_date == null ? null : String(row.due_date),
    currency: text(row.currency),
    // Partly paid, overdue and paid by payments are worked out, so to the app they're all "sent".
    status: row.status === "draft" ? "draft" : row.marked_paid ? "paid" : "sent",
    fromName: from.name,
    fromEmail: from.email,
    fromAddress: from.address,
    toName: to.name,
    toEmail: to.email,
    toAddress: to.address,
    items,
    taxRate: fromPercent(row.tax_rate),
    discount: numberOrNull(row.discount_value),
    notes: text(row.notes),
  }
}

export function allInvoices(db: Database): Invoice[] {
  return listInvoices(db).map((summary) => getInvoice(db, summary.id)!)
}

const toPayment = (row: Record<string, SqlValue>): Payment => ({
  id: String(row.id),
  paidOn: text(row.paid_at),
  amount: fromMinor(Number(row.amount), text(row.currency)),
  method: text(row.payment_method),
  note: text(row.notes),
})

export function invoicePayments(db: Database, id: string): Payment[] {
  return rows(
    db,
    `SELECT * FROM payments WHERE invoice_id = ? AND status = 'completed'
     ORDER BY paid_at, rowid`,
    [id],
  ).map(toPayment)
}

export function allPayments(db: Database): Map<string, Payment[]> {
  const byInvoice = new Map<string, Payment[]>()
  const all = rows(
    db,
    `SELECT * FROM payments WHERE invoice_id IS NOT NULL AND status = 'completed'
     ORDER BY paid_at, rowid`,
  )
  for (const row of all) {
    const invoiceId = String(row.invoice_id)
    const list = byInvoice.get(invoiceId) ?? []
    list.push(toPayment(row))
    byInvoice.set(invoiceId, list)
  }
  return byInvoice
}

export function putPayment(db: Database, invoiceId: string, payment: Payment) {
  transaction(db, () => {
    const [invoice] = rows(
      db,
      "SELECT organization_id, client_id, currency FROM invoices WHERE id = ?",
      [invoiceId],
    )
    if (!invoice) throw new Error("This payment's invoice is no longer in the file.")
    const isNew = !rows(db, "SELECT 1 FROM payments WHERE id = ?", [payment.id]).length
    const amount = toMinor(payment.amount, text(invoice.currency))
    db.run(
      `INSERT INTO payments (id, organization_id, client_id, invoice_id, amount, currency,
         payment_method, paid_at, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         amount = excluded.amount, currency = excluded.currency,
         payment_method = excluded.payment_method, paid_at = excluded.paid_at,
         notes = excluded.notes`,
      [
        payment.id,
        invoice.organization_id,
        invoice.client_id,
        invoiceId,
        amount,
        invoice.currency,
        payment.method,
        payment.paidOn,
        payment.note,
        new Date().toISOString(),
      ],
    )
    addEvent(db, invoiceId, isNew ? "payment_added" : "payment_updated", {
      payment_id: payment.id,
      amount,
      currency: invoice.currency,
    })
    recalculate(db, invoiceId)
  })
}

export function deletePayment(db: Database, id: string) {
  transaction(db, () => {
    const [payment] = rows(db, "SELECT invoice_id, amount, currency FROM payments WHERE id = ?", [
      id,
    ])
    if (!payment) return
    db.run("DELETE FROM payments WHERE id = ?", [id])
    if (payment.invoice_id == null) return
    const invoiceId = String(payment.invoice_id)
    addEvent(db, invoiceId, "payment_removed", {
      payment_id: id,
      amount: payment.amount,
      currency: payment.currency,
    })
    recalculate(db, invoiceId)
  })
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
    const now = new Date().toISOString()
    const before = getInvoice(db, invoice.id)
    db.run(
      `INSERT INTO invoices (id, organization_id, client_id, invoice_number, status, marked_paid,
         issue_date, due_date, currency, organization_snapshot, client_snapshot, tax_rate,
         discount_type, discount_value, notes, sent_at, created_at, updated_at)
       VALUES (?, (SELECT id FROM organizations LIMIT 1), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET
         client_id = excluded.client_id, invoice_number = excluded.invoice_number,
         status = excluded.status, marked_paid = excluded.marked_paid,
         issue_date = excluded.issue_date, due_date = excluded.due_date,
         currency = excluded.currency, organization_snapshot = excluded.organization_snapshot,
         client_snapshot = excluded.client_snapshot, tax_rate = excluded.tax_rate,
         discount_type = excluded.discount_type, discount_value = excluded.discount_value,
         notes = excluded.notes, sent_at = coalesce(sent_at, excluded.sent_at),
         updated_at = excluded.updated_at`,
      [
        invoice.id,
        invoice.clientId,
        invoice.number,
        invoice.status === "draft" ? "draft" : "sent",
        invoice.status === "paid" ? 1 : 0,
        invoice.issueDate,
        invoice.dueDate,
        invoice.currency,
        JSON.stringify({
          name: invoice.fromName,
          email: invoice.fromEmail,
          address: invoice.fromAddress,
        }),
        JSON.stringify({ name: invoice.toName, email: invoice.toEmail, address: invoice.toAddress }),
        toPercent(invoice.taxRate),
        invoice.discount == null ? null : "fixed",
        decimal(invoice.discount),
        invoice.notes,
        // Only the save that takes it out of draft is known to be when it was sent.
        invoice.status !== "draft" && (!before || before.status === "draft") ? now : null,
        now,
        now,
      ],
    )
    db.run("DELETE FROM invoice_items WHERE invoice_id = ?", [invoice.id])
    invoice.items.forEach((item, position) =>
      db.run(
        `INSERT INTO invoice_items (id, invoice_id, sort_order, name, quantity, unit_price)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [
          item.id,
          invoice.id,
          position,
          item.description,
          decimal(item.quantity),
          decimal(item.rate),
        ],
      ),
    )
    if (before && before.currency !== invoice.currency) {
      // Payments are in the invoice's currency: 400 dollars become 400 yen, not 40,000.
      for (const { id, amount } of invoicePayments(db, invoice.id)) {
        db.run("UPDATE payments SET amount = ?, currency = ? WHERE id = ?", [
          toMinor(amount, invoice.currency),
          invoice.currency,
          id,
        ])
      }
    }
    if (!before) addEvent(db, invoice.id, "created", { status: invoice.status })
    else if (before.status === invoice.status) addEvent(db, invoice.id, "updated")
    else {
      addEvent(db, invoice.id, "status_changed", { from: before.status, to: invoice.status })
    }
    linkByName(db)
    recalculate(db, invoice.id)
    syncOrganization(db)
  })
}

export function deleteInvoice(db: Database, id: string) {
  transaction(db, () => {
    db.run("DELETE FROM invoice_items WHERE invoice_id = ?", [id])
    db.run("DELETE FROM payments WHERE invoice_id = ?", [id])
    db.run("DELETE FROM invoice_events WHERE invoice_id = ?", [id])
    db.run("DELETE FROM invoices WHERE id = ?", [id])
    syncOrganization(db)
  })
}

export type ClientSummary = Client & { invoiceCount: number }

export function listClients(db: Database): ClientSummary[] {
  return rows(
    db,
    `SELECT clients.*, json_extract(clients.billing_address, '$.text') AS address,
       count(invoices.id) AS invoice_count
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
    `INSERT INTO clients (id, organization_id, name, email, currency, billing_address, created_at)
     SELECT ?, id, ?, ?, default_currency, json_object('text', ?), ? FROM organizations LIMIT 1
     ON CONFLICT (id) DO UPDATE SET
       name = excluded.name, email = excluded.email, billing_address = excluded.billing_address`,
    [client.id, client.name, client.email, client.address, new Date().toISOString()],
  )
  linkByName(db)
}

export function deleteClient(db: Database, id: string) {
  transaction(db, () => {
    db.run("UPDATE invoices SET client_id = NULL WHERE client_id = ?", [id])
    db.run("UPDATE payments SET client_id = NULL WHERE client_id = ?", [id])
    db.run("DELETE FROM clients WHERE id = ?", [id])
  })
}
