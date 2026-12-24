-- A version 7 books file, made by the code of that version. Never edit it: it stands for the files
-- people already have, and migrations.test.ts checks that they can still be upgraded.
CREATE TABLE images (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  data TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE organizations (
  id TEXT NOT NULL PRIMARY KEY,
  name TEXT NOT NULL,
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
  default_currency TEXT NOT NULL DEFAULT 'USD',
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE settings (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  key TEXT NOT NULL,
  value TEXT NOT NULL CHECK (json_valid(value)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  UNIQUE (organization_id, key)
) STRICT, WITHOUT ROWID;
CREATE TABLE parties (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  tax_id TEXT,
  is_client INTEGER NOT NULL DEFAULT 0 CHECK (is_client IN (0, 1)),
  is_supplier INTEGER NOT NULL DEFAULT 0 CHECK (is_supplier IN (0, 1)),
  is_contractor_1099 INTEGER NOT NULL DEFAULT 0 CHECK (is_contractor_1099 IN (0, 1)),
  currency TEXT,
  terms_days INTEGER CHECK (terms_days >= 0),
  default_tax_group_id TEXT REFERENCES tax_groups (id),
  notes TEXT,
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  CHECK (is_client = 1 OR is_supplier = 1)
) STRICT, WITHOUT ROWID;
CREATE TABLE contacts (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  party_id TEXT NOT NULL REFERENCES parties (id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  role TEXT,
  is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0, 1)),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE addresses (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  party_id TEXT NOT NULL REFERENCES parties (id),
  kind TEXT NOT NULL CHECK (kind IN ('billing', 'shipping')),
  line1 TEXT,
  line2 TEXT,
  city TEXT,
  state TEXT,
  postal_code TEXT,
  country_code TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE items (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  type TEXT NOT NULL CHECK (type IN ('service', 'product')),
  name TEXT NOT NULL,
  description TEXT,
  sku TEXT,
  barcode TEXT,
  unit_label TEXT,
  cost TEXT,
  is_taxable INTEGER NOT NULL DEFAULT 1 CHECK (is_taxable IN (0, 1)),
  tracks_stock INTEGER NOT NULL DEFAULT 0 CHECK (tracks_stock IN (0, 1)),
  reorder_level TEXT,
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE item_prices (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  item_id TEXT NOT NULL REFERENCES items (id),
  currency TEXT NOT NULL,
  unit_price TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  UNIQUE (item_id, currency)
) STRICT, WITHOUT ROWID;
CREATE TABLE tax_rates (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  rate TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'other',
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE tax_groups (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE tax_group_rates (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  tax_group_id TEXT NOT NULL REFERENCES tax_groups (id),
  tax_rate_id TEXT NOT NULL REFERENCES tax_rates (id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  UNIQUE (tax_group_id, tax_rate_id)
) STRICT, WITHOUT ROWID;
CREATE TABLE exemptions (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  party_id TEXT NOT NULL REFERENCES parties (id),
  state TEXT NOT NULL,
  certificate_number TEXT,
  expires_on TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE documents (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  type TEXT NOT NULL CHECK (type IN ('invoice', 'quote', 'credit_note', 'sales_receipt', 'purchase_order')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'issued', 'accepted', 'declined', 'closed', 'void')),
  number TEXT,
  party_id TEXT REFERENCES parties (id),
  source_document_id TEXT REFERENCES documents (id),
  issue_date TEXT,
  due_date TEXT,
  expires_on TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  exchange_rate TEXT NOT NULL DEFAULT '1',
  po_number TEXT,
  discount_type TEXT CHECK (discount_type IN ('percent', 'fixed')),
  discount_value TEXT,
  is_exempt INTEGER NOT NULL DEFAULT 0 CHECK (is_exempt IN (0, 1)),
  organization_snapshot TEXT CHECK (json_valid(organization_snapshot)),
  party_snapshot TEXT CHECK (json_valid(party_snapshot)),
  subtotal INTEGER NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_total INTEGER NOT NULL DEFAULT 0 CHECK (discount_total >= 0),
  shipping_total INTEGER NOT NULL DEFAULT 0 CHECK (shipping_total >= 0),
  taxable_total INTEGER NOT NULL DEFAULT 0 CHECK (taxable_total >= 0),
  exempt_total INTEGER NOT NULL DEFAULT 0 CHECK (exempt_total >= 0),
  nontaxable_total INTEGER NOT NULL DEFAULT 0 CHECK (nontaxable_total >= 0),
  tax_total INTEGER NOT NULL DEFAULT 0 CHECK (tax_total >= 0),
  total INTEGER NOT NULL DEFAULT 0 CHECK (total >= 0),
  notes TEXT,
  terms TEXT,
  issued_at TEXT,
  accepted_at TEXT,
  declined_at TEXT,
  closed_at TEXT,
  voided_at TEXT,
  schedule_id TEXT REFERENCES schedules (id),
  schedule_date TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  CHECK ((status = 'draft') = (number IS NULL)),
  CHECK (status NOT IN ('accepted', 'declined') OR type = 'quote'),
  CHECK (status <> 'closed' OR type = 'purchase_order'),
  CHECK ((schedule_id IS NULL) = (schedule_date IS NULL)),
  CHECK (schedule_id IS NULL OR type = 'invoice')
) STRICT, WITHOUT ROWID;
CREATE TABLE document_lines (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  document_id TEXT NOT NULL REFERENCES documents (id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'item' CHECK (kind IN ('item', 'shipping')),
  item_id TEXT REFERENCES items (id),
  name TEXT NOT NULL DEFAULT '',
  description TEXT,
  quantity TEXT,
  unit_label TEXT,
  unit_price TEXT,
  discount_type TEXT CHECK (discount_type IN ('percent', 'fixed')),
  discount_value TEXT,
  tax_group_id TEXT REFERENCES tax_groups (id),
  tax_name TEXT,
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  document_discount_amount INTEGER NOT NULL DEFAULT 0 CHECK (document_discount_amount >= 0),
  net_amount INTEGER NOT NULL DEFAULT 0 CHECK (net_amount >= 0),
  tax_amount INTEGER NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE line_taxes (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  document_line_id TEXT NOT NULL REFERENCES document_lines (id),
  tax_rate_id TEXT REFERENCES tax_rates (id),
  name TEXT NOT NULL,
  jurisdiction TEXT NOT NULL DEFAULT 'other',
  rate TEXT NOT NULL,
  taxable_amount INTEGER NOT NULL DEFAULT 0 CHECK (taxable_amount >= 0),
  exempt_amount INTEGER NOT NULL DEFAULT 0 CHECK (exempt_amount >= 0),
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  CHECK (taxable_amount = 0 OR exempt_amount = 0)
) STRICT, WITHOUT ROWID;
CREATE TABLE payments (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'refund', 'reversal')),
  party_id TEXT REFERENCES parties (id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  currency TEXT NOT NULL,
  method TEXT,
  reference TEXT,
  paid_on TEXT NOT NULL,
  reverses_payment_id TEXT REFERENCES payments (id),
  refunds_payment_id TEXT REFERENCES payments (id),
  fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
  notes TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  CHECK (kind <> 'reversal' OR reverses_payment_id IS NOT NULL),
  CHECK (refunds_payment_id IS NULL OR kind = 'refund')
) STRICT, WITHOUT ROWID;
CREATE TABLE payment_allocations (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  payment_id TEXT REFERENCES payments (id),
  credit_note_id TEXT REFERENCES documents (id),
  document_id TEXT NOT NULL REFERENCES documents (id),
  amount INTEGER NOT NULL CHECK (amount <> 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  CHECK ((payment_id IS NULL) <> (credit_note_id IS NULL))
) STRICT, WITHOUT ROWID;
CREATE TABLE number_sequences (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  document_type TEXT NOT NULL CHECK (document_type IN ('invoice', 'quote', 'credit_note', 'sales_receipt', 'purchase_order')),
  prefix TEXT NOT NULL DEFAULT '',
  next_value INTEGER NOT NULL DEFAULT 1 CHECK (next_value >= 1),
  min_digits INTEGER NOT NULL DEFAULT 4 CHECK (min_digits >= 0),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  UNIQUE (organization_id, document_type)
) STRICT, WITHOUT ROWID;
CREATE TABLE projects (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  party_id TEXT NOT NULL REFERENCES parties (id),
  name TEXT NOT NULL,
  hourly_rate TEXT,
  currency TEXT,
  notes TEXT,
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE time_entries (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  project_id TEXT NOT NULL REFERENCES projects (id),
  description TEXT,
  entry_date TEXT NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  minutes INTEGER NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  hourly_rate TEXT,
  is_billable INTEGER NOT NULL DEFAULT 1 CHECK (is_billable IN (0, 1)),
  document_line_id TEXT REFERENCES document_lines (id),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE expense_categories (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  name TEXT NOT NULL,
  schedule_c_line TEXT,
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE expenses (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  supplier_id TEXT REFERENCES parties (id),
  category_id TEXT REFERENCES expense_categories (id),
  client_id TEXT REFERENCES parties (id),
  project_id TEXT REFERENCES projects (id),
  expense_date TEXT NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0 CHECK (amount >= 0),
  currency TEXT NOT NULL DEFAULT 'USD',
  description TEXT,
  payment_method TEXT,
  miles TEXT,
  mileage_rate TEXT,
  receipt_path TEXT,
  is_billable INTEGER NOT NULL DEFAULT 0 CHECK (is_billable IN (0, 1)),
  document_line_id TEXT REFERENCES document_lines (id),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE stock_movements (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  item_id TEXT NOT NULL REFERENCES items (id),
  quantity TEXT NOT NULL CHECK (
  quantity NOT GLOB '--*' AND ltrim(quantity, '-') GLOB '[0-9]*' AND ltrim(quantity, '-') NOT GLOB '*[^0-9.]*'
  AND ltrim(quantity, '-') NOT GLOB '*.*.*' AND ltrim(quantity, '-') NOT GLOB '*.'
  AND CASE instr(ltrim(quantity, '-'), '.') WHEN 0 THEN length(ltrim(quantity, '-')) <= 9
      ELSE instr(ltrim(quantity, '-'), '.') <= 10 AND length(ltrim(quantity, '-')) - instr(ltrim(quantity, '-'), '.') <= 6 END),
  reason TEXT NOT NULL CHECK (reason IN ('sale', 'void', 'receipt', 'return', 'count', 'adjustment')),
  document_line_id TEXT REFERENCES document_lines (id),
  unit_cost TEXT CHECK (unit_cost GLOB '[0-9]*' AND unit_cost NOT GLOB '*[^0-9.]*'
    AND unit_cost NOT GLOB '*.*.*'),
  note TEXT,
  reverses_movement_id TEXT UNIQUE REFERENCES stock_movements (id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE schedules (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  party_id TEXT NOT NULL REFERENCES parties (id),
  name TEXT NOT NULL DEFAULT '',
  frequency TEXT NOT NULL CHECK (frequency IN ('weekly', 'monthly', 'quarterly', 'yearly')),
  interval_count INTEGER NOT NULL DEFAULT 1 CHECK (interval_count >= 1),
  start_date TEXT NOT NULL,
  next_date TEXT,
  end_date TEXT,
  currency TEXT NOT NULL DEFAULT 'USD',
  terms_days INTEGER CHECK (terms_days >= 0),
  po_number TEXT,
  discount_type TEXT CHECK (discount_type IN ('percent', 'fixed')),
  discount_value TEXT,
  is_exempt INTEGER NOT NULL DEFAULT 0 CHECK (is_exempt IN (0, 1)),
  notes TEXT,
  terms TEXT,
  paused_at TEXT,
  archived_at TEXT,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE schedule_lines (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  schedule_id TEXT NOT NULL REFERENCES schedules (id),
  sort_order INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'item' CHECK (kind IN ('item', 'shipping')),
  item_id TEXT REFERENCES items (id),
  name TEXT NOT NULL DEFAULT '',
  description TEXT,
  quantity TEXT,
  unit_label TEXT,
  unit_price TEXT,
  discount_type TEXT CHECK (discount_type IN ('percent', 'fixed')),
  discount_value TEXT,
  tax_group_id TEXT REFERENCES tax_groups (id),
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local'
) STRICT, WITHOUT ROWID;
CREATE TABLE events (
  id TEXT NOT NULL PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organizations (id),
  document_id TEXT,
  party_id TEXT REFERENCES parties (id),
  type TEXT NOT NULL,
  actor TEXT NOT NULL DEFAULT 'local',
  data TEXT CHECK (json_valid(data)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_by TEXT NOT NULL DEFAULT 'local',
  CHECK (document_id IS NOT NULL OR party_id IS NOT NULL)
) STRICT, WITHOUT ROWID;
CREATE TABLE changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  table_name TEXT NOT NULL,
  record_id TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('insert', 'update', 'delete')),
  revision INTEGER NOT NULL,
  actor TEXT NOT NULL,
  data TEXT CHECK (json_valid(data)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  CHECK ((operation = 'delete') = (data IS NULL))
) STRICT;
CREATE TABLE inbox (
  external_id TEXT NOT NULL PRIMARY KEY,
  type TEXT NOT NULL,
  data TEXT NOT NULL CHECK (json_valid(data)),
  received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  applied_at TEXT
) STRICT, WITHOUT ROWID;
INSERT INTO organizations (id, name, legal_name, email, phone, website, tax_id, tax_country, address_line1, address_line2, city, state, postal_code, country_code, logo_image_id, default_currency, revision, created_at, updated_at, updated_by) VALUES ('accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Acme', NULL, NULL, NULL, NULL, NULL, 'US', NULL, NULL, NULL, NULL, NULL, NULL, NULL, 'USD', 1, '2026-12-24T09:44:43.934Z', '2026-12-24T09:44:43.934Z', 'local');
INSERT INTO settings (id, organization_id, key, value, revision, created_at, updated_at, updated_by) VALUES ('9952e544-d73e-4aba-a664-6b221f7a270e', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'modules', '[]', 1, '2026-12-24T09:44:43.937Z', '2026-12-24T09:44:43.937Z', 'local');
INSERT INTO parties (id, organization_id, name, email, phone, tax_id, is_client, is_supplier, is_contractor_1099, currency, terms_days, default_tax_group_id, notes, archived_at, revision, created_at, updated_at, updated_by) VALUES ('4360270a-4612-4280-b15a-041d35a6bcc0', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Globex', 'ap@globex.test', NULL, NULL, 1, 0, 0, NULL, NULL, NULL, NULL, NULL, 1, '2026-12-24T09:44:43.937Z', '2026-12-24T09:44:43.937Z', 'local');
INSERT INTO contacts (id, organization_id, party_id, name, email, phone, role, is_primary, revision, created_at, updated_at, updated_by) VALUES ('db285e80-c210-4dd1-8886-1bd20cfaa00e', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '4360270a-4612-4280-b15a-041d35a6bcc0', 'Hank', NULL, NULL, NULL, 1, 1, '2026-12-24T09:44:43.937Z', '2026-12-24T09:44:43.937Z', 'local');
INSERT INTO addresses (id, organization_id, party_id, kind, line1, line2, city, state, postal_code, country_code, revision, created_at, updated_at, updated_by) VALUES ('e814625c-fa56-4b05-91bf-082c42a1b84a', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '4360270a-4612-4280-b15a-041d35a6bcc0', 'billing', '1 Main St', NULL, 'Austin', 'TX', NULL, NULL, 1, '2026-12-24T09:44:43.938Z', '2026-12-24T09:44:43.938Z', 'local');
INSERT INTO items (id, organization_id, type, name, description, sku, barcode, unit_label, cost, is_taxable, tracks_stock, reorder_level, archived_at, revision, created_at, updated_at, updated_by) VALUES ('130f7999-d0b1-40db-b756-555319da6a47', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'product', 'Widget', NULL, NULL, NULL, NULL, NULL, 1, 1, NULL, NULL, 1, '2026-12-24T09:44:43.938Z', '2026-12-24T09:44:43.938Z', 'local');
INSERT INTO item_prices (id, organization_id, item_id, currency, unit_price, revision, created_at, updated_at, updated_by) VALUES ('b595a19a-6b46-45b9-8f80-8262aec219da', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '130f7999-d0b1-40db-b756-555319da6a47', 'USD', '20', 1, '2026-12-24T09:44:43.938Z', '2026-12-24T09:44:43.938Z', 'local');
INSERT INTO tax_rates (id, organization_id, name, rate, jurisdiction, archived_at, revision, created_at, updated_at, updated_by) VALUES ('09a09c3d-dfc6-4fa3-a478-652f16e954ba', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'State', '6.25', 'state', NULL, 1, '2026-12-24T09:44:43.937Z', '2026-12-24T09:44:43.937Z', 'local');
INSERT INTO tax_groups (id, organization_id, name, archived_at, revision, created_at, updated_at, updated_by) VALUES ('41323c7c-7d6b-4588-ac31-023fe9ddc8ac', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Austin', NULL, 1, '2026-12-24T09:44:43.937Z', '2026-12-24T09:44:43.937Z', 'local');
INSERT INTO tax_group_rates (id, organization_id, tax_group_id, tax_rate_id, sort_order, revision, created_at, updated_at, updated_by) VALUES ('cbc50f66-bbe5-41b7-99c9-de1bd3f898a5', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '41323c7c-7d6b-4588-ac31-023fe9ddc8ac', '09a09c3d-dfc6-4fa3-a478-652f16e954ba', 0, 1, '2026-12-24T09:44:43.937Z', '2026-12-24T09:44:43.937Z', 'local');
INSERT INTO documents (id, organization_id, type, status, number, party_id, source_document_id, issue_date, due_date, expires_on, currency, exchange_rate, po_number, discount_type, discount_value, is_exempt, organization_snapshot, party_snapshot, subtotal, discount_total, shipping_total, taxable_total, exempt_total, nontaxable_total, tax_total, total, notes, terms, issued_at, accepted_at, declined_at, closed_at, voided_at, schedule_id, schedule_date, revision, created_at, updated_at, updated_by) VALUES ('invoice', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'invoice', 'issued', 'INV-0001', '4360270a-4612-4280-b15a-041d35a6bcc0', NULL, '2026-01-05', '2026-02-04', NULL, 'USD', '1', NULL, NULL, NULL, 0, '{"name":"Acme","legal_name":null,"email":null,"phone":null,"website":null,"tax_id":null,"tax_country":"US","address_line1":null,"address_line2":null,"city":null,"state":null,"postal_code":null,"country_code":null,"logo_image_id":null,"accent_color":"#2563eb","layout":"classic","paper_size":"letter"}', '{"name":"Globex","email":"ap@globex.test","phone":null,"tax_id":null,"contact":{"name":"Hank","email":null,"phone":null,"role":null},"billing_address":{"line1":"1 Main St","line2":null,"city":"Austin","state":"TX","postal_code":null,"country_code":null},"shipping_address":null,"exemptions":[]}', 7500, 0, 0, 6000, 0, 1500, 375, 7875, 'It''s due in 30 days.
Thank you.', NULL, '2026-12-24T09:44:43.944Z', NULL, NULL, NULL, NULL, NULL, NULL, 2, '2026-12-24T09:44:43.941Z', '2026-12-24T09:44:43.944Z', 'local');
INSERT INTO document_lines (id, organization_id, document_id, sort_order, kind, item_id, name, description, quantity, unit_label, unit_price, discount_type, discount_value, tax_group_id, tax_name, amount, discount_amount, document_discount_amount, net_amount, tax_amount, revision, created_at, updated_at, updated_by) VALUES ('line-1', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'invoice', 0, 'item', '130f7999-d0b1-40db-b756-555319da6a47', 'Widget', NULL, '3', NULL, '20', NULL, NULL, '41323c7c-7d6b-4588-ac31-023fe9ddc8ac', 'Austin', 6000, 0, 0, 6000, 375, 2, '2026-12-24T09:44:43.941Z', '2026-12-24T09:44:43.943Z', 'local');
INSERT INTO document_lines (id, organization_id, document_id, sort_order, kind, item_id, name, description, quantity, unit_label, unit_price, discount_type, discount_value, tax_group_id, tax_name, amount, discount_amount, document_discount_amount, net_amount, tax_amount, revision, created_at, updated_at, updated_by) VALUES ('line-2', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'invoice', 1, 'item', NULL, 'Delivery', NULL, '1', NULL, '15', NULL, NULL, NULL, NULL, 1500, 0, 0, 1500, 0, 2, '2026-12-24T09:44:43.941Z', '2026-12-24T09:44:43.943Z', 'local');
INSERT INTO line_taxes (id, organization_id, document_line_id, tax_rate_id, name, jurisdiction, rate, taxable_amount, exempt_amount, amount, revision, created_at, updated_at, updated_by) VALUES ('558273d9-a361-4781-8f84-5da983828122', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'line-1', '09a09c3d-dfc6-4fa3-a478-652f16e954ba', 'State', 'state', '6.25', 6000, 0, 375, 1, '2026-12-24T09:44:43.943Z', '2026-12-24T09:44:43.943Z', 'local');
INSERT INTO payments (id, organization_id, kind, party_id, amount, currency, method, reference, paid_on, reverses_payment_id, refunds_payment_id, fee, notes, revision, created_at, updated_at, updated_by) VALUES ('58edb0cf-34dc-4436-b41e-965d5ea11bb9', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'payment', '4360270a-4612-4280-b15a-041d35a6bcc0', 5000, 'USD', 'cash', NULL, '2026-01-10', NULL, NULL, 0, NULL, 1, '2026-12-24T09:44:43.946Z', '2026-12-24T09:44:43.946Z', 'local');
INSERT INTO payment_allocations (id, organization_id, payment_id, credit_note_id, document_id, amount, revision, created_at, updated_at, updated_by) VALUES ('5b3ac6bc-08cf-44b2-901c-88cba76e4c52', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '58edb0cf-34dc-4436-b41e-965d5ea11bb9', NULL, 'invoice', 5000, 1, '2026-12-24T09:44:43.946Z', '2026-12-24T09:44:43.946Z', 'local');
INSERT INTO number_sequences (id, organization_id, document_type, prefix, next_value, min_digits, revision, created_at, updated_at, updated_by) VALUES ('24393eaa-4b68-409b-adb3-01e8caaf2196', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'quote', 'QUO-', 1, 4, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO number_sequences (id, organization_id, document_type, prefix, next_value, min_digits, revision, created_at, updated_at, updated_by) VALUES ('3fb09138-5b43-4e9c-8c64-311fe5826619', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'purchase_order', 'PO-', 1, 4, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO number_sequences (id, organization_id, document_type, prefix, next_value, min_digits, revision, created_at, updated_at, updated_by) VALUES ('85b0b9ac-79b7-404c-a0de-61b20e13c6b6', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'credit_note', 'CN-', 1, 4, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO number_sequences (id, organization_id, document_type, prefix, next_value, min_digits, revision, created_at, updated_at, updated_by) VALUES ('a42f0c62-b748-4446-9915-d4e4e32fc6d9', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'invoice', 'INV-', 2, 4, 2, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.944Z', 'local');
INSERT INTO number_sequences (id, organization_id, document_type, prefix, next_value, min_digits, revision, created_at, updated_at, updated_by) VALUES ('f30aa1ec-4ad2-4cd7-be75-3545cb6cf317', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'sales_receipt', 'SR-', 1, 4, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('087dce50-339b-4159-89d3-dea391559016', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Other expenses', '27b', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('0c111285-c0e6-4d55-b41e-b1a657887504', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Vehicle and equipment rental', '20a', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('1c6d5101-5436-42d7-af0e-de208ae65609', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Car and truck', '9', NULL, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('1efbd6d7-f924-48c8-90c0-a8dd261e7dac', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Property rental', '20b', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('3021b2c2-7dcc-43d6-aae7-d5a2c06b3722', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Meals', '24b', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('33875975-8257-40d2-86e4-d1cddaaed8ab', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Insurance (not health)', '15', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('46eb75ff-ef2f-4800-9470-acefc4a23322', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Advertising', '8', NULL, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('4c950379-32f7-4e58-a046-417ff4fee4ce', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Taxes and licenses', '23', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('515f1c3e-d393-4ab9-a82a-27d782e606cf', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Supplies', NULL, NULL, 1, '2026-12-24T09:44:43.946Z', '2026-12-24T09:44:43.946Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('5c7d0991-0564-4ec3-a581-d91afa508ab7', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Utilities', '25', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('6e757173-f28f-4065-9f02-c168c63be0c1', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Legal and professional services', '17', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('75e4c40f-14c2-4047-9c1b-c7a1f06296fc', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Other interest', '16b', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('807727cb-2dac-4682-a011-f3ea165d2061', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Employee benefits', '14', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('900ec770-bc4c-46d5-aa78-b0da46aff9f5', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Travel', '24a', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('990538a3-be18-431f-80fe-f64ad9a43a93', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Mortgage interest', '16a', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('9f298ce5-8055-4b07-a36d-33f6d4fbd9d9', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Repairs and maintenance', '21', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('a7dedf2f-ccd6-4ef2-9bf6-c94951c9b39c', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Depreciation', '13', NULL, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('b163a622-7ef6-4381-960b-53936dad214d', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Commissions and fees', '10', NULL, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('b519428a-f572-4cb2-9b0d-c89cd10894e3', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Pension and profit-sharing', '19', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('bb4653c4-3367-428f-aea8-e635576f706d', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Wages', '26', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('d42458ce-ac53-4dea-a597-3c02d0737faa', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Supplies', '22', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('ed0e62cf-ec2c-4872-a5af-b8a59f4aa703', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Office expense', '18', NULL, 1, '2026-12-24T09:44:43.936Z', '2026-12-24T09:44:43.936Z', 'local');
INSERT INTO expense_categories (id, organization_id, name, schedule_c_line, archived_at, revision, created_at, updated_at, updated_by) VALUES ('fcbbb454-476e-4ae9-8c3b-daec71278818', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'Contract labor', '11', NULL, 1, '2026-12-24T09:44:43.935Z', '2026-12-24T09:44:43.935Z', 'local');
INSERT INTO expenses (id, organization_id, supplier_id, category_id, client_id, project_id, expense_date, amount, currency, description, payment_method, miles, mileage_rate, receipt_path, is_billable, document_line_id, revision, created_at, updated_at, updated_by) VALUES ('b0750b4f-81d9-4bae-9e37-b710d0168318', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', NULL, '515f1c3e-d393-4ab9-a82a-27d782e606cf', '4360270a-4612-4280-b15a-041d35a6bcc0', NULL, '2026-01-12', 4200, 'USD', 'Paper', 'card', NULL, NULL, NULL, 0, NULL, 1, '2026-12-24T09:44:43.947Z', '2026-12-24T09:44:43.947Z', 'local');
INSERT INTO stock_movements (id, organization_id, item_id, quantity, reason, document_line_id, unit_cost, note, reverses_movement_id, sort_order, revision, created_at, updated_at, updated_by) VALUES ('42235242-d6f6-49e5-96cc-ec4a41466172', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '130f7999-d0b1-40db-b756-555319da6a47', '-3', 'sale', 'line-1', '12', NULL, NULL, 1, 1, '2026-12-24T09:44:43.945Z', '2026-12-24T09:44:43.945Z', 'local');
INSERT INTO stock_movements (id, organization_id, item_id, quantity, reason, document_line_id, unit_cost, note, reverses_movement_id, sort_order, revision, created_at, updated_at, updated_by) VALUES ('f7b2e179-97af-4138-8ce2-5a8306f8be9d', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', '130f7999-d0b1-40db-b756-555319da6a47', '10', 'adjustment', NULL, '12', 'Opening stock', NULL, 0, 1, '2026-12-24T09:44:43.939Z', '2026-12-24T09:44:43.939Z', 'local');
INSERT INTO events (id, organization_id, document_id, party_id, type, actor, data, sort_order, revision, created_at, updated_at, updated_by) VALUES ('11e04bdb-8f92-4235-a485-b2a95118ea06', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'invoice', '4360270a-4612-4280-b15a-041d35a6bcc0', 'issued', 'local', '{"number":"INV-0001","total":7875}', 0, 1, '2026-12-24T09:44:43.945Z', '2026-12-24T09:44:43.945Z', 'local');
INSERT INTO events (id, organization_id, document_id, party_id, type, actor, data, sort_order, revision, created_at, updated_at, updated_by) VALUES ('3d07f391-8570-4321-be68-9c94fe33e471', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'invoice', '4360270a-4612-4280-b15a-041d35a6bcc0', 'payment_recorded', 'local', '{"payment_id":"58edb0cf-34dc-4436-b41e-965d5ea11bb9","amount":5000,"currency":"USD"}', 1, 1, '2026-12-24T09:44:43.946Z', '2026-12-24T09:44:43.946Z', 'local');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (1, 'organizations', 'accdd808-30cf-42a7-a97a-8ce8912e2fb8', 'insert', 1, 'local', '{"id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Acme","tax_country":"US","default_currency":"USD","created_at":"2026-12-24T09:44:43.934Z"}', '2026-12-24T09:44:43.934Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (2, 'number_sequences', 'a42f0c62-b748-4446-9915-d4e4e32fc6d9', 'insert', 1, 'local', '{"id":"a42f0c62-b748-4446-9915-d4e4e32fc6d9","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_type":"invoice","prefix":"INV-","next_value":1,"min_digits":4,"created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (3, 'number_sequences', '24393eaa-4b68-409b-adb3-01e8caaf2196', 'insert', 1, 'local', '{"id":"24393eaa-4b68-409b-adb3-01e8caaf2196","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_type":"quote","prefix":"QUO-","next_value":1,"min_digits":4,"created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (4, 'number_sequences', '85b0b9ac-79b7-404c-a0de-61b20e13c6b6', 'insert', 1, 'local', '{"id":"85b0b9ac-79b7-404c-a0de-61b20e13c6b6","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_type":"credit_note","prefix":"CN-","next_value":1,"min_digits":4,"created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (5, 'number_sequences', 'f30aa1ec-4ad2-4cd7-be75-3545cb6cf317', 'insert', 1, 'local', '{"id":"f30aa1ec-4ad2-4cd7-be75-3545cb6cf317","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_type":"sales_receipt","prefix":"SR-","next_value":1,"min_digits":4,"created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (6, 'number_sequences', '3fb09138-5b43-4e9c-8c64-311fe5826619', 'insert', 1, 'local', '{"id":"3fb09138-5b43-4e9c-8c64-311fe5826619","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_type":"purchase_order","prefix":"PO-","next_value":1,"min_digits":4,"created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (7, 'expense_categories', '46eb75ff-ef2f-4800-9470-acefc4a23322', 'insert', 1, 'local', '{"id":"46eb75ff-ef2f-4800-9470-acefc4a23322","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Advertising","schedule_c_line":"8","created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (8, 'expense_categories', '1c6d5101-5436-42d7-af0e-de208ae65609', 'insert', 1, 'local', '{"id":"1c6d5101-5436-42d7-af0e-de208ae65609","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Car and truck","schedule_c_line":"9","created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (9, 'expense_categories', 'b163a622-7ef6-4381-960b-53936dad214d', 'insert', 1, 'local', '{"id":"b163a622-7ef6-4381-960b-53936dad214d","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Commissions and fees","schedule_c_line":"10","created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (10, 'expense_categories', 'fcbbb454-476e-4ae9-8c3b-daec71278818', 'insert', 1, 'local', '{"id":"fcbbb454-476e-4ae9-8c3b-daec71278818","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Contract labor","schedule_c_line":"11","created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (11, 'expense_categories', 'a7dedf2f-ccd6-4ef2-9bf6-c94951c9b39c', 'insert', 1, 'local', '{"id":"a7dedf2f-ccd6-4ef2-9bf6-c94951c9b39c","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Depreciation","schedule_c_line":"13","created_at":"2026-12-24T09:44:43.935Z"}', '2026-12-24T09:44:43.935Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (12, 'expense_categories', '807727cb-2dac-4682-a011-f3ea165d2061', 'insert', 1, 'local', '{"id":"807727cb-2dac-4682-a011-f3ea165d2061","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Employee benefits","schedule_c_line":"14","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (13, 'expense_categories', '33875975-8257-40d2-86e4-d1cddaaed8ab', 'insert', 1, 'local', '{"id":"33875975-8257-40d2-86e4-d1cddaaed8ab","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Insurance (not health)","schedule_c_line":"15","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (14, 'expense_categories', '990538a3-be18-431f-80fe-f64ad9a43a93', 'insert', 1, 'local', '{"id":"990538a3-be18-431f-80fe-f64ad9a43a93","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Mortgage interest","schedule_c_line":"16a","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (15, 'expense_categories', '75e4c40f-14c2-4047-9c1b-c7a1f06296fc', 'insert', 1, 'local', '{"id":"75e4c40f-14c2-4047-9c1b-c7a1f06296fc","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Other interest","schedule_c_line":"16b","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (16, 'expense_categories', '6e757173-f28f-4065-9f02-c168c63be0c1', 'insert', 1, 'local', '{"id":"6e757173-f28f-4065-9f02-c168c63be0c1","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Legal and professional services","schedule_c_line":"17","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (17, 'expense_categories', 'ed0e62cf-ec2c-4872-a5af-b8a59f4aa703', 'insert', 1, 'local', '{"id":"ed0e62cf-ec2c-4872-a5af-b8a59f4aa703","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Office expense","schedule_c_line":"18","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (18, 'expense_categories', 'b519428a-f572-4cb2-9b0d-c89cd10894e3', 'insert', 1, 'local', '{"id":"b519428a-f572-4cb2-9b0d-c89cd10894e3","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Pension and profit-sharing","schedule_c_line":"19","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (19, 'expense_categories', '0c111285-c0e6-4d55-b41e-b1a657887504', 'insert', 1, 'local', '{"id":"0c111285-c0e6-4d55-b41e-b1a657887504","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Vehicle and equipment rental","schedule_c_line":"20a","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (20, 'expense_categories', '1efbd6d7-f924-48c8-90c0-a8dd261e7dac', 'insert', 1, 'local', '{"id":"1efbd6d7-f924-48c8-90c0-a8dd261e7dac","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Property rental","schedule_c_line":"20b","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (21, 'expense_categories', '9f298ce5-8055-4b07-a36d-33f6d4fbd9d9', 'insert', 1, 'local', '{"id":"9f298ce5-8055-4b07-a36d-33f6d4fbd9d9","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Repairs and maintenance","schedule_c_line":"21","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (22, 'expense_categories', 'd42458ce-ac53-4dea-a597-3c02d0737faa', 'insert', 1, 'local', '{"id":"d42458ce-ac53-4dea-a597-3c02d0737faa","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Supplies","schedule_c_line":"22","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (23, 'expense_categories', '4c950379-32f7-4e58-a046-417ff4fee4ce', 'insert', 1, 'local', '{"id":"4c950379-32f7-4e58-a046-417ff4fee4ce","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Taxes and licenses","schedule_c_line":"23","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (24, 'expense_categories', '900ec770-bc4c-46d5-aa78-b0da46aff9f5', 'insert', 1, 'local', '{"id":"900ec770-bc4c-46d5-aa78-b0da46aff9f5","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Travel","schedule_c_line":"24a","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (25, 'expense_categories', '3021b2c2-7dcc-43d6-aae7-d5a2c06b3722', 'insert', 1, 'local', '{"id":"3021b2c2-7dcc-43d6-aae7-d5a2c06b3722","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Meals","schedule_c_line":"24b","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (26, 'expense_categories', '5c7d0991-0564-4ec3-a581-d91afa508ab7', 'insert', 1, 'local', '{"id":"5c7d0991-0564-4ec3-a581-d91afa508ab7","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Utilities","schedule_c_line":"25","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (27, 'expense_categories', 'bb4653c4-3367-428f-aea8-e635576f706d', 'insert', 1, 'local', '{"id":"bb4653c4-3367-428f-aea8-e635576f706d","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Wages","schedule_c_line":"26","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (28, 'expense_categories', '087dce50-339b-4159-89d3-dea391559016', 'insert', 1, 'local', '{"id":"087dce50-339b-4159-89d3-dea391559016","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Other expenses","schedule_c_line":"27b","created_at":"2026-12-24T09:44:43.936Z"}', '2026-12-24T09:44:43.936Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (29, 'settings', '9952e544-d73e-4aba-a664-6b221f7a270e', 'insert', 1, 'local', '{"id":"9952e544-d73e-4aba-a664-6b221f7a270e","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","key":"modules","value":"[]","created_at":"2026-12-24T09:44:43.937Z"}', '2026-12-24T09:44:43.937Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (30, 'tax_rates', '09a09c3d-dfc6-4fa3-a478-652f16e954ba', 'insert', 1, 'local', '{"id":"09a09c3d-dfc6-4fa3-a478-652f16e954ba","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"State","rate":"6.25","jurisdiction":"state","created_at":"2026-12-24T09:44:43.937Z"}', '2026-12-24T09:44:43.937Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (31, 'tax_groups', '41323c7c-7d6b-4588-ac31-023fe9ddc8ac', 'insert', 1, 'local', '{"id":"41323c7c-7d6b-4588-ac31-023fe9ddc8ac","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Austin","created_at":"2026-12-24T09:44:43.937Z"}', '2026-12-24T09:44:43.937Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (32, 'tax_group_rates', 'cbc50f66-bbe5-41b7-99c9-de1bd3f898a5', 'insert', 1, 'local', '{"id":"cbc50f66-bbe5-41b7-99c9-de1bd3f898a5","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","tax_group_id":"41323c7c-7d6b-4588-ac31-023fe9ddc8ac","tax_rate_id":"09a09c3d-dfc6-4fa3-a478-652f16e954ba","sort_order":0,"created_at":"2026-12-24T09:44:43.937Z"}', '2026-12-24T09:44:43.937Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (33, 'parties', '4360270a-4612-4280-b15a-041d35a6bcc0', 'insert', 1, 'local', '{"id":"4360270a-4612-4280-b15a-041d35a6bcc0","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Globex","email":"ap@globex.test","is_client":1,"is_supplier":0,"is_contractor_1099":0,"created_at":"2026-12-24T09:44:43.937Z"}', '2026-12-24T09:44:43.937Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (34, 'contacts', 'db285e80-c210-4dd1-8886-1bd20cfaa00e', 'insert', 1, 'local', '{"id":"db285e80-c210-4dd1-8886-1bd20cfaa00e","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","party_id":"4360270a-4612-4280-b15a-041d35a6bcc0","name":"Hank","is_primary":1,"created_at":"2026-12-24T09:44:43.937Z"}', '2026-12-24T09:44:43.937Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (35, 'addresses', 'e814625c-fa56-4b05-91bf-082c42a1b84a', 'insert', 1, 'local', '{"id":"e814625c-fa56-4b05-91bf-082c42a1b84a","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","party_id":"4360270a-4612-4280-b15a-041d35a6bcc0","kind":"billing","line1":"1 Main St","city":"Austin","state":"TX","created_at":"2026-12-24T09:44:43.938Z"}', '2026-12-24T09:44:43.938Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (36, 'items', '130f7999-d0b1-40db-b756-555319da6a47', 'insert', 1, 'local', '{"id":"130f7999-d0b1-40db-b756-555319da6a47","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","type":"product","name":"Widget","is_taxable":1,"tracks_stock":1,"created_at":"2026-12-24T09:44:43.938Z"}', '2026-12-24T09:44:43.938Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (37, 'item_prices', 'b595a19a-6b46-45b9-8f80-8262aec219da', 'insert', 1, 'local', '{"id":"b595a19a-6b46-45b9-8f80-8262aec219da","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","item_id":"130f7999-d0b1-40db-b756-555319da6a47","currency":"USD","unit_price":"20","created_at":"2026-12-24T09:44:43.938Z"}', '2026-12-24T09:44:43.938Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (38, 'stock_movements', 'f7b2e179-97af-4138-8ce2-5a8306f8be9d', 'insert', 1, 'local', '{"id":"f7b2e179-97af-4138-8ce2-5a8306f8be9d","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","item_id":"130f7999-d0b1-40db-b756-555319da6a47","quantity":"10","reason":"adjustment","unit_cost":"12","note":"Opening stock","sort_order":0,"created_at":"2026-12-24T09:44:43.939Z"}', '2026-12-24T09:44:43.939Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (39, 'documents', 'invoice', 'insert', 1, 'local', '{"id":"invoice","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","type":"invoice","status":"draft","party_id":"4360270a-4612-4280-b15a-041d35a6bcc0","issue_date":"2026-01-05","due_date":"2026-02-04","currency":"USD","exchange_rate":"1","is_exempt":0,"subtotal":7500,"discount_total":0,"shipping_total":0,"taxable_total":6000,"exempt_total":0,"nontaxable_total":1500,"tax_total":375,"total":7875,"notes":"It''s due in 30 days.\nThank you.","created_at":"2026-12-24T09:44:43.941Z"}', '2026-12-24T09:44:43.941Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (40, 'document_lines', 'line-1', 'insert', 1, 'local', '{"id":"line-1","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_id":"invoice","sort_order":0,"kind":"item","item_id":"130f7999-d0b1-40db-b756-555319da6a47","name":"Widget","quantity":"3","unit_price":"20","tax_group_id":"41323c7c-7d6b-4588-ac31-023fe9ddc8ac","amount":6000,"discount_amount":0,"document_discount_amount":0,"net_amount":0,"tax_amount":0,"created_at":"2026-12-24T09:44:43.941Z"}', '2026-12-24T09:44:43.941Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (41, 'document_lines', 'line-2', 'insert', 1, 'local', '{"id":"line-2","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_id":"invoice","sort_order":1,"kind":"item","name":"Delivery","quantity":"1","unit_price":"15","amount":1500,"discount_amount":0,"document_discount_amount":0,"net_amount":0,"tax_amount":0,"created_at":"2026-12-24T09:44:43.941Z"}', '2026-12-24T09:44:43.941Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (42, 'document_lines', 'line-1', 'update', 2, 'local', '{"tax_name":"Austin","net_amount":6000,"tax_amount":375}', '2026-12-24T09:44:43.943Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (43, 'line_taxes', '558273d9-a361-4781-8f84-5da983828122', 'insert', 1, 'local', '{"id":"558273d9-a361-4781-8f84-5da983828122","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_line_id":"line-1","tax_rate_id":"09a09c3d-dfc6-4fa3-a478-652f16e954ba","name":"State","jurisdiction":"state","rate":"6.25","taxable_amount":6000,"exempt_amount":0,"amount":375,"created_at":"2026-12-24T09:44:43.943Z"}', '2026-12-24T09:44:43.943Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (44, 'document_lines', 'line-2', 'update', 2, 'local', '{"net_amount":1500}', '2026-12-24T09:44:43.943Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (45, 'documents', 'invoice', 'update', 2, 'local', '{"status":"issued","number":"INV-0001","organization_snapshot":"{\"name\":\"Acme\",\"legal_name\":null,\"email\":null,\"phone\":null,\"website\":null,\"tax_id\":null,\"tax_country\":\"US\",\"address_line1\":null,\"address_line2\":null,\"city\":null,\"state\":null,\"postal_code\":null,\"country_code\":null,\"logo_image_id\":null,\"accent_color\":\"#2563eb\",\"layout\":\"classic\",\"paper_size\":\"letter\"}","party_snapshot":"{\"name\":\"Globex\",\"email\":\"ap@globex.test\",\"phone\":null,\"tax_id\":null,\"contact\":{\"name\":\"Hank\",\"email\":null,\"phone\":null,\"role\":null},\"billing_address\":{\"line1\":\"1 Main St\",\"line2\":null,\"city\":\"Austin\",\"state\":\"TX\",\"postal_code\":null,\"country_code\":null},\"shipping_address\":null,\"exemptions\":[]}","issued_at":"2026-12-24T09:44:43.944Z"}', '2026-12-24T09:44:43.944Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (46, 'number_sequences', 'a42f0c62-b748-4446-9915-d4e4e32fc6d9', 'update', 2, 'local', '{"next_value":2}', '2026-12-24T09:44:43.944Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (47, 'stock_movements', '42235242-d6f6-49e5-96cc-ec4a41466172', 'insert', 1, 'local', '{"id":"42235242-d6f6-49e5-96cc-ec4a41466172","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","item_id":"130f7999-d0b1-40db-b756-555319da6a47","quantity":"-3","reason":"sale","document_line_id":"line-1","unit_cost":"12","sort_order":1,"created_at":"2026-12-24T09:44:43.945Z"}', '2026-12-24T09:44:43.945Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (48, 'events', '11e04bdb-8f92-4235-a485-b2a95118ea06', 'insert', 1, 'local', '{"id":"11e04bdb-8f92-4235-a485-b2a95118ea06","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_id":"invoice","party_id":"4360270a-4612-4280-b15a-041d35a6bcc0","type":"issued","actor":"local","data":"{\"number\":\"INV-0001\",\"total\":7875}","sort_order":0,"created_at":"2026-12-24T09:44:43.945Z"}', '2026-12-24T09:44:43.945Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (49, 'payments', '58edb0cf-34dc-4436-b41e-965d5ea11bb9', 'insert', 1, 'local', '{"id":"58edb0cf-34dc-4436-b41e-965d5ea11bb9","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","kind":"payment","party_id":"4360270a-4612-4280-b15a-041d35a6bcc0","amount":5000,"currency":"USD","method":"cash","paid_on":"2026-01-10","fee":0,"created_at":"2026-12-24T09:44:43.946Z"}', '2026-12-24T09:44:43.946Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (50, 'payment_allocations', '5b3ac6bc-08cf-44b2-901c-88cba76e4c52', 'insert', 1, 'local', '{"id":"5b3ac6bc-08cf-44b2-901c-88cba76e4c52","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","payment_id":"58edb0cf-34dc-4436-b41e-965d5ea11bb9","document_id":"invoice","amount":5000,"created_at":"2026-12-24T09:44:43.946Z"}', '2026-12-24T09:44:43.946Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (51, 'events', '3d07f391-8570-4321-be68-9c94fe33e471', 'insert', 1, 'local', '{"id":"3d07f391-8570-4321-be68-9c94fe33e471","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","document_id":"invoice","party_id":"4360270a-4612-4280-b15a-041d35a6bcc0","type":"payment_recorded","actor":"local","data":"{\"payment_id\":\"58edb0cf-34dc-4436-b41e-965d5ea11bb9\",\"amount\":5000,\"currency\":\"USD\"}","sort_order":1,"created_at":"2026-12-24T09:44:43.946Z"}', '2026-12-24T09:44:43.946Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (52, 'expense_categories', '515f1c3e-d393-4ab9-a82a-27d782e606cf', 'insert', 1, 'local', '{"id":"515f1c3e-d393-4ab9-a82a-27d782e606cf","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","name":"Supplies","created_at":"2026-12-24T09:44:43.946Z"}', '2026-12-24T09:44:43.946Z');
INSERT INTO changes (seq, table_name, record_id, operation, revision, actor, data, created_at) VALUES (53, 'expenses', 'b0750b4f-81d9-4bae-9e37-b710d0168318', 'insert', 1, 'local', '{"id":"b0750b4f-81d9-4bae-9e37-b710d0168318","organization_id":"accdd808-30cf-42a7-a97a-8ce8912e2fb8","category_id":"515f1c3e-d393-4ab9-a82a-27d782e606cf","client_id":"4360270a-4612-4280-b15a-041d35a6bcc0","expense_date":"2026-01-12","amount":4200,"currency":"USD","description":"Paper","payment_method":"card","is_billable":0,"created_at":"2026-12-24T09:44:43.947Z"}', '2026-12-24T09:44:43.947Z');
CREATE INDEX contacts_by_party_id ON contacts (party_id);
CREATE INDEX addresses_by_party_id ON addresses (party_id);
CREATE INDEX exemptions_by_party_id ON exemptions (party_id);
CREATE INDEX documents_by_organization_id_type_status ON documents (organization_id, type, status);
CREATE INDEX documents_by_party_id ON documents (party_id);
CREATE INDEX documents_by_source_document_id ON documents (source_document_id);
CREATE INDEX document_lines_by_document_id ON document_lines (document_id);
CREATE INDEX line_taxes_by_document_line_id ON line_taxes (document_line_id);
CREATE INDEX payments_by_party_id ON payments (party_id);
CREATE INDEX payments_by_reverses_payment_id ON payments (reverses_payment_id);
CREATE INDEX payments_by_refunds_payment_id ON payments (refunds_payment_id);
CREATE INDEX payment_allocations_by_payment_id ON payment_allocations (payment_id);
CREATE INDEX payment_allocations_by_credit_note_id ON payment_allocations (credit_note_id);
CREATE INDEX payment_allocations_by_document_id ON payment_allocations (document_id);
CREATE INDEX projects_by_party_id ON projects (party_id);
CREATE INDEX time_entries_by_project_id ON time_entries (project_id);
CREATE INDEX time_entries_by_document_line_id ON time_entries (document_line_id);
CREATE INDEX time_entries_by_entry_date ON time_entries (entry_date);
CREATE INDEX expenses_by_document_line_id ON expenses (document_line_id);
CREATE INDEX expenses_by_expense_date ON expenses (expense_date);
CREATE INDEX expenses_by_client_id ON expenses (client_id);
CREATE INDEX expenses_by_project_id ON expenses (project_id);
CREATE INDEX stock_movements_by_item_id_sort_order ON stock_movements (item_id, sort_order);
CREATE INDEX stock_movements_by_document_line_id ON stock_movements (document_line_id);
CREATE INDEX schedule_lines_by_schedule_id ON schedule_lines (schedule_id);
CREATE INDEX events_by_document_id ON events (document_id);
CREATE INDEX events_by_party_id ON events (party_id);
CREATE UNIQUE INDEX documents_number ON documents (organization_id, type, number)
     WHERE number IS NOT NULL;
CREATE UNIQUE INDEX documents_schedule ON documents (schedule_id, schedule_date)
     WHERE schedule_id IS NOT NULL;
CREATE INDEX time_entries_running ON time_entries (started_at)
     WHERE started_at IS NOT NULL AND ended_at IS NULL;
CREATE TRIGGER addresses_history_insert AFTER INSERT ON addresses BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('addresses', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'kind', NEW."kind", 'line1', NEW."line1", 'line2', NEW."line2", 'city', NEW."city", 'state', NEW."state", 'postal_code', NEW."postal_code", 'country_code', NEW."country_code", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."kind" IS NULL THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."line1" IS NULL THEN '$.line1' ELSE '$._' END, CASE WHEN NEW."line2" IS NULL THEN '$.line2' ELSE '$._' END, CASE WHEN NEW."city" IS NULL THEN '$.city' ELSE '$._' END, CASE WHEN NEW."state" IS NULL THEN '$.state' ELSE '$._' END, CASE WHEN NEW."postal_code" IS NULL THEN '$.postal_code' ELSE '$._' END, CASE WHEN NEW."country_code" IS NULL THEN '$.country_code' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER addresses_history_update AFTER UPDATE ON addresses BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('addresses', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'kind', NEW."kind", 'line1', NEW."line1", 'line2', NEW."line2", 'city', NEW."city", 'state', NEW."state", 'postal_code', NEW."postal_code", 'country_code', NEW."country_code", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."kind" IS OLD."kind" THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."line1" IS OLD."line1" THEN '$.line1' ELSE '$._' END, CASE WHEN NEW."line2" IS OLD."line2" THEN '$.line2' ELSE '$._' END, CASE WHEN NEW."city" IS OLD."city" THEN '$.city' ELSE '$._' END, CASE WHEN NEW."state" IS OLD."state" THEN '$.state' ELSE '$._' END, CASE WHEN NEW."postal_code" IS OLD."postal_code" THEN '$.postal_code' ELSE '$._' END, CASE WHEN NEW."country_code" IS OLD."country_code" THEN '$.country_code' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER addresses_history_delete AFTER DELETE ON addresses BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('addresses', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER addresses_insert_existing BEFORE INSERT ON addresses WHEN EXISTS (SELECT 1 FROM addresses WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'addresses: a row with this id already exists'); END;
CREATE TRIGGER addresses_update_id BEFORE UPDATE ON addresses WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'addresses: an id can''t change'); END;
CREATE TRIGGER addresses_revision BEFORE UPDATE ON addresses WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'addresses: an update must add 1 to revision'); END;
CREATE TRIGGER contacts_history_insert AFTER INSERT ON contacts BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('contacts', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'name', NEW."name", 'email', NEW."email", 'phone', NEW."phone", 'role', NEW."role", 'is_primary', NEW."is_primary", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."email" IS NULL THEN '$.email' ELSE '$._' END, CASE WHEN NEW."phone" IS NULL THEN '$.phone' ELSE '$._' END, CASE WHEN NEW."role" IS NULL THEN '$.role' ELSE '$._' END, CASE WHEN NEW."is_primary" IS NULL THEN '$.is_primary' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER contacts_history_update AFTER UPDATE ON contacts BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('contacts', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'name', NEW."name", 'email', NEW."email", 'phone', NEW."phone", 'role', NEW."role", 'is_primary', NEW."is_primary", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."email" IS OLD."email" THEN '$.email' ELSE '$._' END, CASE WHEN NEW."phone" IS OLD."phone" THEN '$.phone' ELSE '$._' END, CASE WHEN NEW."role" IS OLD."role" THEN '$.role' ELSE '$._' END, CASE WHEN NEW."is_primary" IS OLD."is_primary" THEN '$.is_primary' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER contacts_history_delete AFTER DELETE ON contacts BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('contacts', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER contacts_insert_existing BEFORE INSERT ON contacts WHEN EXISTS (SELECT 1 FROM contacts WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'contacts: a row with this id already exists'); END;
CREATE TRIGGER contacts_update_id BEFORE UPDATE ON contacts WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'contacts: an id can''t change'); END;
CREATE TRIGGER contacts_revision BEFORE UPDATE ON contacts WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'contacts: an update must add 1 to revision'); END;
CREATE TRIGGER document_lines_history_insert AFTER INSERT ON document_lines BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('document_lines', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_id', NEW."document_id", 'sort_order', NEW."sort_order", 'kind', NEW."kind", 'item_id', NEW."item_id", 'name', NEW."name", 'description', NEW."description", 'quantity', NEW."quantity", 'unit_label', NEW."unit_label", 'unit_price', NEW."unit_price", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'tax_group_id', NEW."tax_group_id", 'tax_name', NEW."tax_name", 'amount', NEW."amount", 'discount_amount', NEW."discount_amount", 'document_discount_amount', NEW."document_discount_amount", 'net_amount', NEW."net_amount", 'tax_amount', NEW."tax_amount", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_id" IS NULL THEN '$.document_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS NULL THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."kind" IS NULL THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."item_id" IS NULL THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."description" IS NULL THEN '$.description' ELSE '$._' END, CASE WHEN NEW."quantity" IS NULL THEN '$.quantity' ELSE '$._' END, CASE WHEN NEW."unit_label" IS NULL THEN '$.unit_label' ELSE '$._' END, CASE WHEN NEW."unit_price" IS NULL THEN '$.unit_price' ELSE '$._' END, CASE WHEN NEW."discount_type" IS NULL THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS NULL THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."tax_group_id" IS NULL THEN '$.tax_group_id' ELSE '$._' END, CASE WHEN NEW."tax_name" IS NULL THEN '$.tax_name' ELSE '$._' END, CASE WHEN NEW."amount" IS NULL THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."discount_amount" IS NULL THEN '$.discount_amount' ELSE '$._' END, CASE WHEN NEW."document_discount_amount" IS NULL THEN '$.document_discount_amount' ELSE '$._' END, CASE WHEN NEW."net_amount" IS NULL THEN '$.net_amount' ELSE '$._' END, CASE WHEN NEW."tax_amount" IS NULL THEN '$.tax_amount' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER document_lines_history_update AFTER UPDATE ON document_lines BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('document_lines', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_id', NEW."document_id", 'sort_order', NEW."sort_order", 'kind', NEW."kind", 'item_id', NEW."item_id", 'name', NEW."name", 'description', NEW."description", 'quantity', NEW."quantity", 'unit_label', NEW."unit_label", 'unit_price', NEW."unit_price", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'tax_group_id', NEW."tax_group_id", 'tax_name', NEW."tax_name", 'amount', NEW."amount", 'discount_amount', NEW."discount_amount", 'document_discount_amount', NEW."document_discount_amount", 'net_amount', NEW."net_amount", 'tax_amount', NEW."tax_amount", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_id" IS OLD."document_id" THEN '$.document_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS OLD."sort_order" THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."kind" IS OLD."kind" THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."item_id" IS OLD."item_id" THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."description" IS OLD."description" THEN '$.description' ELSE '$._' END, CASE WHEN NEW."quantity" IS OLD."quantity" THEN '$.quantity' ELSE '$._' END, CASE WHEN NEW."unit_label" IS OLD."unit_label" THEN '$.unit_label' ELSE '$._' END, CASE WHEN NEW."unit_price" IS OLD."unit_price" THEN '$.unit_price' ELSE '$._' END, CASE WHEN NEW."discount_type" IS OLD."discount_type" THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS OLD."discount_value" THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."tax_group_id" IS OLD."tax_group_id" THEN '$.tax_group_id' ELSE '$._' END, CASE WHEN NEW."tax_name" IS OLD."tax_name" THEN '$.tax_name' ELSE '$._' END, CASE WHEN NEW."amount" IS OLD."amount" THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."discount_amount" IS OLD."discount_amount" THEN '$.discount_amount' ELSE '$._' END, CASE WHEN NEW."document_discount_amount" IS OLD."document_discount_amount" THEN '$.document_discount_amount' ELSE '$._' END, CASE WHEN NEW."net_amount" IS OLD."net_amount" THEN '$.net_amount' ELSE '$._' END, CASE WHEN NEW."tax_amount" IS OLD."tax_amount" THEN '$.tax_amount' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER document_lines_history_delete AFTER DELETE ON document_lines BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('document_lines', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER document_lines_insert_existing BEFORE INSERT ON document_lines WHEN EXISTS (SELECT 1 FROM document_lines WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'document_lines: a row with this id already exists'); END;
CREATE TRIGGER document_lines_update_id BEFORE UPDATE ON document_lines WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'document_lines: an id can''t change'); END;
CREATE TRIGGER document_lines_revision BEFORE UPDATE ON document_lines WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'document_lines: an update must add 1 to revision'); END;
CREATE TRIGGER documents_history_insert AFTER INSERT ON documents BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('documents', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'type', NEW."type", 'status', NEW."status", 'number', NEW."number", 'party_id', NEW."party_id", 'source_document_id', NEW."source_document_id", 'issue_date', NEW."issue_date", 'due_date', NEW."due_date", 'expires_on', NEW."expires_on", 'currency', NEW."currency", 'exchange_rate', NEW."exchange_rate", 'po_number', NEW."po_number", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'is_exempt', NEW."is_exempt", 'organization_snapshot', NEW."organization_snapshot", 'party_snapshot', NEW."party_snapshot", 'subtotal', NEW."subtotal", 'discount_total', NEW."discount_total", 'shipping_total', NEW."shipping_total", 'taxable_total', NEW."taxable_total", 'exempt_total', NEW."exempt_total", 'nontaxable_total', NEW."nontaxable_total", 'tax_total', NEW."tax_total", 'total', NEW."total", 'notes', NEW."notes", 'terms', NEW."terms", 'issued_at', NEW."issued_at", 'accepted_at', NEW."accepted_at", 'declined_at', NEW."declined_at", 'closed_at', NEW."closed_at", 'voided_at', NEW."voided_at", 'schedule_id', NEW."schedule_id", 'schedule_date', NEW."schedule_date", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."type" IS NULL THEN '$.type' ELSE '$._' END, CASE WHEN NEW."status" IS NULL THEN '$.status' ELSE '$._' END, CASE WHEN NEW."number" IS NULL THEN '$.number' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."source_document_id" IS NULL THEN '$.source_document_id' ELSE '$._' END, CASE WHEN NEW."issue_date" IS NULL THEN '$.issue_date' ELSE '$._' END, CASE WHEN NEW."due_date" IS NULL THEN '$.due_date' ELSE '$._' END, CASE WHEN NEW."expires_on" IS NULL THEN '$.expires_on' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."exchange_rate" IS NULL THEN '$.exchange_rate' ELSE '$._' END, CASE WHEN NEW."po_number" IS NULL THEN '$.po_number' ELSE '$._' END, CASE WHEN NEW."discount_type" IS NULL THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS NULL THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."is_exempt" IS NULL THEN '$.is_exempt' ELSE '$._' END, CASE WHEN NEW."organization_snapshot" IS NULL THEN '$.organization_snapshot' ELSE '$._' END, CASE WHEN NEW."party_snapshot" IS NULL THEN '$.party_snapshot' ELSE '$._' END, CASE WHEN NEW."subtotal" IS NULL THEN '$.subtotal' ELSE '$._' END, CASE WHEN NEW."discount_total" IS NULL THEN '$.discount_total' ELSE '$._' END, CASE WHEN NEW."shipping_total" IS NULL THEN '$.shipping_total' ELSE '$._' END, CASE WHEN NEW."taxable_total" IS NULL THEN '$.taxable_total' ELSE '$._' END, CASE WHEN NEW."exempt_total" IS NULL THEN '$.exempt_total' ELSE '$._' END, CASE WHEN NEW."nontaxable_total" IS NULL THEN '$.nontaxable_total' ELSE '$._' END, CASE WHEN NEW."tax_total" IS NULL THEN '$.tax_total' ELSE '$._' END, CASE WHEN NEW."total" IS NULL THEN '$.total' ELSE '$._' END, CASE WHEN NEW."notes" IS NULL THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."terms" IS NULL THEN '$.terms' ELSE '$._' END, CASE WHEN NEW."issued_at" IS NULL THEN '$.issued_at' ELSE '$._' END, CASE WHEN NEW."accepted_at" IS NULL THEN '$.accepted_at' ELSE '$._' END, CASE WHEN NEW."declined_at" IS NULL THEN '$.declined_at' ELSE '$._' END, CASE WHEN NEW."closed_at" IS NULL THEN '$.closed_at' ELSE '$._' END, CASE WHEN NEW."voided_at" IS NULL THEN '$.voided_at' ELSE '$._' END, CASE WHEN NEW."schedule_id" IS NULL THEN '$.schedule_id' ELSE '$._' END, CASE WHEN NEW."schedule_date" IS NULL THEN '$.schedule_date' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER documents_history_update AFTER UPDATE ON documents BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('documents', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'type', NEW."type", 'status', NEW."status", 'number', NEW."number", 'party_id', NEW."party_id", 'source_document_id', NEW."source_document_id", 'issue_date', NEW."issue_date", 'due_date', NEW."due_date", 'expires_on', NEW."expires_on", 'currency', NEW."currency", 'exchange_rate', NEW."exchange_rate", 'po_number', NEW."po_number", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'is_exempt', NEW."is_exempt", 'organization_snapshot', NEW."organization_snapshot", 'party_snapshot', NEW."party_snapshot", 'subtotal', NEW."subtotal", 'discount_total', NEW."discount_total", 'shipping_total', NEW."shipping_total", 'taxable_total', NEW."taxable_total", 'exempt_total', NEW."exempt_total", 'nontaxable_total', NEW."nontaxable_total", 'tax_total', NEW."tax_total", 'total', NEW."total", 'notes', NEW."notes", 'terms', NEW."terms", 'issued_at', NEW."issued_at", 'accepted_at', NEW."accepted_at", 'declined_at', NEW."declined_at", 'closed_at', NEW."closed_at", 'voided_at', NEW."voided_at", 'schedule_id', NEW."schedule_id", 'schedule_date', NEW."schedule_date", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."type" IS OLD."type" THEN '$.type' ELSE '$._' END, CASE WHEN NEW."status" IS OLD."status" THEN '$.status' ELSE '$._' END, CASE WHEN NEW."number" IS OLD."number" THEN '$.number' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."source_document_id" IS OLD."source_document_id" THEN '$.source_document_id' ELSE '$._' END, CASE WHEN NEW."issue_date" IS OLD."issue_date" THEN '$.issue_date' ELSE '$._' END, CASE WHEN NEW."due_date" IS OLD."due_date" THEN '$.due_date' ELSE '$._' END, CASE WHEN NEW."expires_on" IS OLD."expires_on" THEN '$.expires_on' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."exchange_rate" IS OLD."exchange_rate" THEN '$.exchange_rate' ELSE '$._' END, CASE WHEN NEW."po_number" IS OLD."po_number" THEN '$.po_number' ELSE '$._' END, CASE WHEN NEW."discount_type" IS OLD."discount_type" THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS OLD."discount_value" THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."is_exempt" IS OLD."is_exempt" THEN '$.is_exempt' ELSE '$._' END, CASE WHEN NEW."organization_snapshot" IS OLD."organization_snapshot" THEN '$.organization_snapshot' ELSE '$._' END, CASE WHEN NEW."party_snapshot" IS OLD."party_snapshot" THEN '$.party_snapshot' ELSE '$._' END, CASE WHEN NEW."subtotal" IS OLD."subtotal" THEN '$.subtotal' ELSE '$._' END, CASE WHEN NEW."discount_total" IS OLD."discount_total" THEN '$.discount_total' ELSE '$._' END, CASE WHEN NEW."shipping_total" IS OLD."shipping_total" THEN '$.shipping_total' ELSE '$._' END, CASE WHEN NEW."taxable_total" IS OLD."taxable_total" THEN '$.taxable_total' ELSE '$._' END, CASE WHEN NEW."exempt_total" IS OLD."exempt_total" THEN '$.exempt_total' ELSE '$._' END, CASE WHEN NEW."nontaxable_total" IS OLD."nontaxable_total" THEN '$.nontaxable_total' ELSE '$._' END, CASE WHEN NEW."tax_total" IS OLD."tax_total" THEN '$.tax_total' ELSE '$._' END, CASE WHEN NEW."total" IS OLD."total" THEN '$.total' ELSE '$._' END, CASE WHEN NEW."notes" IS OLD."notes" THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."terms" IS OLD."terms" THEN '$.terms' ELSE '$._' END, CASE WHEN NEW."issued_at" IS OLD."issued_at" THEN '$.issued_at' ELSE '$._' END, CASE WHEN NEW."accepted_at" IS OLD."accepted_at" THEN '$.accepted_at' ELSE '$._' END, CASE WHEN NEW."declined_at" IS OLD."declined_at" THEN '$.declined_at' ELSE '$._' END, CASE WHEN NEW."closed_at" IS OLD."closed_at" THEN '$.closed_at' ELSE '$._' END, CASE WHEN NEW."voided_at" IS OLD."voided_at" THEN '$.voided_at' ELSE '$._' END, CASE WHEN NEW."schedule_id" IS OLD."schedule_id" THEN '$.schedule_id' ELSE '$._' END, CASE WHEN NEW."schedule_date" IS OLD."schedule_date" THEN '$.schedule_date' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER documents_history_delete AFTER DELETE ON documents BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('documents', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER documents_insert_existing BEFORE INSERT ON documents WHEN EXISTS (SELECT 1 FROM documents WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'documents: a row with this id already exists'); END;
CREATE TRIGGER documents_update_id BEFORE UPDATE ON documents WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'documents: an id can''t change'); END;
CREATE TRIGGER documents_unique_0_insert BEFORE INSERT ON documents WHEN EXISTS (SELECT 1 FROM documents WHERE "schedule_id" = NEW."schedule_id" AND "schedule_date" = NEW."schedule_date" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: documents (schedule_id, schedule_date)'); END;
CREATE TRIGGER documents_unique_0_update BEFORE UPDATE ON documents WHEN EXISTS (SELECT 1 FROM documents WHERE "schedule_id" = NEW."schedule_id" AND "schedule_date" = NEW."schedule_date" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: documents (schedule_id, schedule_date)'); END;
CREATE TRIGGER documents_unique_1_insert BEFORE INSERT ON documents WHEN EXISTS (SELECT 1 FROM documents WHERE "organization_id" = NEW."organization_id" AND "type" = NEW."type" AND "number" = NEW."number" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: documents (organization_id, type, number)'); END;
CREATE TRIGGER documents_unique_1_update BEFORE UPDATE ON documents WHEN EXISTS (SELECT 1 FROM documents WHERE "organization_id" = NEW."organization_id" AND "type" = NEW."type" AND "number" = NEW."number" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: documents (organization_id, type, number)'); END;
CREATE TRIGGER documents_revision BEFORE UPDATE ON documents WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'documents: an update must add 1 to revision'); END;
CREATE TRIGGER events_history_insert AFTER INSERT ON events BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('events', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_id', NEW."document_id", 'party_id', NEW."party_id", 'type', NEW."type", 'actor', NEW."actor", 'data', NEW."data", 'sort_order', NEW."sort_order", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_id" IS NULL THEN '$.document_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."type" IS NULL THEN '$.type' ELSE '$._' END, CASE WHEN NEW."actor" IS NULL THEN '$.actor' ELSE '$._' END, CASE WHEN NEW."data" IS NULL THEN '$.data' ELSE '$._' END, CASE WHEN NEW."sort_order" IS NULL THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER events_history_update AFTER UPDATE ON events BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('events', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_id', NEW."document_id", 'party_id', NEW."party_id", 'type', NEW."type", 'actor', NEW."actor", 'data', NEW."data", 'sort_order', NEW."sort_order", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_id" IS OLD."document_id" THEN '$.document_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."type" IS OLD."type" THEN '$.type' ELSE '$._' END, CASE WHEN NEW."actor" IS OLD."actor" THEN '$.actor' ELSE '$._' END, CASE WHEN NEW."data" IS OLD."data" THEN '$.data' ELSE '$._' END, CASE WHEN NEW."sort_order" IS OLD."sort_order" THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER events_history_delete AFTER DELETE ON events BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('events', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER events_insert_existing BEFORE INSERT ON events WHEN EXISTS (SELECT 1 FROM events WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'events: a row with this id already exists'); END;
CREATE TRIGGER events_update_id BEFORE UPDATE ON events WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'events: an id can''t change'); END;
CREATE TRIGGER events_revision BEFORE UPDATE ON events WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'events: an update must add 1 to revision'); END;
CREATE TRIGGER exemptions_history_insert AFTER INSERT ON exemptions BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('exemptions', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'state', NEW."state", 'certificate_number', NEW."certificate_number", 'expires_on', NEW."expires_on", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."state" IS NULL THEN '$.state' ELSE '$._' END, CASE WHEN NEW."certificate_number" IS NULL THEN '$.certificate_number' ELSE '$._' END, CASE WHEN NEW."expires_on" IS NULL THEN '$.expires_on' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER exemptions_history_update AFTER UPDATE ON exemptions BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('exemptions', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'state', NEW."state", 'certificate_number', NEW."certificate_number", 'expires_on', NEW."expires_on", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."state" IS OLD."state" THEN '$.state' ELSE '$._' END, CASE WHEN NEW."certificate_number" IS OLD."certificate_number" THEN '$.certificate_number' ELSE '$._' END, CASE WHEN NEW."expires_on" IS OLD."expires_on" THEN '$.expires_on' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER exemptions_history_delete AFTER DELETE ON exemptions BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('exemptions', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER exemptions_insert_existing BEFORE INSERT ON exemptions WHEN EXISTS (SELECT 1 FROM exemptions WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'exemptions: a row with this id already exists'); END;
CREATE TRIGGER exemptions_update_id BEFORE UPDATE ON exemptions WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'exemptions: an id can''t change'); END;
CREATE TRIGGER exemptions_revision BEFORE UPDATE ON exemptions WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'exemptions: an update must add 1 to revision'); END;
CREATE TRIGGER expense_categories_history_insert AFTER INSERT ON expense_categories BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('expense_categories', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'schedule_c_line', NEW."schedule_c_line", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."schedule_c_line" IS NULL THEN '$.schedule_c_line' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER expense_categories_history_update AFTER UPDATE ON expense_categories BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('expense_categories', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'schedule_c_line', NEW."schedule_c_line", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."schedule_c_line" IS OLD."schedule_c_line" THEN '$.schedule_c_line' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER expense_categories_history_delete AFTER DELETE ON expense_categories BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('expense_categories', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER expense_categories_insert_existing BEFORE INSERT ON expense_categories WHEN EXISTS (SELECT 1 FROM expense_categories WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'expense_categories: a row with this id already exists'); END;
CREATE TRIGGER expense_categories_update_id BEFORE UPDATE ON expense_categories WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'expense_categories: an id can''t change'); END;
CREATE TRIGGER expense_categories_revision BEFORE UPDATE ON expense_categories WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'expense_categories: an update must add 1 to revision'); END;
CREATE TRIGGER expenses_history_insert AFTER INSERT ON expenses BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('expenses', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'supplier_id', NEW."supplier_id", 'category_id', NEW."category_id", 'client_id', NEW."client_id", 'project_id', NEW."project_id", 'expense_date', NEW."expense_date", 'amount', NEW."amount", 'currency', NEW."currency", 'description', NEW."description", 'payment_method', NEW."payment_method", 'miles', NEW."miles", 'mileage_rate', NEW."mileage_rate", 'receipt_path', NEW."receipt_path", 'is_billable', NEW."is_billable", 'document_line_id', NEW."document_line_id", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."supplier_id" IS NULL THEN '$.supplier_id' ELSE '$._' END, CASE WHEN NEW."category_id" IS NULL THEN '$.category_id' ELSE '$._' END, CASE WHEN NEW."client_id" IS NULL THEN '$.client_id' ELSE '$._' END, CASE WHEN NEW."project_id" IS NULL THEN '$.project_id' ELSE '$._' END, CASE WHEN NEW."expense_date" IS NULL THEN '$.expense_date' ELSE '$._' END, CASE WHEN NEW."amount" IS NULL THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."description" IS NULL THEN '$.description' ELSE '$._' END, CASE WHEN NEW."payment_method" IS NULL THEN '$.payment_method' ELSE '$._' END, CASE WHEN NEW."miles" IS NULL THEN '$.miles' ELSE '$._' END, CASE WHEN NEW."mileage_rate" IS NULL THEN '$.mileage_rate' ELSE '$._' END, CASE WHEN NEW."receipt_path" IS NULL THEN '$.receipt_path' ELSE '$._' END, CASE WHEN NEW."is_billable" IS NULL THEN '$.is_billable' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS NULL THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER expenses_history_update AFTER UPDATE ON expenses BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('expenses', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'supplier_id', NEW."supplier_id", 'category_id', NEW."category_id", 'client_id', NEW."client_id", 'project_id', NEW."project_id", 'expense_date', NEW."expense_date", 'amount', NEW."amount", 'currency', NEW."currency", 'description', NEW."description", 'payment_method', NEW."payment_method", 'miles', NEW."miles", 'mileage_rate', NEW."mileage_rate", 'receipt_path', NEW."receipt_path", 'is_billable', NEW."is_billable", 'document_line_id', NEW."document_line_id", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."supplier_id" IS OLD."supplier_id" THEN '$.supplier_id' ELSE '$._' END, CASE WHEN NEW."category_id" IS OLD."category_id" THEN '$.category_id' ELSE '$._' END, CASE WHEN NEW."client_id" IS OLD."client_id" THEN '$.client_id' ELSE '$._' END, CASE WHEN NEW."project_id" IS OLD."project_id" THEN '$.project_id' ELSE '$._' END, CASE WHEN NEW."expense_date" IS OLD."expense_date" THEN '$.expense_date' ELSE '$._' END, CASE WHEN NEW."amount" IS OLD."amount" THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."description" IS OLD."description" THEN '$.description' ELSE '$._' END, CASE WHEN NEW."payment_method" IS OLD."payment_method" THEN '$.payment_method' ELSE '$._' END, CASE WHEN NEW."miles" IS OLD."miles" THEN '$.miles' ELSE '$._' END, CASE WHEN NEW."mileage_rate" IS OLD."mileage_rate" THEN '$.mileage_rate' ELSE '$._' END, CASE WHEN NEW."receipt_path" IS OLD."receipt_path" THEN '$.receipt_path' ELSE '$._' END, CASE WHEN NEW."is_billable" IS OLD."is_billable" THEN '$.is_billable' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS OLD."document_line_id" THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER expenses_history_delete AFTER DELETE ON expenses BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('expenses', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER expenses_insert_existing BEFORE INSERT ON expenses WHEN EXISTS (SELECT 1 FROM expenses WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'expenses: a row with this id already exists'); END;
CREATE TRIGGER expenses_update_id BEFORE UPDATE ON expenses WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'expenses: an id can''t change'); END;
CREATE TRIGGER expenses_revision BEFORE UPDATE ON expenses WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'expenses: an update must add 1 to revision'); END;
CREATE TRIGGER images_history_insert AFTER INSERT ON images BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('images', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'data', NEW."data", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."data" IS NULL THEN '$.data' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER images_history_update AFTER UPDATE ON images BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('images', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'data', NEW."data", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."data" IS OLD."data" THEN '$.data' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER images_history_delete AFTER DELETE ON images BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('images', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER images_insert_existing BEFORE INSERT ON images WHEN EXISTS (SELECT 1 FROM images WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'images: a row with this id already exists'); END;
CREATE TRIGGER images_update_id BEFORE UPDATE ON images WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'images: an id can''t change'); END;
CREATE TRIGGER images_revision BEFORE UPDATE ON images WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'images: an update must add 1 to revision'); END;
CREATE TRIGGER item_prices_history_insert AFTER INSERT ON item_prices BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('item_prices', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'item_id', NEW."item_id", 'currency', NEW."currency", 'unit_price', NEW."unit_price", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."item_id" IS NULL THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."unit_price" IS NULL THEN '$.unit_price' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER item_prices_history_update AFTER UPDATE ON item_prices BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('item_prices', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'item_id', NEW."item_id", 'currency', NEW."currency", 'unit_price', NEW."unit_price", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."item_id" IS OLD."item_id" THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."unit_price" IS OLD."unit_price" THEN '$.unit_price' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER item_prices_history_delete AFTER DELETE ON item_prices BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('item_prices', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER item_prices_insert_existing BEFORE INSERT ON item_prices WHEN EXISTS (SELECT 1 FROM item_prices WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'item_prices: a row with this id already exists'); END;
CREATE TRIGGER item_prices_update_id BEFORE UPDATE ON item_prices WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'item_prices: an id can''t change'); END;
CREATE TRIGGER item_prices_unique_0_insert BEFORE INSERT ON item_prices WHEN EXISTS (SELECT 1 FROM item_prices WHERE "item_id" = NEW."item_id" AND "currency" = NEW."currency" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: item_prices (item_id, currency)'); END;
CREATE TRIGGER item_prices_unique_0_update BEFORE UPDATE ON item_prices WHEN EXISTS (SELECT 1 FROM item_prices WHERE "item_id" = NEW."item_id" AND "currency" = NEW."currency" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: item_prices (item_id, currency)'); END;
CREATE TRIGGER item_prices_revision BEFORE UPDATE ON item_prices WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'item_prices: an update must add 1 to revision'); END;
CREATE TRIGGER items_history_insert AFTER INSERT ON items BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('items', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'type', NEW."type", 'name', NEW."name", 'description', NEW."description", 'sku', NEW."sku", 'barcode', NEW."barcode", 'unit_label', NEW."unit_label", 'cost', NEW."cost", 'is_taxable', NEW."is_taxable", 'tracks_stock', NEW."tracks_stock", 'reorder_level', NEW."reorder_level", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."type" IS NULL THEN '$.type' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."description" IS NULL THEN '$.description' ELSE '$._' END, CASE WHEN NEW."sku" IS NULL THEN '$.sku' ELSE '$._' END, CASE WHEN NEW."barcode" IS NULL THEN '$.barcode' ELSE '$._' END, CASE WHEN NEW."unit_label" IS NULL THEN '$.unit_label' ELSE '$._' END, CASE WHEN NEW."cost" IS NULL THEN '$.cost' ELSE '$._' END, CASE WHEN NEW."is_taxable" IS NULL THEN '$.is_taxable' ELSE '$._' END, CASE WHEN NEW."tracks_stock" IS NULL THEN '$.tracks_stock' ELSE '$._' END, CASE WHEN NEW."reorder_level" IS NULL THEN '$.reorder_level' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER items_history_update AFTER UPDATE ON items BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('items', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'type', NEW."type", 'name', NEW."name", 'description', NEW."description", 'sku', NEW."sku", 'barcode', NEW."barcode", 'unit_label', NEW."unit_label", 'cost', NEW."cost", 'is_taxable', NEW."is_taxable", 'tracks_stock', NEW."tracks_stock", 'reorder_level', NEW."reorder_level", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."type" IS OLD."type" THEN '$.type' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."description" IS OLD."description" THEN '$.description' ELSE '$._' END, CASE WHEN NEW."sku" IS OLD."sku" THEN '$.sku' ELSE '$._' END, CASE WHEN NEW."barcode" IS OLD."barcode" THEN '$.barcode' ELSE '$._' END, CASE WHEN NEW."unit_label" IS OLD."unit_label" THEN '$.unit_label' ELSE '$._' END, CASE WHEN NEW."cost" IS OLD."cost" THEN '$.cost' ELSE '$._' END, CASE WHEN NEW."is_taxable" IS OLD."is_taxable" THEN '$.is_taxable' ELSE '$._' END, CASE WHEN NEW."tracks_stock" IS OLD."tracks_stock" THEN '$.tracks_stock' ELSE '$._' END, CASE WHEN NEW."reorder_level" IS OLD."reorder_level" THEN '$.reorder_level' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER items_history_delete AFTER DELETE ON items BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('items', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER items_insert_existing BEFORE INSERT ON items WHEN EXISTS (SELECT 1 FROM items WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'items: a row with this id already exists'); END;
CREATE TRIGGER items_update_id BEFORE UPDATE ON items WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'items: an id can''t change'); END;
CREATE TRIGGER items_revision BEFORE UPDATE ON items WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'items: an update must add 1 to revision'); END;
CREATE TRIGGER line_taxes_history_insert AFTER INSERT ON line_taxes BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('line_taxes', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_line_id', NEW."document_line_id", 'tax_rate_id', NEW."tax_rate_id", 'name', NEW."name", 'jurisdiction', NEW."jurisdiction", 'rate', NEW."rate", 'taxable_amount', NEW."taxable_amount", 'exempt_amount', NEW."exempt_amount", 'amount', NEW."amount", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS NULL THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."tax_rate_id" IS NULL THEN '$.tax_rate_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."jurisdiction" IS NULL THEN '$.jurisdiction' ELSE '$._' END, CASE WHEN NEW."rate" IS NULL THEN '$.rate' ELSE '$._' END, CASE WHEN NEW."taxable_amount" IS NULL THEN '$.taxable_amount' ELSE '$._' END, CASE WHEN NEW."exempt_amount" IS NULL THEN '$.exempt_amount' ELSE '$._' END, CASE WHEN NEW."amount" IS NULL THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER line_taxes_history_update AFTER UPDATE ON line_taxes BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('line_taxes', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_line_id', NEW."document_line_id", 'tax_rate_id', NEW."tax_rate_id", 'name', NEW."name", 'jurisdiction', NEW."jurisdiction", 'rate', NEW."rate", 'taxable_amount', NEW."taxable_amount", 'exempt_amount', NEW."exempt_amount", 'amount', NEW."amount", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS OLD."document_line_id" THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."tax_rate_id" IS OLD."tax_rate_id" THEN '$.tax_rate_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."jurisdiction" IS OLD."jurisdiction" THEN '$.jurisdiction' ELSE '$._' END, CASE WHEN NEW."rate" IS OLD."rate" THEN '$.rate' ELSE '$._' END, CASE WHEN NEW."taxable_amount" IS OLD."taxable_amount" THEN '$.taxable_amount' ELSE '$._' END, CASE WHEN NEW."exempt_amount" IS OLD."exempt_amount" THEN '$.exempt_amount' ELSE '$._' END, CASE WHEN NEW."amount" IS OLD."amount" THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER line_taxes_history_delete AFTER DELETE ON line_taxes BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('line_taxes', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER line_taxes_insert_existing BEFORE INSERT ON line_taxes WHEN EXISTS (SELECT 1 FROM line_taxes WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'line_taxes: a row with this id already exists'); END;
CREATE TRIGGER line_taxes_update_id BEFORE UPDATE ON line_taxes WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'line_taxes: an id can''t change'); END;
CREATE TRIGGER line_taxes_revision BEFORE UPDATE ON line_taxes WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'line_taxes: an update must add 1 to revision'); END;
CREATE TRIGGER number_sequences_history_insert AFTER INSERT ON number_sequences BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('number_sequences', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_type', NEW."document_type", 'prefix', NEW."prefix", 'next_value', NEW."next_value", 'min_digits', NEW."min_digits", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_type" IS NULL THEN '$.document_type' ELSE '$._' END, CASE WHEN NEW."prefix" IS NULL THEN '$.prefix' ELSE '$._' END, CASE WHEN NEW."next_value" IS NULL THEN '$.next_value' ELSE '$._' END, CASE WHEN NEW."min_digits" IS NULL THEN '$.min_digits' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER number_sequences_history_update AFTER UPDATE ON number_sequences BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('number_sequences', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'document_type', NEW."document_type", 'prefix', NEW."prefix", 'next_value', NEW."next_value", 'min_digits', NEW."min_digits", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."document_type" IS OLD."document_type" THEN '$.document_type' ELSE '$._' END, CASE WHEN NEW."prefix" IS OLD."prefix" THEN '$.prefix' ELSE '$._' END, CASE WHEN NEW."next_value" IS OLD."next_value" THEN '$.next_value' ELSE '$._' END, CASE WHEN NEW."min_digits" IS OLD."min_digits" THEN '$.min_digits' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER number_sequences_history_delete AFTER DELETE ON number_sequences BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('number_sequences', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER number_sequences_insert_existing BEFORE INSERT ON number_sequences WHEN EXISTS (SELECT 1 FROM number_sequences WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'number_sequences: a row with this id already exists'); END;
CREATE TRIGGER number_sequences_update_id BEFORE UPDATE ON number_sequences WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'number_sequences: an id can''t change'); END;
CREATE TRIGGER number_sequences_unique_0_insert BEFORE INSERT ON number_sequences WHEN EXISTS (SELECT 1 FROM number_sequences WHERE "organization_id" = NEW."organization_id" AND "document_type" = NEW."document_type" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: number_sequences (organization_id, document_type)'); END;
CREATE TRIGGER number_sequences_unique_0_update BEFORE UPDATE ON number_sequences WHEN EXISTS (SELECT 1 FROM number_sequences WHERE "organization_id" = NEW."organization_id" AND "document_type" = NEW."document_type" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: number_sequences (organization_id, document_type)'); END;
CREATE TRIGGER number_sequences_revision BEFORE UPDATE ON number_sequences WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'number_sequences: an update must add 1 to revision'); END;
CREATE TRIGGER organizations_history_insert AFTER INSERT ON organizations BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('organizations', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'name', NEW."name", 'legal_name', NEW."legal_name", 'email', NEW."email", 'phone', NEW."phone", 'website', NEW."website", 'tax_id', NEW."tax_id", 'tax_country', NEW."tax_country", 'address_line1', NEW."address_line1", 'address_line2', NEW."address_line2", 'city', NEW."city", 'state', NEW."state", 'postal_code', NEW."postal_code", 'country_code', NEW."country_code", 'logo_image_id', NEW."logo_image_id", 'default_currency', NEW."default_currency", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."legal_name" IS NULL THEN '$.legal_name' ELSE '$._' END, CASE WHEN NEW."email" IS NULL THEN '$.email' ELSE '$._' END, CASE WHEN NEW."phone" IS NULL THEN '$.phone' ELSE '$._' END, CASE WHEN NEW."website" IS NULL THEN '$.website' ELSE '$._' END, CASE WHEN NEW."tax_id" IS NULL THEN '$.tax_id' ELSE '$._' END, CASE WHEN NEW."tax_country" IS NULL THEN '$.tax_country' ELSE '$._' END, CASE WHEN NEW."address_line1" IS NULL THEN '$.address_line1' ELSE '$._' END, CASE WHEN NEW."address_line2" IS NULL THEN '$.address_line2' ELSE '$._' END, CASE WHEN NEW."city" IS NULL THEN '$.city' ELSE '$._' END, CASE WHEN NEW."state" IS NULL THEN '$.state' ELSE '$._' END, CASE WHEN NEW."postal_code" IS NULL THEN '$.postal_code' ELSE '$._' END, CASE WHEN NEW."country_code" IS NULL THEN '$.country_code' ELSE '$._' END, CASE WHEN NEW."logo_image_id" IS NULL THEN '$.logo_image_id' ELSE '$._' END, CASE WHEN NEW."default_currency" IS NULL THEN '$.default_currency' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER organizations_history_update AFTER UPDATE ON organizations BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('organizations', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'name', NEW."name", 'legal_name', NEW."legal_name", 'email', NEW."email", 'phone', NEW."phone", 'website', NEW."website", 'tax_id', NEW."tax_id", 'tax_country', NEW."tax_country", 'address_line1', NEW."address_line1", 'address_line2', NEW."address_line2", 'city', NEW."city", 'state', NEW."state", 'postal_code', NEW."postal_code", 'country_code', NEW."country_code", 'logo_image_id', NEW."logo_image_id", 'default_currency', NEW."default_currency", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."legal_name" IS OLD."legal_name" THEN '$.legal_name' ELSE '$._' END, CASE WHEN NEW."email" IS OLD."email" THEN '$.email' ELSE '$._' END, CASE WHEN NEW."phone" IS OLD."phone" THEN '$.phone' ELSE '$._' END, CASE WHEN NEW."website" IS OLD."website" THEN '$.website' ELSE '$._' END, CASE WHEN NEW."tax_id" IS OLD."tax_id" THEN '$.tax_id' ELSE '$._' END, CASE WHEN NEW."tax_country" IS OLD."tax_country" THEN '$.tax_country' ELSE '$._' END, CASE WHEN NEW."address_line1" IS OLD."address_line1" THEN '$.address_line1' ELSE '$._' END, CASE WHEN NEW."address_line2" IS OLD."address_line2" THEN '$.address_line2' ELSE '$._' END, CASE WHEN NEW."city" IS OLD."city" THEN '$.city' ELSE '$._' END, CASE WHEN NEW."state" IS OLD."state" THEN '$.state' ELSE '$._' END, CASE WHEN NEW."postal_code" IS OLD."postal_code" THEN '$.postal_code' ELSE '$._' END, CASE WHEN NEW."country_code" IS OLD."country_code" THEN '$.country_code' ELSE '$._' END, CASE WHEN NEW."logo_image_id" IS OLD."logo_image_id" THEN '$.logo_image_id' ELSE '$._' END, CASE WHEN NEW."default_currency" IS OLD."default_currency" THEN '$.default_currency' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER organizations_history_delete AFTER DELETE ON organizations BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('organizations', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER organizations_insert_existing BEFORE INSERT ON organizations WHEN EXISTS (SELECT 1 FROM organizations WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'organizations: a row with this id already exists'); END;
CREATE TRIGGER organizations_update_id BEFORE UPDATE ON organizations WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'organizations: an id can''t change'); END;
CREATE TRIGGER organizations_revision BEFORE UPDATE ON organizations WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'organizations: an update must add 1 to revision'); END;
CREATE TRIGGER parties_history_insert AFTER INSERT ON parties BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('parties', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'email', NEW."email", 'phone', NEW."phone", 'tax_id', NEW."tax_id", 'is_client', NEW."is_client", 'is_supplier', NEW."is_supplier", 'is_contractor_1099', NEW."is_contractor_1099", 'currency', NEW."currency", 'terms_days', NEW."terms_days", 'default_tax_group_id', NEW."default_tax_group_id", 'notes', NEW."notes", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."email" IS NULL THEN '$.email' ELSE '$._' END, CASE WHEN NEW."phone" IS NULL THEN '$.phone' ELSE '$._' END, CASE WHEN NEW."tax_id" IS NULL THEN '$.tax_id' ELSE '$._' END, CASE WHEN NEW."is_client" IS NULL THEN '$.is_client' ELSE '$._' END, CASE WHEN NEW."is_supplier" IS NULL THEN '$.is_supplier' ELSE '$._' END, CASE WHEN NEW."is_contractor_1099" IS NULL THEN '$.is_contractor_1099' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."terms_days" IS NULL THEN '$.terms_days' ELSE '$._' END, CASE WHEN NEW."default_tax_group_id" IS NULL THEN '$.default_tax_group_id' ELSE '$._' END, CASE WHEN NEW."notes" IS NULL THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER parties_history_update AFTER UPDATE ON parties BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('parties', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'email', NEW."email", 'phone', NEW."phone", 'tax_id', NEW."tax_id", 'is_client', NEW."is_client", 'is_supplier', NEW."is_supplier", 'is_contractor_1099', NEW."is_contractor_1099", 'currency', NEW."currency", 'terms_days', NEW."terms_days", 'default_tax_group_id', NEW."default_tax_group_id", 'notes', NEW."notes", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."email" IS OLD."email" THEN '$.email' ELSE '$._' END, CASE WHEN NEW."phone" IS OLD."phone" THEN '$.phone' ELSE '$._' END, CASE WHEN NEW."tax_id" IS OLD."tax_id" THEN '$.tax_id' ELSE '$._' END, CASE WHEN NEW."is_client" IS OLD."is_client" THEN '$.is_client' ELSE '$._' END, CASE WHEN NEW."is_supplier" IS OLD."is_supplier" THEN '$.is_supplier' ELSE '$._' END, CASE WHEN NEW."is_contractor_1099" IS OLD."is_contractor_1099" THEN '$.is_contractor_1099' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."terms_days" IS OLD."terms_days" THEN '$.terms_days' ELSE '$._' END, CASE WHEN NEW."default_tax_group_id" IS OLD."default_tax_group_id" THEN '$.default_tax_group_id' ELSE '$._' END, CASE WHEN NEW."notes" IS OLD."notes" THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER parties_history_delete AFTER DELETE ON parties BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('parties', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER parties_insert_existing BEFORE INSERT ON parties WHEN EXISTS (SELECT 1 FROM parties WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'parties: a row with this id already exists'); END;
CREATE TRIGGER parties_update_id BEFORE UPDATE ON parties WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'parties: an id can''t change'); END;
CREATE TRIGGER parties_revision BEFORE UPDATE ON parties WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'parties: an update must add 1 to revision'); END;
CREATE TRIGGER payment_allocations_history_insert AFTER INSERT ON payment_allocations BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('payment_allocations', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'payment_id', NEW."payment_id", 'credit_note_id', NEW."credit_note_id", 'document_id', NEW."document_id", 'amount', NEW."amount", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."payment_id" IS NULL THEN '$.payment_id' ELSE '$._' END, CASE WHEN NEW."credit_note_id" IS NULL THEN '$.credit_note_id' ELSE '$._' END, CASE WHEN NEW."document_id" IS NULL THEN '$.document_id' ELSE '$._' END, CASE WHEN NEW."amount" IS NULL THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER payment_allocations_history_update AFTER UPDATE ON payment_allocations BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('payment_allocations', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'payment_id', NEW."payment_id", 'credit_note_id', NEW."credit_note_id", 'document_id', NEW."document_id", 'amount', NEW."amount", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."payment_id" IS OLD."payment_id" THEN '$.payment_id' ELSE '$._' END, CASE WHEN NEW."credit_note_id" IS OLD."credit_note_id" THEN '$.credit_note_id' ELSE '$._' END, CASE WHEN NEW."document_id" IS OLD."document_id" THEN '$.document_id' ELSE '$._' END, CASE WHEN NEW."amount" IS OLD."amount" THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER payment_allocations_history_delete AFTER DELETE ON payment_allocations BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('payment_allocations', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER payment_allocations_insert_existing BEFORE INSERT ON payment_allocations WHEN EXISTS (SELECT 1 FROM payment_allocations WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'payment_allocations: a row with this id already exists'); END;
CREATE TRIGGER payment_allocations_update_id BEFORE UPDATE ON payment_allocations WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'payment_allocations: an id can''t change'); END;
CREATE TRIGGER payment_allocations_revision BEFORE UPDATE ON payment_allocations WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'payment_allocations: an update must add 1 to revision'); END;
CREATE TRIGGER payments_history_insert AFTER INSERT ON payments BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('payments', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'kind', NEW."kind", 'party_id', NEW."party_id", 'amount', NEW."amount", 'currency', NEW."currency", 'method', NEW."method", 'reference', NEW."reference", 'paid_on', NEW."paid_on", 'reverses_payment_id', NEW."reverses_payment_id", 'refunds_payment_id', NEW."refunds_payment_id", 'fee', NEW."fee", 'notes', NEW."notes", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."kind" IS NULL THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."amount" IS NULL THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."method" IS NULL THEN '$.method' ELSE '$._' END, CASE WHEN NEW."reference" IS NULL THEN '$.reference' ELSE '$._' END, CASE WHEN NEW."paid_on" IS NULL THEN '$.paid_on' ELSE '$._' END, CASE WHEN NEW."reverses_payment_id" IS NULL THEN '$.reverses_payment_id' ELSE '$._' END, CASE WHEN NEW."refunds_payment_id" IS NULL THEN '$.refunds_payment_id' ELSE '$._' END, CASE WHEN NEW."fee" IS NULL THEN '$.fee' ELSE '$._' END, CASE WHEN NEW."notes" IS NULL THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER payments_history_update AFTER UPDATE ON payments BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('payments', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'kind', NEW."kind", 'party_id', NEW."party_id", 'amount', NEW."amount", 'currency', NEW."currency", 'method', NEW."method", 'reference', NEW."reference", 'paid_on', NEW."paid_on", 'reverses_payment_id', NEW."reverses_payment_id", 'refunds_payment_id', NEW."refunds_payment_id", 'fee', NEW."fee", 'notes', NEW."notes", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."kind" IS OLD."kind" THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."amount" IS OLD."amount" THEN '$.amount' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."method" IS OLD."method" THEN '$.method' ELSE '$._' END, CASE WHEN NEW."reference" IS OLD."reference" THEN '$.reference' ELSE '$._' END, CASE WHEN NEW."paid_on" IS OLD."paid_on" THEN '$.paid_on' ELSE '$._' END, CASE WHEN NEW."reverses_payment_id" IS OLD."reverses_payment_id" THEN '$.reverses_payment_id' ELSE '$._' END, CASE WHEN NEW."refunds_payment_id" IS OLD."refunds_payment_id" THEN '$.refunds_payment_id' ELSE '$._' END, CASE WHEN NEW."fee" IS OLD."fee" THEN '$.fee' ELSE '$._' END, CASE WHEN NEW."notes" IS OLD."notes" THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER payments_history_delete AFTER DELETE ON payments BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('payments', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER payments_insert_existing BEFORE INSERT ON payments WHEN EXISTS (SELECT 1 FROM payments WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'payments: a row with this id already exists'); END;
CREATE TRIGGER payments_update_id BEFORE UPDATE ON payments WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'payments: an id can''t change'); END;
CREATE TRIGGER payments_revision BEFORE UPDATE ON payments WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'payments: an update must add 1 to revision'); END;
CREATE TRIGGER projects_history_insert AFTER INSERT ON projects BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('projects', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'name', NEW."name", 'hourly_rate', NEW."hourly_rate", 'currency', NEW."currency", 'notes', NEW."notes", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."hourly_rate" IS NULL THEN '$.hourly_rate' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."notes" IS NULL THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER projects_history_update AFTER UPDATE ON projects BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('projects', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'name', NEW."name", 'hourly_rate', NEW."hourly_rate", 'currency', NEW."currency", 'notes', NEW."notes", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."hourly_rate" IS OLD."hourly_rate" THEN '$.hourly_rate' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."notes" IS OLD."notes" THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER projects_history_delete AFTER DELETE ON projects BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('projects', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER projects_insert_existing BEFORE INSERT ON projects WHEN EXISTS (SELECT 1 FROM projects WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'projects: a row with this id already exists'); END;
CREATE TRIGGER projects_update_id BEFORE UPDATE ON projects WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'projects: an id can''t change'); END;
CREATE TRIGGER projects_revision BEFORE UPDATE ON projects WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'projects: an update must add 1 to revision'); END;
CREATE TRIGGER schedule_lines_history_insert AFTER INSERT ON schedule_lines BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('schedule_lines', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'schedule_id', NEW."schedule_id", 'sort_order', NEW."sort_order", 'kind', NEW."kind", 'item_id', NEW."item_id", 'name', NEW."name", 'description', NEW."description", 'quantity', NEW."quantity", 'unit_label', NEW."unit_label", 'unit_price', NEW."unit_price", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'tax_group_id', NEW."tax_group_id", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."schedule_id" IS NULL THEN '$.schedule_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS NULL THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."kind" IS NULL THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."item_id" IS NULL THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."description" IS NULL THEN '$.description' ELSE '$._' END, CASE WHEN NEW."quantity" IS NULL THEN '$.quantity' ELSE '$._' END, CASE WHEN NEW."unit_label" IS NULL THEN '$.unit_label' ELSE '$._' END, CASE WHEN NEW."unit_price" IS NULL THEN '$.unit_price' ELSE '$._' END, CASE WHEN NEW."discount_type" IS NULL THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS NULL THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."tax_group_id" IS NULL THEN '$.tax_group_id' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER schedule_lines_history_update AFTER UPDATE ON schedule_lines BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('schedule_lines', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'schedule_id', NEW."schedule_id", 'sort_order', NEW."sort_order", 'kind', NEW."kind", 'item_id', NEW."item_id", 'name', NEW."name", 'description', NEW."description", 'quantity', NEW."quantity", 'unit_label', NEW."unit_label", 'unit_price', NEW."unit_price", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'tax_group_id', NEW."tax_group_id", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."schedule_id" IS OLD."schedule_id" THEN '$.schedule_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS OLD."sort_order" THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."kind" IS OLD."kind" THEN '$.kind' ELSE '$._' END, CASE WHEN NEW."item_id" IS OLD."item_id" THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."description" IS OLD."description" THEN '$.description' ELSE '$._' END, CASE WHEN NEW."quantity" IS OLD."quantity" THEN '$.quantity' ELSE '$._' END, CASE WHEN NEW."unit_label" IS OLD."unit_label" THEN '$.unit_label' ELSE '$._' END, CASE WHEN NEW."unit_price" IS OLD."unit_price" THEN '$.unit_price' ELSE '$._' END, CASE WHEN NEW."discount_type" IS OLD."discount_type" THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS OLD."discount_value" THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."tax_group_id" IS OLD."tax_group_id" THEN '$.tax_group_id' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER schedule_lines_history_delete AFTER DELETE ON schedule_lines BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('schedule_lines', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER schedule_lines_insert_existing BEFORE INSERT ON schedule_lines WHEN EXISTS (SELECT 1 FROM schedule_lines WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'schedule_lines: a row with this id already exists'); END;
CREATE TRIGGER schedule_lines_update_id BEFORE UPDATE ON schedule_lines WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'schedule_lines: an id can''t change'); END;
CREATE TRIGGER schedule_lines_revision BEFORE UPDATE ON schedule_lines WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'schedule_lines: an update must add 1 to revision'); END;
CREATE TRIGGER schedules_history_insert AFTER INSERT ON schedules BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('schedules', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'name', NEW."name", 'frequency', NEW."frequency", 'interval_count', NEW."interval_count", 'start_date', NEW."start_date", 'next_date', NEW."next_date", 'end_date', NEW."end_date", 'currency', NEW."currency", 'terms_days', NEW."terms_days", 'po_number', NEW."po_number", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'is_exempt', NEW."is_exempt", 'notes', NEW."notes", 'terms', NEW."terms", 'paused_at', NEW."paused_at", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS NULL THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."frequency" IS NULL THEN '$.frequency' ELSE '$._' END, CASE WHEN NEW."interval_count" IS NULL THEN '$.interval_count' ELSE '$._' END, CASE WHEN NEW."start_date" IS NULL THEN '$.start_date' ELSE '$._' END, CASE WHEN NEW."next_date" IS NULL THEN '$.next_date' ELSE '$._' END, CASE WHEN NEW."end_date" IS NULL THEN '$.end_date' ELSE '$._' END, CASE WHEN NEW."currency" IS NULL THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."terms_days" IS NULL THEN '$.terms_days' ELSE '$._' END, CASE WHEN NEW."po_number" IS NULL THEN '$.po_number' ELSE '$._' END, CASE WHEN NEW."discount_type" IS NULL THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS NULL THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."is_exempt" IS NULL THEN '$.is_exempt' ELSE '$._' END, CASE WHEN NEW."notes" IS NULL THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."terms" IS NULL THEN '$.terms' ELSE '$._' END, CASE WHEN NEW."paused_at" IS NULL THEN '$.paused_at' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER schedules_history_update AFTER UPDATE ON schedules BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('schedules', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'party_id', NEW."party_id", 'name', NEW."name", 'frequency', NEW."frequency", 'interval_count', NEW."interval_count", 'start_date', NEW."start_date", 'next_date', NEW."next_date", 'end_date', NEW."end_date", 'currency', NEW."currency", 'terms_days', NEW."terms_days", 'po_number', NEW."po_number", 'discount_type', NEW."discount_type", 'discount_value', NEW."discount_value", 'is_exempt', NEW."is_exempt", 'notes', NEW."notes", 'terms', NEW."terms", 'paused_at', NEW."paused_at", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."party_id" IS OLD."party_id" THEN '$.party_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."frequency" IS OLD."frequency" THEN '$.frequency' ELSE '$._' END, CASE WHEN NEW."interval_count" IS OLD."interval_count" THEN '$.interval_count' ELSE '$._' END, CASE WHEN NEW."start_date" IS OLD."start_date" THEN '$.start_date' ELSE '$._' END, CASE WHEN NEW."next_date" IS OLD."next_date" THEN '$.next_date' ELSE '$._' END, CASE WHEN NEW."end_date" IS OLD."end_date" THEN '$.end_date' ELSE '$._' END, CASE WHEN NEW."currency" IS OLD."currency" THEN '$.currency' ELSE '$._' END, CASE WHEN NEW."terms_days" IS OLD."terms_days" THEN '$.terms_days' ELSE '$._' END, CASE WHEN NEW."po_number" IS OLD."po_number" THEN '$.po_number' ELSE '$._' END, CASE WHEN NEW."discount_type" IS OLD."discount_type" THEN '$.discount_type' ELSE '$._' END, CASE WHEN NEW."discount_value" IS OLD."discount_value" THEN '$.discount_value' ELSE '$._' END, CASE WHEN NEW."is_exempt" IS OLD."is_exempt" THEN '$.is_exempt' ELSE '$._' END, CASE WHEN NEW."notes" IS OLD."notes" THEN '$.notes' ELSE '$._' END, CASE WHEN NEW."terms" IS OLD."terms" THEN '$.terms' ELSE '$._' END, CASE WHEN NEW."paused_at" IS OLD."paused_at" THEN '$.paused_at' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER schedules_history_delete AFTER DELETE ON schedules BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('schedules', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER schedules_insert_existing BEFORE INSERT ON schedules WHEN EXISTS (SELECT 1 FROM schedules WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'schedules: a row with this id already exists'); END;
CREATE TRIGGER schedules_update_id BEFORE UPDATE ON schedules WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'schedules: an id can''t change'); END;
CREATE TRIGGER schedules_revision BEFORE UPDATE ON schedules WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'schedules: an update must add 1 to revision'); END;
CREATE TRIGGER settings_history_insert AFTER INSERT ON settings BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('settings', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'key', NEW."key", 'value', NEW."value", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."key" IS NULL THEN '$.key' ELSE '$._' END, CASE WHEN NEW."value" IS NULL THEN '$.value' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER settings_history_update AFTER UPDATE ON settings BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('settings', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'key', NEW."key", 'value', NEW."value", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."key" IS OLD."key" THEN '$.key' ELSE '$._' END, CASE WHEN NEW."value" IS OLD."value" THEN '$.value' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER settings_history_delete AFTER DELETE ON settings BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('settings', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER settings_insert_existing BEFORE INSERT ON settings WHEN EXISTS (SELECT 1 FROM settings WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'settings: a row with this id already exists'); END;
CREATE TRIGGER settings_update_id BEFORE UPDATE ON settings WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'settings: an id can''t change'); END;
CREATE TRIGGER settings_unique_0_insert BEFORE INSERT ON settings WHEN EXISTS (SELECT 1 FROM settings WHERE "organization_id" = NEW."organization_id" AND "key" = NEW."key" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: settings (organization_id, key)'); END;
CREATE TRIGGER settings_unique_0_update BEFORE UPDATE ON settings WHEN EXISTS (SELECT 1 FROM settings WHERE "organization_id" = NEW."organization_id" AND "key" = NEW."key" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: settings (organization_id, key)'); END;
CREATE TRIGGER settings_revision BEFORE UPDATE ON settings WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'settings: an update must add 1 to revision'); END;
CREATE TRIGGER stock_movements_history_insert AFTER INSERT ON stock_movements BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('stock_movements', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'item_id', NEW."item_id", 'quantity', NEW."quantity", 'reason', NEW."reason", 'document_line_id', NEW."document_line_id", 'unit_cost', NEW."unit_cost", 'note', NEW."note", 'reverses_movement_id', NEW."reverses_movement_id", 'sort_order', NEW."sort_order", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."item_id" IS NULL THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."quantity" IS NULL THEN '$.quantity' ELSE '$._' END, CASE WHEN NEW."reason" IS NULL THEN '$.reason' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS NULL THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."unit_cost" IS NULL THEN '$.unit_cost' ELSE '$._' END, CASE WHEN NEW."note" IS NULL THEN '$.note' ELSE '$._' END, CASE WHEN NEW."reverses_movement_id" IS NULL THEN '$.reverses_movement_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS NULL THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER stock_movements_history_update AFTER UPDATE ON stock_movements BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('stock_movements', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'item_id', NEW."item_id", 'quantity', NEW."quantity", 'reason', NEW."reason", 'document_line_id', NEW."document_line_id", 'unit_cost', NEW."unit_cost", 'note', NEW."note", 'reverses_movement_id', NEW."reverses_movement_id", 'sort_order', NEW."sort_order", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."item_id" IS OLD."item_id" THEN '$.item_id' ELSE '$._' END, CASE WHEN NEW."quantity" IS OLD."quantity" THEN '$.quantity' ELSE '$._' END, CASE WHEN NEW."reason" IS OLD."reason" THEN '$.reason' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS OLD."document_line_id" THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."unit_cost" IS OLD."unit_cost" THEN '$.unit_cost' ELSE '$._' END, CASE WHEN NEW."note" IS OLD."note" THEN '$.note' ELSE '$._' END, CASE WHEN NEW."reverses_movement_id" IS OLD."reverses_movement_id" THEN '$.reverses_movement_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS OLD."sort_order" THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER stock_movements_history_delete AFTER DELETE ON stock_movements BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('stock_movements', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER stock_movements_insert_existing BEFORE INSERT ON stock_movements WHEN EXISTS (SELECT 1 FROM stock_movements WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a row with this id already exists'); END;
CREATE TRIGGER stock_movements_update_id BEFORE UPDATE ON stock_movements WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'stock_movements: an id can''t change'); END;
CREATE TRIGGER stock_movements_unique_0_insert BEFORE INSERT ON stock_movements WHEN EXISTS (SELECT 1 FROM stock_movements WHERE "reverses_movement_id" = NEW."reverses_movement_id" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: stock_movements (reverses_movement_id)'); END;
CREATE TRIGGER stock_movements_unique_0_update BEFORE UPDATE ON stock_movements WHEN EXISTS (SELECT 1 FROM stock_movements WHERE "reverses_movement_id" = NEW."reverses_movement_id" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: stock_movements (reverses_movement_id)'); END;
CREATE TRIGGER stock_movements_revision BEFORE UPDATE ON stock_movements WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'stock_movements: an update must add 1 to revision'); END;
CREATE TRIGGER tax_group_rates_history_insert AFTER INSERT ON tax_group_rates BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_group_rates', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'tax_group_id', NEW."tax_group_id", 'tax_rate_id', NEW."tax_rate_id", 'sort_order', NEW."sort_order", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."tax_group_id" IS NULL THEN '$.tax_group_id' ELSE '$._' END, CASE WHEN NEW."tax_rate_id" IS NULL THEN '$.tax_rate_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS NULL THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER tax_group_rates_history_update AFTER UPDATE ON tax_group_rates BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_group_rates', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'tax_group_id', NEW."tax_group_id", 'tax_rate_id', NEW."tax_rate_id", 'sort_order', NEW."sort_order", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."tax_group_id" IS OLD."tax_group_id" THEN '$.tax_group_id' ELSE '$._' END, CASE WHEN NEW."tax_rate_id" IS OLD."tax_rate_id" THEN '$.tax_rate_id' ELSE '$._' END, CASE WHEN NEW."sort_order" IS OLD."sort_order" THEN '$.sort_order' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER tax_group_rates_history_delete AFTER DELETE ON tax_group_rates BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_group_rates', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER tax_group_rates_insert_existing BEFORE INSERT ON tax_group_rates WHEN EXISTS (SELECT 1 FROM tax_group_rates WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'tax_group_rates: a row with this id already exists'); END;
CREATE TRIGGER tax_group_rates_update_id BEFORE UPDATE ON tax_group_rates WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'tax_group_rates: an id can''t change'); END;
CREATE TRIGGER tax_group_rates_unique_0_insert BEFORE INSERT ON tax_group_rates WHEN EXISTS (SELECT 1 FROM tax_group_rates WHERE "tax_group_id" = NEW."tax_group_id" AND "tax_rate_id" = NEW."tax_rate_id" AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: tax_group_rates (tax_group_id, tax_rate_id)'); END;
CREATE TRIGGER tax_group_rates_unique_0_update BEFORE UPDATE ON tax_group_rates WHEN EXISTS (SELECT 1 FROM tax_group_rates WHERE "tax_group_id" = NEW."tax_group_id" AND "tax_rate_id" = NEW."tax_rate_id" AND id <> OLD.id)
     BEGIN SELECT RAISE(ABORT, 'UNIQUE constraint failed: tax_group_rates (tax_group_id, tax_rate_id)'); END;
CREATE TRIGGER tax_group_rates_revision BEFORE UPDATE ON tax_group_rates WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'tax_group_rates: an update must add 1 to revision'); END;
CREATE TRIGGER tax_groups_history_insert AFTER INSERT ON tax_groups BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_groups', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER tax_groups_history_update AFTER UPDATE ON tax_groups BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_groups', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER tax_groups_history_delete AFTER DELETE ON tax_groups BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_groups', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER tax_groups_insert_existing BEFORE INSERT ON tax_groups WHEN EXISTS (SELECT 1 FROM tax_groups WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'tax_groups: a row with this id already exists'); END;
CREATE TRIGGER tax_groups_update_id BEFORE UPDATE ON tax_groups WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'tax_groups: an id can''t change'); END;
CREATE TRIGGER tax_groups_revision BEFORE UPDATE ON tax_groups WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'tax_groups: an update must add 1 to revision'); END;
CREATE TRIGGER tax_rates_history_insert AFTER INSERT ON tax_rates BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_rates', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'rate', NEW."rate", 'jurisdiction', NEW."jurisdiction", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS NULL THEN '$.name' ELSE '$._' END, CASE WHEN NEW."rate" IS NULL THEN '$.rate' ELSE '$._' END, CASE WHEN NEW."jurisdiction" IS NULL THEN '$.jurisdiction' ELSE '$._' END, CASE WHEN NEW."archived_at" IS NULL THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER tax_rates_history_update AFTER UPDATE ON tax_rates BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_rates', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'name', NEW."name", 'rate', NEW."rate", 'jurisdiction', NEW."jurisdiction", 'archived_at', NEW."archived_at", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."name" IS OLD."name" THEN '$.name' ELSE '$._' END, CASE WHEN NEW."rate" IS OLD."rate" THEN '$.rate' ELSE '$._' END, CASE WHEN NEW."jurisdiction" IS OLD."jurisdiction" THEN '$.jurisdiction' ELSE '$._' END, CASE WHEN NEW."archived_at" IS OLD."archived_at" THEN '$.archived_at' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER tax_rates_history_delete AFTER DELETE ON tax_rates BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('tax_rates', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER tax_rates_insert_existing BEFORE INSERT ON tax_rates WHEN EXISTS (SELECT 1 FROM tax_rates WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'tax_rates: a row with this id already exists'); END;
CREATE TRIGGER tax_rates_update_id BEFORE UPDATE ON tax_rates WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'tax_rates: an id can''t change'); END;
CREATE TRIGGER tax_rates_revision BEFORE UPDATE ON tax_rates WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'tax_rates: an update must add 1 to revision'); END;
CREATE TRIGGER time_entries_history_insert AFTER INSERT ON time_entries BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('time_entries', NEW.id, 'insert', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'project_id', NEW."project_id", 'description', NEW."description", 'entry_date', NEW."entry_date", 'started_at', NEW."started_at", 'ended_at', NEW."ended_at", 'minutes', NEW."minutes", 'hourly_rate', NEW."hourly_rate", 'is_billable', NEW."is_billable", 'document_line_id', NEW."document_line_id", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS NULL THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS NULL THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."project_id" IS NULL THEN '$.project_id' ELSE '$._' END, CASE WHEN NEW."description" IS NULL THEN '$.description' ELSE '$._' END, CASE WHEN NEW."entry_date" IS NULL THEN '$.entry_date' ELSE '$._' END, CASE WHEN NEW."started_at" IS NULL THEN '$.started_at' ELSE '$._' END, CASE WHEN NEW."ended_at" IS NULL THEN '$.ended_at' ELSE '$._' END, CASE WHEN NEW."minutes" IS NULL THEN '$.minutes' ELSE '$._' END, CASE WHEN NEW."hourly_rate" IS NULL THEN '$.hourly_rate' ELSE '$._' END, CASE WHEN NEW."is_billable" IS NULL THEN '$.is_billable' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS NULL THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."created_at" IS NULL THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER time_entries_history_update AFTER UPDATE ON time_entries BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('time_entries', NEW.id, 'update', NEW.revision, NEW.updated_by, json_remove(json_object('id', NEW."id", 'organization_id', NEW."organization_id", 'project_id', NEW."project_id", 'description', NEW."description", 'entry_date', NEW."entry_date", 'started_at', NEW."started_at", 'ended_at', NEW."ended_at", 'minutes', NEW."minutes", 'hourly_rate', NEW."hourly_rate", 'is_billable', NEW."is_billable", 'document_line_id', NEW."document_line_id", 'created_at', NEW."created_at", 'updated_at', NEW."updated_at"), CASE WHEN NEW."id" IS OLD."id" THEN '$.id' ELSE '$._' END, CASE WHEN NEW."organization_id" IS OLD."organization_id" THEN '$.organization_id' ELSE '$._' END, CASE WHEN NEW."project_id" IS OLD."project_id" THEN '$.project_id' ELSE '$._' END, CASE WHEN NEW."description" IS OLD."description" THEN '$.description' ELSE '$._' END, CASE WHEN NEW."entry_date" IS OLD."entry_date" THEN '$.entry_date' ELSE '$._' END, CASE WHEN NEW."started_at" IS OLD."started_at" THEN '$.started_at' ELSE '$._' END, CASE WHEN NEW."ended_at" IS OLD."ended_at" THEN '$.ended_at' ELSE '$._' END, CASE WHEN NEW."minutes" IS OLD."minutes" THEN '$.minutes' ELSE '$._' END, CASE WHEN NEW."hourly_rate" IS OLD."hourly_rate" THEN '$.hourly_rate' ELSE '$._' END, CASE WHEN NEW."is_billable" IS OLD."is_billable" THEN '$.is_billable' ELSE '$._' END, CASE WHEN NEW."document_line_id" IS OLD."document_line_id" THEN '$.document_line_id' ELSE '$._' END, CASE WHEN NEW."created_at" IS OLD."created_at" THEN '$.created_at' ELSE '$._' END, CASE WHEN NEW.updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') THEN '$.updated_at' ELSE '$._' END));
       END;
CREATE TRIGGER time_entries_history_delete AFTER DELETE ON time_entries BEGIN
         INSERT INTO changes (table_name, record_id, operation, revision, actor, data)
         VALUES ('time_entries', OLD.id, 'delete', OLD.revision, OLD.updated_by, NULL);
       END;
CREATE TRIGGER time_entries_insert_existing BEFORE INSERT ON time_entries WHEN EXISTS (SELECT 1 FROM time_entries WHERE id = NEW.id)
     BEGIN SELECT RAISE(ABORT, 'time_entries: a row with this id already exists'); END;
CREATE TRIGGER time_entries_update_id BEFORE UPDATE ON time_entries WHEN NEW.id IS NOT OLD.id
     BEGIN SELECT RAISE(ABORT, 'time_entries: an id can''t change'); END;
CREATE TRIGGER time_entries_revision BEFORE UPDATE ON time_entries WHEN NEW.revision IS NOT OLD.revision + 1
     BEGIN SELECT RAISE(ABORT, 'time_entries: an update must add 1 to revision'); END;
CREATE TRIGGER payments_update_refused BEFORE UPDATE ON payments 
     BEGIN SELECT RAISE(ABORT, 'payments are only ever added'); END;
CREATE TRIGGER payments_delete_refused BEFORE DELETE ON payments 
     BEGIN SELECT RAISE(ABORT, 'payments are only ever added'); END;
CREATE TRIGGER payment_allocations_update_refused BEFORE UPDATE ON payment_allocations 
     BEGIN SELECT RAISE(ABORT, 'payment_allocations are only ever added'); END;
CREATE TRIGGER payment_allocations_delete_refused BEFORE DELETE ON payment_allocations 
     BEGIN SELECT RAISE(ABORT, 'payment_allocations are only ever added'); END;
CREATE TRIGGER stock_movements_update_refused BEFORE UPDATE ON stock_movements 
     BEGIN SELECT RAISE(ABORT, 'stock_movements are only ever added'); END;
CREATE TRIGGER stock_movements_delete_refused BEFORE DELETE ON stock_movements 
     BEGIN SELECT RAISE(ABORT, 'stock_movements are only ever added'); END;
CREATE TRIGGER events_update_refused BEFORE UPDATE ON events 
     BEGIN SELECT RAISE(ABORT, 'events are only ever added'); END;
CREATE TRIGGER events_delete_refused BEFORE DELETE ON events 
     BEGIN SELECT RAISE(ABORT, 'events are only ever added'); END;
CREATE TRIGGER images_update_refused BEFORE UPDATE ON images 
     BEGIN SELECT RAISE(ABORT, 'images are only ever added'); END;
CREATE TRIGGER images_delete_refused BEFORE DELETE ON images 
     BEGIN SELECT RAISE(ABORT, 'images are only ever added'); END;
CREATE TRIGGER documents_insert_draft BEFORE INSERT ON documents WHEN NEW.status IS NOT 'draft' OR NEW.issued_at IS NOT NULL OR NEW.accepted_at IS NOT NULL OR NEW.declined_at IS NOT NULL OR NEW.closed_at IS NOT NULL OR NEW.voided_at IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'a document starts as a draft'); END;
CREATE TRIGGER documents_update_issued BEFORE UPDATE ON documents WHEN OLD.status <> 'draft' AND (NEW."id" IS NOT OLD."id" OR NEW."organization_id" IS NOT OLD."organization_id" OR NEW."type" IS NOT OLD."type" OR NEW."number" IS NOT OLD."number" OR NEW."party_id" IS NOT OLD."party_id" OR NEW."source_document_id" IS NOT OLD."source_document_id" OR NEW."issue_date" IS NOT OLD."issue_date" OR NEW."due_date" IS NOT OLD."due_date" OR NEW."expires_on" IS NOT OLD."expires_on" OR NEW."currency" IS NOT OLD."currency" OR NEW."exchange_rate" IS NOT OLD."exchange_rate" OR NEW."po_number" IS NOT OLD."po_number" OR NEW."discount_type" IS NOT OLD."discount_type" OR NEW."discount_value" IS NOT OLD."discount_value" OR NEW."is_exempt" IS NOT OLD."is_exempt" OR NEW."organization_snapshot" IS NOT OLD."organization_snapshot" OR NEW."party_snapshot" IS NOT OLD."party_snapshot" OR NEW."subtotal" IS NOT OLD."subtotal" OR NEW."discount_total" IS NOT OLD."discount_total" OR NEW."shipping_total" IS NOT OLD."shipping_total" OR NEW."taxable_total" IS NOT OLD."taxable_total" OR NEW."exempt_total" IS NOT OLD."exempt_total" OR NEW."nontaxable_total" IS NOT OLD."nontaxable_total" OR NEW."tax_total" IS NOT OLD."tax_total" OR NEW."total" IS NOT OLD."total" OR NEW."notes" IS NOT OLD."notes" OR NEW."terms" IS NOT OLD."terms" OR NEW."issued_at" IS NOT OLD."issued_at" OR NEW."schedule_id" IS NOT OLD."schedule_id" OR NEW."schedule_date" IS NOT OLD."schedule_date" OR NEW."created_at" IS NOT OLD."created_at")
     BEGIN SELECT RAISE(ABORT, 'an issued document can''t change'); END;
CREATE TRIGGER documents_update_status BEFORE UPDATE ON documents WHEN NEW.status IS NOT OLD.status
     AND NOT (OLD.status = 'draft' AND NEW.status = 'issued')
     AND NOT (OLD.status = 'issued' AND NEW.status IN ('accepted', 'declined', 'closed', 'void'))
     AND NOT (OLD.status = 'accepted' AND NEW.status = 'void')
     BEGIN SELECT RAISE(ABORT, 'the document can''t move to that status'); END;
CREATE TRIGGER documents_update_timestamps BEFORE UPDATE ON documents WHEN (NEW.issued_at IS NOT OLD.issued_at AND NOT (OLD.status = 'draft' AND NEW.status = 'issued')) OR (NEW.accepted_at IS NOT OLD.accepted_at AND NOT (NEW.status = 'accepted' AND OLD.status <> 'accepted')) OR (NEW.declined_at IS NOT OLD.declined_at AND NOT (NEW.status = 'declined' AND OLD.status <> 'declined')) OR (NEW.closed_at IS NOT OLD.closed_at AND NOT (NEW.status = 'closed' AND OLD.status <> 'closed')) OR (NEW.voided_at IS NOT OLD.voided_at AND NOT (NEW.status = 'void' AND OLD.status <> 'void'))
     BEGIN SELECT RAISE(ABORT, 'a status timestamp is set only when the document gets that status'); END;
CREATE TRIGGER documents_delete_issued BEFORE DELETE ON documents WHEN OLD.status <> 'draft'
     BEGIN SELECT RAISE(ABORT, 'an issued document can''t be deleted'); END;
CREATE TRIGGER document_lines_insert_issued BEFORE INSERT ON document_lines WHEN EXISTS (SELECT 1 FROM documents d WHERE d.id IN (NEW.document_id) AND d.status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the lines of an issued document can''t change'); END;
CREATE TRIGGER document_lines_update_issued BEFORE UPDATE ON document_lines WHEN EXISTS (SELECT 1 FROM documents d WHERE d.id IN (OLD.document_id, NEW.document_id) AND d.status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the lines of an issued document can''t change'); END;
CREATE TRIGGER document_lines_delete_issued BEFORE DELETE ON document_lines WHEN EXISTS (SELECT 1 FROM documents d WHERE d.id IN (OLD.document_id) AND d.status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the lines of an issued document can''t change'); END;
CREATE TRIGGER line_taxes_insert_issued BEFORE INSERT ON line_taxes WHEN EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
         WHERE l.id IN (NEW.document_line_id) AND d.status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the lines of an issued document can''t change'); END;
CREATE TRIGGER line_taxes_update_issued BEFORE UPDATE ON line_taxes WHEN EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
         WHERE l.id IN (OLD.document_line_id, NEW.document_line_id) AND d.status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the lines of an issued document can''t change'); END;
CREATE TRIGGER line_taxes_delete_issued BEFORE DELETE ON line_taxes WHEN EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
         WHERE l.id IN (OLD.document_line_id) AND d.status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the lines of an issued document can''t change'); END;
CREATE TRIGGER organizations_tax_country BEFORE UPDATE ON organizations WHEN NEW.tax_country IS NOT OLD.tax_country AND EXISTS (SELECT 1 FROM documents WHERE status <> 'draft')
     BEGIN SELECT RAISE(ABORT, 'the tax country can''t change once a document is issued'); END;
CREATE TRIGGER time_entries_link_insert BEFORE INSERT ON time_entries WHEN NEW.document_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = NEW.document_line_id AND d.type = 'invoice' AND d.status = 'draft')
     BEGIN SELECT RAISE(ABORT, 'time_entries: only a draft invoice''s line can bill work'); END;
CREATE TRIGGER time_entries_link_update BEFORE UPDATE ON time_entries WHEN NEW.document_line_id IS NOT OLD.document_line_id AND NEW.document_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = NEW.document_line_id AND d.type = 'invoice' AND d.status = 'draft')
     BEGIN SELECT RAISE(ABORT, 'time_entries: only a draft invoice''s line can bill work'); END;
CREATE TRIGGER time_entries_link_move BEFORE UPDATE ON time_entries WHEN NEW.document_line_id <> OLD.document_line_id
     BEGIN SELECT RAISE(ABORT, 'time_entries: work is on one invoice line at most'); END;
CREATE TRIGGER time_entries_update_issued BEFORE UPDATE ON time_entries WHEN (NEW."project_id" IS NOT OLD."project_id" OR NEW."entry_date" IS NOT OLD."entry_date" OR NEW."minutes" IS NOT OLD."minutes" OR NEW."hourly_rate" IS NOT OLD."hourly_rate" OR NEW."is_billable" IS NOT OLD."is_billable" OR NEW."document_line_id" IS NOT OLD."document_line_id") AND EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = OLD.document_line_id AND d.status NOT IN ('draft', 'void'))
     BEGIN SELECT RAISE(ABORT, 'time_entries: work on an issued invoice can''t change'); END;
CREATE TRIGGER time_entries_delete_issued BEFORE DELETE ON time_entries WHEN EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = OLD.document_line_id AND d.status NOT IN ('draft', 'void'))
     BEGIN SELECT RAISE(ABORT, 'time_entries: work on an issued invoice can''t be deleted'); END;
CREATE TRIGGER expenses_link_insert BEFORE INSERT ON expenses WHEN NEW.document_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = NEW.document_line_id AND d.type = 'invoice' AND d.status = 'draft')
     BEGIN SELECT RAISE(ABORT, 'expenses: only a draft invoice''s line can bill work'); END;
CREATE TRIGGER expenses_link_update BEFORE UPDATE ON expenses WHEN NEW.document_line_id IS NOT OLD.document_line_id AND NEW.document_line_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = NEW.document_line_id AND d.type = 'invoice' AND d.status = 'draft')
     BEGIN SELECT RAISE(ABORT, 'expenses: only a draft invoice''s line can bill work'); END;
CREATE TRIGGER expenses_link_move BEFORE UPDATE ON expenses WHEN NEW.document_line_id <> OLD.document_line_id
     BEGIN SELECT RAISE(ABORT, 'expenses: work is on one invoice line at most'); END;
CREATE TRIGGER expenses_update_issued BEFORE UPDATE ON expenses WHEN (NEW."client_id" IS NOT OLD."client_id" OR NEW."project_id" IS NOT OLD."project_id" OR NEW."expense_date" IS NOT OLD."expense_date" OR NEW."amount" IS NOT OLD."amount" OR NEW."currency" IS NOT OLD."currency" OR NEW."miles" IS NOT OLD."miles" OR NEW."mileage_rate" IS NOT OLD."mileage_rate" OR NEW."is_billable" IS NOT OLD."is_billable" OR NEW."document_line_id" IS NOT OLD."document_line_id") AND EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = OLD.document_line_id AND d.status NOT IN ('draft', 'void'))
     BEGIN SELECT RAISE(ABORT, 'expenses: work on an issued invoice can''t change'); END;
CREATE TRIGGER expenses_delete_issued BEFORE DELETE ON expenses WHEN EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
   WHERE l.id = OLD.document_line_id AND d.status NOT IN ('draft', 'void'))
     BEGIN SELECT RAISE(ABORT, 'expenses: work on an issued invoice can''t be deleted'); END;
CREATE TRIGGER time_entries_one_timer_insert BEFORE INSERT ON time_entries WHEN NEW.started_at IS NOT NULL AND NEW.ended_at IS NULL AND EXISTS (SELECT 1 FROM time_entries WHERE started_at IS NOT NULL AND ended_at IS NULL AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'time_entries: a timer is already running'); END;
CREATE TRIGGER time_entries_running_unbilled_insert BEFORE INSERT ON time_entries WHEN NEW.started_at IS NOT NULL AND NEW.ended_at IS NULL AND NEW.document_line_id IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'time_entries: a running timer can''t be billed'); END;
CREATE TRIGGER time_entries_one_timer_update BEFORE UPDATE ON time_entries WHEN NEW.started_at IS NOT NULL AND NEW.ended_at IS NULL AND EXISTS (SELECT 1 FROM time_entries WHERE started_at IS NOT NULL AND ended_at IS NULL AND id <> NEW.id)
     BEGIN SELECT RAISE(ABORT, 'time_entries: a timer is already running'); END;
CREATE TRIGGER time_entries_running_unbilled_update BEFORE UPDATE ON time_entries WHEN NEW.started_at IS NOT NULL AND NEW.ended_at IS NULL AND NEW.document_line_id IS NOT NULL
     BEGIN SELECT RAISE(ABORT, 'time_entries: a running timer can''t be billed'); END;
CREATE TRIGGER stock_movements_sale BEFORE INSERT ON stock_movements WHEN NEW.reason = 'sale' AND ((CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) >= 0 OR NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
       WHERE l.id = NEW.document_line_id AND l.item_id = NEW.item_id AND l.kind = 'item'
         AND d.type IN ('invoice', 'sales_receipt') AND d.status = 'issued' AND (CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) = -((CASE WHEN l.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(l.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(l.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(l.quantity, '-'), instr(ltrim(l.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END))))
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a sale takes out a line of an issued invoice or sales receipt'); END;
CREATE TRIGGER stock_movements_return BEFORE INSERT ON stock_movements WHEN NEW.reason = 'return' AND ((CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) <= 0 OR NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
       WHERE l.id = NEW.document_line_id AND l.item_id = NEW.item_id AND l.kind = 'item'
         AND d.type IN ('credit_note') AND d.status = 'issued' AND (CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) = +((CASE WHEN l.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(l.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(l.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(l.quantity, '-'), instr(ltrim(l.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END))))
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a return puts back a line of an issued credit note'); END;
CREATE TRIGGER stock_movements_receipt BEFORE INSERT ON stock_movements WHEN NEW.reason = 'receipt' AND ((CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) <= 0 OR NOT EXISTS (SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
       WHERE l.id = NEW.document_line_id AND l.item_id = NEW.item_id AND l.kind = 'item'
         AND d.type IN ('purchase_order') AND d.status = 'issued' AND 1))
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a receipt takes in a line of an issued purchase order'); END;
CREATE TRIGGER stock_movements_once BEFORE INSERT ON stock_movements WHEN NEW.reason IN ('sale', 'return') AND (EXISTS (SELECT 1 FROM stock_movements
       WHERE document_line_id = NEW.document_line_id AND reason = NEW.reason))
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a line moves stock once'); END;
CREATE TRIGGER stock_movements_count BEFORE INSERT ON stock_movements WHEN NEW.reason IN ('count', 'adjustment') AND (NEW.document_line_id IS NOT NULL)
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a count or adjustment has no document'); END;
CREATE TRIGGER stock_movements_adjustment BEFORE INSERT ON stock_movements WHEN NEW.reason = 'adjustment' AND ((CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) = 0 OR trim(coalesce(NEW.note, ''), ' ' || char(9, 10, 13)) = '')
     BEGIN SELECT RAISE(ABORT, 'stock_movements: an adjustment changes something and says why'); END;
CREATE TRIGGER stock_movements_reverses BEFORE INSERT ON stock_movements WHEN NEW.reason <> 'void' AND (NEW.reverses_movement_id IS NOT NULL)
     BEGIN SELECT RAISE(ABORT, 'stock_movements: only a void takes a movement back'); END;
CREATE TRIGGER stock_movements_void BEFORE INSERT ON stock_movements WHEN NEW.reason = 'void' AND (NOT EXISTS (SELECT 1 FROM stock_movements m WHERE m.id = NEW.reverses_movement_id
       AND m.reason <> 'void' AND m.item_id = NEW.item_id AND m.document_line_id IS NEW.document_line_id
       AND m.unit_cost IS NEW.unit_cost AND (CASE WHEN NEW.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(NEW.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(NEW.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(NEW.quantity, '-'), instr(ltrim(NEW.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END) = -((CASE WHEN m.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(m.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(m.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(m.quantity, '-'), instr(ltrim(m.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END))
       AND (m.reason NOT IN ('sale', 'return') OR EXISTS (
         SELECT 1 FROM document_lines l JOIN documents d ON d.id = l.document_id
         WHERE l.id = m.document_line_id AND d.status = 'void'))))
     BEGIN SELECT RAISE(ABORT, 'stock_movements: a void is the exact opposite of the movement it takes back'); END;
CREATE VIEW document_balances AS
    SELECT document_id, total, paid, credited,
      CASE WHEN status = 'void' THEN 0 ELSE total - paid - credited END AS balance
    FROM (
      SELECT d.id AS document_id, d.status, d.total,
        (SELECT CASE WHEN d.type = 'credit_note' THEN abs(coalesce(sum(a.amount), 0))
                ELSE coalesce(sum(a.amount), 0) END
         FROM payment_allocations a WHERE a.document_id = d.id AND a.payment_id IS NOT NULL) AS paid,
        CASE WHEN d.type = 'credit_note' THEN
          (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.credit_note_id = d.id)
        ELSE
          (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a
           JOIN documents n ON n.id = a.credit_note_id
           WHERE a.document_id = d.id AND n.status = 'issued')
        END AS credited
      FROM documents d
    );
CREATE VIEW payment_balances AS
    SELECT payment_id, amount, applied, refunded,
      CASE WHEN reversed THEN 0 ELSE amount - applied - refunded END AS remaining
    FROM (
      SELECT p.id AS payment_id, p.amount, r.id IS NOT NULL AS reversed,
        CASE WHEN r.id IS NOT NULL THEN 0 ELSE
          (SELECT coalesce(sum(a.amount), 0) FROM payment_allocations a WHERE a.payment_id = p.id)
        END AS applied,
        (SELECT coalesce(sum(f.amount), 0) FROM payments f
         WHERE f.refunds_payment_id = p.id
           AND NOT EXISTS (SELECT 1 FROM payments x WHERE x.reverses_payment_id = f.id)) AS refunded
      FROM payments p LEFT JOIN payments r ON r.reverses_payment_id = p.id
      WHERE p.kind = 'payment'
    );
CREATE VIEW received_lines AS
    SELECT l.document_id, l.id AS document_line_id,
      coalesce((CASE WHEN l.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(l.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(l.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(l.quantity, '-'), instr(ltrim(l.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END), 0) AS ordered_micro,
      coalesce((SELECT sum((CASE WHEN m.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(m.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(m.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(m.quantity, '-'), instr(ltrim(m.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END)) FROM stock_movements m
                WHERE m.document_line_id = l.id), 0) AS received_micro
    FROM document_lines l LEFT JOIN items i ON i.id = l.item_id
    WHERE l.kind = 'item' AND ((i.type = 'product' AND i.tracks_stock = 1)
      OR EXISTS (SELECT 1 FROM stock_movements m WHERE m.document_line_id = l.id));
CREATE VIEW document_states AS
    SELECT d.id AS document_id,
      CASE
        WHEN d.status IN ('draft', 'void', 'declined') THEN d.status
        WHEN d.type = 'invoice' THEN
          CASE WHEN b.balance <= 0 AND b.paid = 0 AND b.credited > 0 THEN 'credited'
               WHEN b.balance <= 0 THEN 'paid'
               WHEN d.due_date < date('now', 'localtime') THEN 'overdue'
               WHEN b.paid + b.credited > 0 THEN 'partly_paid'
               ELSE 'sent' END
        WHEN d.type = 'quote' THEN
          CASE WHEN d.total > d.tax_total
                 AND (SELECT sum(i.total - i.tax_total) FROM documents i
                      WHERE i.source_document_id = d.id AND i.type = 'invoice' AND i.status = 'issued')
                     >= d.total - d.tax_total THEN 'invoiced'
               WHEN d.status = 'accepted' THEN 'accepted'
               WHEN d.expires_on < date('now', 'localtime') THEN 'expired'
               ELSE 'sent' END
        WHEN d.type = 'credit_note' THEN CASE WHEN b.balance <= 0 THEN 'applied' ELSE 'open' END
        WHEN d.type = 'sales_receipt' THEN
          (SELECT CASE WHEN coalesce(sum(n.total), 0) <= 0 THEN 'paid'
                    WHEN sum(n.total) < d.total THEN 'partly_refunded'
                    ELSE 'refunded' END
           FROM documents n
           WHERE n.source_document_id = d.id AND n.type = 'credit_note' AND n.status = 'issued')
        ELSE
          CASE WHEN EXISTS (SELECT 1 FROM received_lines r WHERE r.document_id = d.id)
                 AND NOT EXISTS (SELECT 1 FROM received_lines r
                   WHERE r.document_id = d.id AND r.received_micro < r.ordered_micro) THEN 'received'
               WHEN d.status = 'closed' THEN 'closed'
               WHEN EXISTS (SELECT 1 FROM received_lines r
                   WHERE r.document_id = d.id AND r.received_micro > 0) THEN 'partly_received'
               ELSE 'ordered' END
      END AS state
    FROM documents d JOIN document_balances b ON b.document_id = d.id;
CREATE VIEW stock_on_hand AS
    SELECT item_id, organization_id, rtrim(rtrim(printf('%s%d.%06d', CASE WHEN total_micro < 0 THEN '-' ELSE '' END,
    abs(total_micro) / 1000000, abs(total_micro) % 1000000), '0'), '.') AS quantity
    FROM (
      SELECT i.id AS item_id, i.organization_id,
        coalesce(sum((CASE WHEN m.quantity GLOB '-*' THEN -1 ELSE 1 END) * (CAST(ltrim(m.quantity, '-') AS INTEGER) * 1000000
    + CASE instr(ltrim(m.quantity, '-'), '.') WHEN 0 THEN 0
      ELSE CAST(substr(substr(ltrim(m.quantity, '-'), instr(ltrim(m.quantity, '-'), '.') + 1) || '000000', 1, 6) AS INTEGER) END)), 0) AS total_micro
      FROM items i LEFT JOIN stock_movements m ON m.item_id = i.id
      WHERE i.tracks_stock = 1 OR m.id IS NOT NULL
      GROUP BY i.id
    );
PRAGMA application_id = 1330204246;
PRAGMA user_version = 7;
