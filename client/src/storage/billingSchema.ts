import type { Database } from "sql.js"
import { toMinor } from "../invoices/invoice"
import { decimal, rows, text, toPercent } from "./query"

// How the types map to SQLite:
// - Money that has been rounded (totals, payments) is an INTEGER in the currency's smallest unit:
//   cents for USD, whole yen for JPY. STRICT makes SQLite refuse a fraction there.
// - Unit prices, quantities, percentages and exchange rates are decimal TEXT, exactly as typed.
// - UUIDs, dates and timestamps are TEXT, booleans are 0 or 1, JSON is TEXT checked by json_valid.
//
// A draft can be saved half filled in, so its client, dates, quantities and prices may be NULL.
// ON DELETE clauses record the intent only: foreign_keys is off (see db.ts).
const tables = `
  CREATE TABLE organizations (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    legal_name TEXT,
    email TEXT,
    tax_id TEXT,
    default_currency TEXT NOT NULL DEFAULT 'USD',
    invoice_prefix TEXT NOT NULL DEFAULT 'INV-',
    next_invoice_no INTEGER NOT NULL DEFAULT 1,
    address_line1 TEXT,
    city TEXT,
    state TEXT,
    postal_code TEXT,
    country_code TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE clients (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations (id),
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT,
    tax_id TEXT,
    currency TEXT NOT NULL DEFAULT 'USD',
    billing_address TEXT CHECK (billing_address IS NULL OR json_valid(billing_address)),
    shipping_address TEXT CHECK (shipping_address IS NULL OR json_valid(shipping_address)),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE tax_rates (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations (id),
    name TEXT NOT NULL,
    rate_percent TEXT NOT NULL,
    is_compound INTEGER NOT NULL DEFAULT 0 CHECK (is_compound IN (0, 1)),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1))
  ) STRICT;

  CREATE TABLE products (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations (id),
    sku TEXT,
    name TEXT NOT NULL,
    description TEXT,
    unit_price TEXT NOT NULL,
    unit_label TEXT DEFAULT 'unit',
    default_tax_id TEXT REFERENCES tax_rates (id),
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE invoices (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations (id),
    client_id TEXT REFERENCES clients (id),
    invoice_number TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft'
      CHECK (status IN ('draft', 'sent', 'partially_paid', 'paid', 'overdue', 'void')),
    -- 1 when a person marked the invoice paid, rather than its payments adding up to the total.
    marked_paid INTEGER NOT NULL DEFAULT 0 CHECK (marked_paid IN (0, 1)),
    issue_date TEXT,
    due_date TEXT,
    currency TEXT NOT NULL,
    exchange_rate TEXT NOT NULL DEFAULT '1',

    -- Copies of both parties' details, so editing a client never rewrites an invoice.
    organization_snapshot TEXT NOT NULL CHECK (json_valid(organization_snapshot)),
    client_snapshot TEXT NOT NULL CHECK (json_valid(client_snapshot)),

    -- What the person typed: one tax rate and one discount for the whole invoice.
    tax_rate TEXT,
    discount_type TEXT CHECK (discount_type IN ('fixed', 'percent')),
    discount_value TEXT,

    -- Worked out from the rows above and below by recalculate() in db.ts.
    subtotal INTEGER NOT NULL DEFAULT 0,
    discount_total INTEGER NOT NULL DEFAULT 0,
    tax_total INTEGER NOT NULL DEFAULT 0,
    grand_total INTEGER NOT NULL DEFAULT 0,
    amount_paid INTEGER NOT NULL DEFAULT 0,
    balance_due INTEGER NOT NULL DEFAULT 0,

    notes TEXT,
    terms TEXT,
    sent_at TEXT,
    voided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE invoice_items (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
    product_id TEXT REFERENCES products (id) ON DELETE SET NULL,
    sort_order INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL,
    description TEXT,
    quantity TEXT,
    unit_label TEXT,
    unit_price TEXT,
    discount_amount INTEGER NOT NULL DEFAULT 0,
    tax_name TEXT,
    tax_rate TEXT NOT NULL DEFAULT '0',
    tax_amount INTEGER NOT NULL DEFAULT 0,
    -- quantity * unit_price - discount_amount + tax_amount, before the invoice's own discount.
    line_total INTEGER NOT NULL DEFAULT 0
  ) STRICT;

  CREATE TABLE payments (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL REFERENCES organizations (id),
    client_id TEXT REFERENCES clients (id),
    invoice_id TEXT REFERENCES invoices (id),
    amount INTEGER NOT NULL,
    currency TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    transaction_ref TEXT,
    status TEXT NOT NULL DEFAULT 'completed'
      CHECK (status IN ('pending', 'completed', 'failed', 'refunded')),
    paid_at TEXT NOT NULL,
    notes TEXT,
    created_at TEXT NOT NULL
  ) STRICT;

  CREATE TABLE invoice_events (
    id TEXT PRIMARY KEY,
    invoice_id TEXT NOT NULL REFERENCES invoices (id) ON DELETE CASCADE,
    event_type TEXT NOT NULL,
    actor_id TEXT,
    metadata TEXT CHECK (metadata IS NULL OR json_valid(metadata)),
    created_at TEXT NOT NULL
  ) STRICT;
`

// Files made before this rule can hold the same number twice. A UNIQUE constraint would make them
// impossible to open, so these triggers only stop new duplicates.
const indexes = `
  CREATE INDEX idx_clients_org ON clients (organization_id);
  CREATE INDEX idx_invoices_number ON invoices (organization_id, invoice_number);
  CREATE INDEX idx_invoices_org_status ON invoices (organization_id, status);
  CREATE INDEX idx_invoices_client ON invoices (client_id);
  CREATE INDEX idx_invoices_due_date ON invoices (due_date)
    WHERE status IN ('sent', 'partially_paid');
  CREATE INDEX idx_invoice_items_invoice ON invoice_items (invoice_id, sort_order);
  CREATE INDEX idx_payments_invoice ON payments (invoice_id, paid_at);
  CREATE INDEX idx_invoice_events_invoice ON invoice_events (invoice_id, created_at);

  -- An upsert of a saved invoice fires this too, hence the first condition.
  CREATE TRIGGER invoices_number_insert BEFORE INSERT ON invoices
  WHEN NOT EXISTS (SELECT 1 FROM invoices WHERE id = NEW.id)
    AND EXISTS (SELECT 1 FROM invoices WHERE organization_id = NEW.organization_id
      AND trim(invoice_number) = trim(NEW.invoice_number))
  BEGIN
    SELECT RAISE(ABORT, 'This invoice number is already used.');
  END;
  CREATE TRIGGER invoices_number_update BEFORE UPDATE OF invoice_number ON invoices
  WHEN trim(NEW.invoice_number) <> trim(OLD.invoice_number)
    AND EXISTS (SELECT 1 FROM invoices WHERE organization_id = NEW.organization_id
      AND id <> NEW.id AND trim(invoice_number) = trim(NEW.invoice_number))
  BEGIN
    SELECT RAISE(ABORT, 'This invoice number is already used.');
  END;
`

// Moves everything into the tables above. Rows are copied in rowid order, which is the order
// lists show them in. openInvoiceDb fills in the worked-out columns afterwards.
export function addBillingSchema(db: Database) {
  const now = new Date().toISOString()
  const organization = crypto.randomUUID()
  db.exec(`
    ALTER TABLE clients RENAME TO old_clients;
    ALTER TABLE invoices RENAME TO old_invoices;
    ALTER TABLE line_items RENAME TO old_line_items;
    ALTER TABLE payments RENAME TO old_payments;
  `)
  db.exec(tables)

  const [latest] = rows(db, "SELECT currency FROM old_invoices ORDER BY rowid DESC LIMIT 1")
  const currency = text(latest?.currency) || "USD"
  db.run(
    "INSERT INTO organizations (id, name, default_currency, created_at) VALUES (?, '', ?, ?)",
    [organization, currency, now],
  )
  db.run(
    `INSERT INTO clients (id, organization_id, name, email, currency, billing_address, created_at)
     SELECT id, ?, name, email, ?, json_object('text', address), created_at
     FROM old_clients ORDER BY rowid`,
    [organization, currency],
  )

  for (const row of rows(db, "SELECT * FROM old_invoices ORDER BY rowid")) {
    db.run(
      `INSERT INTO invoices (id, organization_id, client_id, invoice_number, status, marked_paid,
         issue_date, due_date, currency, organization_snapshot, client_snapshot, tax_rate,
         discount_type, discount_value, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        organization,
        row.client_id,
        row.number,
        row.status === "sent" || row.status === "paid" ? "sent" : "draft",
        row.status === "paid" ? 1 : 0,
        row.issue_date,
        row.due_date,
        row.currency,
        JSON.stringify({ name: row.from_name, email: row.from_email, address: row.from_address }),
        JSON.stringify({ name: row.to_name, email: row.to_email, address: row.to_address }),
        toPercent(row.tax_rate == null ? null : Number(row.tax_rate)),
        row.discount == null ? null : "fixed",
        decimal(row.discount),
        row.notes,
        // When it was created was never recorded; the last save is the closest known time.
        row.updated_at,
        row.updated_at,
      ],
    )
  }

  for (const row of rows(db, "SELECT * FROM old_line_items ORDER BY rowid")) {
    db.run(
      `INSERT INTO invoice_items (id, invoice_id, sort_order, name, quantity, unit_price)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.invoice_id,
        row.position,
        row.description,
        decimal(row.quantity),
        decimal(row.rate),
      ],
    )
  }

  const payments = rows(
    db,
    `SELECT old_payments.*, old_invoices.currency, old_invoices.client_id
     FROM old_payments JOIN old_invoices ON old_invoices.id = old_payments.invoice_id
     ORDER BY old_payments.rowid`,
  )
  for (const row of payments) {
    db.run(
      `INSERT INTO payments (id, organization_id, client_id, invoice_id, amount, currency,
         payment_method, paid_at, notes, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        organization,
        row.client_id,
        row.invoice_id,
        toMinor(Number(row.amount), text(row.currency)),
        row.currency,
        row.method,
        row.paid_on,
        row.note,
        now,
      ],
    )
  }

  db.exec(`
    DROP TABLE old_payments;
    DROP TABLE old_line_items;
    DROP TABLE old_invoices;
    DROP TABLE old_clients;
  `)
  db.exec(indexes)
}
