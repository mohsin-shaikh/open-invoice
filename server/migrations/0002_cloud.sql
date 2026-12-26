-- Businesses, the invoices they sent, those invoices' logos and links, and events.
-- A migration that has been released never changes: add the next one.
--
-- Times are ISO text in UTC. 9007199254740991 is the largest whole number JavaScript reads exactly.
-- Every key between tables includes business_id, so a row can't point into another business.

CREATE TABLE businesses (
  business_id TEXT NOT NULL PRIMARY KEY CHECK (business_id <> ''),
  name TEXT NOT NULL CHECK (name <> ''),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  stopped_at TEXT CHECK (stopped_at GLOB '????-??-??T??:??:??.???Z'),
  last_event INTEGER NOT NULL DEFAULT 0 CHECK (last_event BETWEEN 0 AND 9007199254740991)
) STRICT;

CREATE TABLE sent_invoices (
  business_id TEXT NOT NULL REFERENCES businesses (business_id),
  document_id TEXT NOT NULL CHECK (document_id <> ''),
  books_id TEXT NOT NULL CHECK (books_id <> ''),
  number TEXT NOT NULL CHECK (number <> ''),
  total INTEGER NOT NULL CHECK (total BETWEEN 0 AND 9007199254740991),
  settled_outside INTEGER NOT NULL DEFAULT 0 CHECK (settled_outside BETWEEN 0 AND 9007199254740991),
  -- The invoice as sent, without its logo.
  content TEXT NOT NULL CHECK (json_valid(content) AND json_type(content) = 'object'),
  client_email TEXT NOT NULL CHECK (client_email <> ''),
  payment_link TEXT CHECK (payment_link <> ''),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'void')),
  sent_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    CHECK (sent_at GLOB '????-??-??T??:??:??.???Z'),
  PRIMARY KEY (business_id, document_id),
  UNIQUE (business_id, books_id, number)
) STRICT;

-- Apart from the invoice, since D1 holds at most 2,000,000 bytes in a row.
CREATE TABLE sent_logos (
  business_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  logo TEXT NOT NULL CHECK (
    logo GLOB 'data:image/png;base64,?*'
    OR logo GLOB 'data:image/jpeg;base64,?*'
    OR logo GLOB 'data:image/webp;base64,?*'
  ),
  PRIMARY KEY (business_id, document_id),
  FOREIGN KEY (business_id, document_id) REFERENCES sent_invoices (business_id, document_id) ON DELETE CASCADE
) STRICT;

-- A token is 32 random bytes as base64url.
CREATE TABLE invoice_links (
  token TEXT NOT NULL PRIMARY KEY CHECK (length(token) = 43 AND token NOT GLOB '*[^A-Za-z0-9_-]*'),
  business_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  closed_at TEXT CHECK (closed_at GLOB '????-??-??T??:??:??.???Z'),
  FOREIGN KEY (business_id, document_id) REFERENCES sent_invoices (business_id, document_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX invoice_links_one_open ON invoice_links (business_id, document_id) WHERE closed_at IS NULL;

-- Deleting an invoice looks for its closed links too.
CREATE INDEX invoice_links_invoice ON invoice_links (business_id, document_id);

-- No key to sent_invoices: events stay when the invoices are deleted, as long as the account does.
CREATE TABLE events (
  business_id TEXT NOT NULL REFERENCES businesses (business_id),
  number INTEGER NOT NULL CHECK (number BETWEEN 1 AND 9007199254740991),
  type TEXT NOT NULL CHECK (type <> ''),
  document_id TEXT NOT NULL CHECK (document_id <> ''),
  data TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(data) AND json_type(data) = 'object'),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    CHECK (created_at GLOB '????-??-??T??:??:??.???Z'),
  PRIMARY KEY (business_id, number)
) STRICT;
