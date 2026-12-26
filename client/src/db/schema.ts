import { DOCUMENT_STATUSES, DOCUMENT_TYPES } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { now } from "./query.ts"
import { createTriggers } from "./triggers.ts"
import { createViews } from "./views.ts"

export const APPLICATION_ID = 0x4f494e56 // "OINV"
export const SCHEMA_VERSION = 8

export { DOCUMENT_STATUSES, DOCUMENT_TYPES }

const list = (values: readonly string[]) => values.map((value) => `'${value}'`).join(", ")
const oneOf = (column: string, values: readonly string[]) => `CHECK (${column} IN (${list(values)}))`
const flag = (column: string, initial = 0) =>
  `${column} INTEGER NOT NULL DEFAULT ${initial} CHECK (${column} IN (0, 1))`
const money = (column: string) => `${column} INTEGER NOT NULL DEFAULT 0 CHECK (${column} >= 0)`
const discount = `discount_type TEXT ${oneOf("discount_type", ["percent", "fixed"])},
  discount_value TEXT`

// WITHOUT ROWID, so OR REPLACE can't delete a protected row by colliding with a hidden rowid.
function table(name: string, columns: string, constraints: string[] = []) {
  const organization =
    name === "organizations" ? [] : ["organization_id TEXT NOT NULL REFERENCES organizations (id)"]
  const all = [
    "id TEXT NOT NULL PRIMARY KEY",
    ...organization,
    columns.trim(),
    "revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1)",
    `created_at TEXT NOT NULL DEFAULT (${now})`,
    `updated_at TEXT NOT NULL DEFAULT (${now})`,
    "updated_by TEXT NOT NULL DEFAULT 'local'",
    ...constraints,
  ]
  return `CREATE TABLE ${name} (\n  ${all.join(",\n  ")}\n) STRICT, WITHOUT ROWID;`
}

const lineColumns = `
  sort_order INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'item' ${oneOf("kind", ["item", "shipping"])},
  item_id TEXT REFERENCES items (id),
  name TEXT NOT NULL DEFAULT '',
  description TEXT,
  quantity TEXT,
  unit_label TEXT,
  unit_price TEXT,
  ${discount},
  tax_group_id TEXT REFERENCES tax_groups (id)`

// A stock quantity: optional minus, at most 9 whole digits and 6 decimals, so views can sum it as integers.
const unsigned = "ltrim(quantity, '-')"
const stockQuantity = `CHECK (
  quantity NOT GLOB '--*' AND ${unsigned} GLOB '[0-9]*' AND ${unsigned} NOT GLOB '*[^0-9.]*'
  AND ${unsigned} NOT GLOB '*.*.*' AND ${unsigned} NOT GLOB '*.'
  AND CASE instr(${unsigned}, '.') WHEN 0 THEN length(${unsigned}) <= 9
      ELSE instr(${unsigned}, '.') <= 10 AND length(${unsigned}) - instr(${unsigned}, '.') <= 6 END)`

const tables = [
  table("images", `data TEXT NOT NULL`),
  table(
    "organizations",
    `name TEXT NOT NULL,
  legal_name TEXT,
  email TEXT,
  phone TEXT,
  website TEXT,
  tax_id TEXT,
  tax_country TEXT NOT NULL DEFAULT 'US',
  address_line1 TEXT,
  address_line2 TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  country_code TEXT,
  logo_image_id TEXT REFERENCES images (id),
  default_currency TEXT NOT NULL DEFAULT 'USD'`
  ),
  table("settings", `key TEXT NOT NULL,\n  value TEXT NOT NULL CHECK (json_valid(value))`, [
    "UNIQUE (organization_id, key)",
  ]),
  table(
    "parties",
    `name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  tax_id TEXT,
  ${flag("is_client")},
  ${flag("is_supplier")},
  ${flag("is_contractor_1099")},
  currency TEXT,
  terms_days INTEGER CHECK (terms_days >= 0),
  default_tax_group_id TEXT REFERENCES tax_groups (id),
  notes TEXT,
  archived_at TEXT`,
    ["CHECK (is_client = 1 OR is_supplier = 1)"]
  ),
  table(
    "contacts",
    `party_id TEXT NOT NULL REFERENCES parties (id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  role TEXT,
  ${flag("is_primary")}`
  ),
  table(
    "addresses",
    `party_id TEXT NOT NULL REFERENCES parties (id),
  kind TEXT NOT NULL ${oneOf("kind", ["billing", "shipping"])},
  line1 TEXT,
  line2 TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  country_code TEXT`
  ),
  table(
    "items",
    `type TEXT NOT NULL ${oneOf("type", ["service", "product"])},
  name TEXT NOT NULL,
  description TEXT,
  sku TEXT,
  barcode TEXT,
  unit_label TEXT,
  cost TEXT,
  ${flag("is_taxable", 1)},
  ${flag("tracks_stock")},
  reorder_level TEXT,
  archived_at TEXT`
  ),
  table(
    "item_prices",
    `item_id TEXT NOT NULL REFERENCES items (id),
  currency TEXT NOT NULL,
  unit_price TEXT NOT NULL`,
    ["UNIQUE (item_id, currency)"]
  ),
  table(
    "tax_rates",
    `name TEXT NOT NULL,
  rate TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'other',
  archived_at TEXT`
  ),
  table("tax_groups", `name TEXT NOT NULL,\n  archived_at TEXT`),
  table(
    "tax_group_rates",
    `tax_group_id TEXT NOT NULL REFERENCES tax_groups (id),
  tax_rate_id TEXT NOT NULL REFERENCES tax_rates (id),
  sort_order INTEGER NOT NULL DEFAULT 0`,
    ["UNIQUE (tax_group_id, tax_rate_id)"]
  ),
  table(
    "exemptions",
    `party_id TEXT NOT NULL REFERENCES parties (id),
  state TEXT NOT NULL,
  certificate_number TEXT,
  expires_on TEXT`
  ),
  table(
    "documents",
    `type TEXT NOT NULL ${oneOf("type", DOCUMENT_TYPES)},
  status TEXT NOT NULL DEFAULT 'draft' ${oneOf("status", DOCUMENT_STATUSES)},
  number TEXT,
  party_id TEXT REFERENCES parties (id),
  source_document_id TEXT REFERENCES documents (id),
  issue_date TEXT,
  due_date TEXT,
  expires_on TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  exchange_rate TEXT NOT NULL DEFAULT '1',
  po_number TEXT,
  ${discount},
  ${flag("is_exempt")},
  organization_snapshot TEXT CHECK (json_valid(organization_snapshot)),
  party_snapshot TEXT CHECK (json_valid(party_snapshot)),
  ${money("subtotal")},
  ${money("discount_total")},
  ${money("shipping_total")},
  ${money("taxable_total")},
  ${money("exempt_total")},
  ${money("nontaxable_total")},
  ${money("tax_total")},
  ${money("total")},
  notes TEXT,
  terms TEXT,
  issued_at TEXT,
  accepted_at TEXT,
  declined_at TEXT,
  closed_at TEXT,
  voided_at TEXT,
  schedule_id TEXT REFERENCES schedules (id),
  schedule_date TEXT`,
    [
      "CHECK ((status = 'draft') = (number IS NULL))",
      "CHECK (status NOT IN ('accepted', 'declined') OR type = 'quote')",
      "CHECK (status <> 'closed' OR type = 'purchase_order')",
      "CHECK ((schedule_id IS NULL) = (schedule_date IS NULL))",
      "CHECK (schedule_id IS NULL OR type = 'invoice')",
    ]
  ),
  table(
    "document_lines",
    `document_id TEXT NOT NULL REFERENCES documents (id),${lineColumns},
  tax_name TEXT,
  ${money("amount")},
  ${money("discount_amount")},
  ${money("document_discount_amount")},
  ${money("net_amount")},
  ${money("tax_amount")}`
  ),
  table(
    "line_taxes",
    `document_line_id TEXT NOT NULL REFERENCES document_lines (id),
  tax_rate_id TEXT REFERENCES tax_rates (id),
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'other',
  rate TEXT NOT NULL,
  ${money("taxable_amount")},
  ${money("exempt_amount")},
  ${money("amount")}`,
    ["CHECK (taxable_amount = 0 OR exempt_amount = 0)"]
  ),
  table(
    "payments",
    `kind TEXT NOT NULL ${oneOf("kind", ["payment", "refund", "reversal"])},
  party_id TEXT REFERENCES parties (id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  method TEXT,
  reference TEXT,
  paid_on TEXT NOT NULL,
  reverses_payment_id TEXT REFERENCES payments (id),
  refunds_payment_id TEXT REFERENCES payments (id),
  ${money("fee")},
  notes TEXT`,
    [
      "CHECK (kind <> 'reversal' OR reverses_payment_id IS NOT NULL)",
      "CHECK (refunds_payment_id IS NULL OR kind = 'refund')",
    ]
  ),
  table(
    "payment_allocations",
    `payment_id TEXT REFERENCES payments (id),
  credit_note_id TEXT REFERENCES documents (id),
  document_id TEXT NOT NULL REFERENCES documents (id),
  amount INTEGER NOT NULL CHECK (amount <> 0)`,
    ["CHECK ((payment_id IS NULL) <> (credit_note_id IS NULL))"]
  ),
  table(
    "number_sequences",
    `document_type TEXT NOT NULL ${oneOf("document_type", DOCUMENT_TYPES)},
  prefix TEXT NOT NULL DEFAULT '',
  next_value INTEGER NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  min_digits INTEGER NOT NULL DEFAULT 4 CHECK (min_digits >= 0)`,
    ["UNIQUE (organization_id, document_type)"]
  ),
  table(
    "projects",
    `party_id TEXT NOT NULL REFERENCES parties (id),
  name TEXT NOT NULL,
  hourly_rate TEXT,
  currency TEXT,
  notes TEXT,
  archived_at TEXT`
  ),
  table(
    "time_entries",
    `project_id TEXT NOT NULL REFERENCES projects (id),
  description TEXT,
  entry_date TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  minutes INTEGER NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  hourly_rate TEXT,
  ${flag("is_billable", 1)},
  document_line_id TEXT REFERENCES document_lines (id)`
  ),
  table("expense_categories", `name TEXT NOT NULL,\n  schedule_c_line TEXT,\n  archived_at TEXT`),
  table(
    "expenses",
    `supplier_id TEXT REFERENCES parties (id),
  category_id TEXT REFERENCES expense_categories (id),
  client_id TEXT REFERENCES parties (id),
  project_id TEXT REFERENCES projects (id),
  expense_date TEXT NOT NULL,
  ${money("amount")},
  currency TEXT NOT NULL DEFAULT 'USD',
  description TEXT,
  payment_method TEXT,
  miles TEXT,
  mileage_rate TEXT,
  receipt_path TEXT,
  ${flag("is_billable")},
  document_line_id TEXT REFERENCES document_lines (id)`
  ),
  table(
    "stock_movements",
    `item_id TEXT NOT NULL REFERENCES items (id),
  quantity TEXT NOT NULL ${stockQuantity},
  reason TEXT NOT NULL ${oneOf("reason", ["sale", "void", "receipt", "return", "count", "adjustment"])},
  document_line_id TEXT REFERENCES document_lines (id),
  unit_cost TEXT CHECK (unit_cost GLOB '[0-9]*' AND unit_cost NOT GLOB '*[^0-9.]*'
    AND unit_cost NOT GLOB '*.*.*'),
  note TEXT,
  reverses_movement_id TEXT UNIQUE REFERENCES stock_movements (id),
  sort_order INTEGER NOT NULL DEFAULT 0`
  ),
  table(
    "schedules",
    `party_id TEXT NOT NULL REFERENCES parties (id),
  name TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL ${oneOf("frequency", ["weekly", "monthly", "quarterly", "yearly"])},
  interval_count INTEGER NOT NULL DEFAULT 1 CHECK (interval_count >= 1),
  start_date TEXT NOT NULL,
  next_date TEXT,
  end_date TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  terms_days INTEGER CHECK (terms_days >= 0),
  po_number TEXT,
  ${discount},
  ${flag("is_exempt")},
  notes TEXT,
  terms TEXT,
  paused_at TEXT,
  archived_at TEXT`
  ),
  table("schedule_lines", `schedule_id TEXT NOT NULL REFERENCES schedules (id),${lineColumns}`),
  // No foreign key on document_id: events are never deleted, and a draft with history must still be deletable.
  table(
    "events",
    `document_id TEXT,
  party_id TEXT REFERENCES parties (id),
  type TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'local',
  data TEXT CHECK (json_valid(data)),
  sort_order INTEGER NOT NULL DEFAULT 0`,
    ["CHECK (document_id IS NOT NULL OR party_id IS NOT NULL)"]
  ),
  `CREATE TABLE changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  operation TEXT NOT NULL ${oneOf("operation", ["insert", "update", "delete"])},
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL,
  data TEXT CHECK (json_valid(data)),
  created_at TEXT NOT NULL DEFAULT (${now}),
  CHECK ((operation = 'delete') = (data IS NULL))
) STRICT;`,
  // An invoice sent from these books. Kept by business, so going back to an account finds its rows again.
  table(
    "cloud_documents",
    `business_id TEXT NOT NULL,
  document_id TEXT NOT NULL REFERENCES documents (id),
  client_email TEXT NOT NULL,
  payment_link TEXT,
  url TEXT,
  sent_at TEXT NOT NULL,
  told_settled INTEGER CHECK (told_settled >= 0),
  ${flag("told_void")},
  gone_at TEXT`,
    ["UNIQUE (organization_id, business_id, document_id)"]
  ),
  // Every event the server gave. `applied_at` is null when these books don't have the invoice.
  `CREATE TABLE inbox (
  business_id TEXT NOT NULL,
  number INTEGER NOT NULL CHECK (number >= 1),
  type TEXT NOT NULL,
  document_id TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  received_at TEXT NOT NULL DEFAULT (${now}),
  applied_at TEXT,
  PRIMARY KEY (business_id, number)
) STRICT, WITHOUT ROWID;`,
]

const indexed: [table: string, ...columns: string[]][] = [
  ["contacts", "party_id"],
  ["addresses", "party_id"],
  ["exemptions", "party_id"],
  ["documents", "organization_id", "type", "status"],
  ["documents", "party_id"],
  ["documents", "source_document_id"],
  ["document_lines", "document_id"],
  ["line_taxes", "document_line_id"],
  ["payments", "party_id"],
  ["payments", "reverses_payment_id"],
  ["payments", "refunds_payment_id"],
  ["payment_allocations", "payment_id"],
  ["payment_allocations", "credit_note_id"],
  ["payment_allocations", "document_id"],
  ["projects", "party_id"],
  ["time_entries", "project_id"],
  ["time_entries", "document_line_id"],
  ["time_entries", "entry_date"],
  ["expenses", "document_line_id"],
  ["expenses", "expense_date"],
  ["expenses", "client_id"],
  ["expenses", "project_id"],
  ["stock_movements", "item_id", "sort_order"],
  ["stock_movements", "document_line_id"],
  ["schedule_lines", "schedule_id"],
  ["events", "document_id"],
  ["events", "party_id"],
]

export function createSchema(db: Database) {
  db.exec(tables.join("\n"))
  createIndexesTriggersAndViews(db)
}

/** Everything but the tables and their data: an upgrade makes these again. */
export function createIndexesTriggersAndViews(db: Database) {
  for (const [name, ...columns] of indexed)
    db.exec(`CREATE INDEX ${name}_by_${columns.join("_")} ON ${name} (${columns.join(", ")})`)
  db.exec(
    `CREATE UNIQUE INDEX documents_number ON documents (organization_id, type, number)
     WHERE number IS NOT NULL`
  )
  // A schedule makes at most one invoice for each of its dates.
  db.exec(
    `CREATE UNIQUE INDEX documents_schedule ON documents (schedule_id, schedule_date)
     WHERE schedule_id IS NOT NULL`
  )
  // Every write of a time entry looks for a running timer.
  db.exec(
    `CREATE INDEX time_entries_running ON time_entries (started_at)
     WHERE started_at IS NOT NULL AND ended_at IS NULL`
  )
  createTriggers(db)
  createViews(db)
}
