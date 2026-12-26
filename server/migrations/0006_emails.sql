-- Each email of an invoice to its client, kept under the ID the app made for it, so it's sent at most once.
-- No address is kept here: it goes to the one the invoice was sent with.
CREATE TABLE invoice_emails (
  business_id TEXT NOT NULL,
  email_id TEXT NOT NULL CHECK (email_id <> ''),
  document_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'sending' CHECK (status IN ('sending', 'sent', 'failed')),
  -- Cloudflare's ID, by which a bounce is matched.
  message_id TEXT CHECK (message_id <> ''),
  pdf INTEGER NOT NULL DEFAULT 0 CHECK (pdf IN (0, 1)),
  -- A short code of ours, never a message.
  error TEXT CHECK (error <> '' AND length(error) <= 40),
  -- The UTC day, by which the limits count.
  day INTEGER NOT NULL,
  asked_at TEXT NOT NULL CHECK (asked_at GLOB '????-??-??T??:??:??.???Z'),
  finished_at TEXT CHECK (finished_at GLOB '????-??-??T??:??:??.???Z'),
  bounced_at TEXT CHECK (bounced_at GLOB '????-??-??T??:??:??.???Z'),
  complained_at TEXT CHECK (complained_at GLOB '????-??-??T??:??:??.???Z'),
  PRIMARY KEY (business_id, email_id),
  FOREIGN KEY (business_id, document_id) REFERENCES sent_invoices (business_id, document_id) ON DELETE CASCADE
) STRICT;

CREATE UNIQUE INDEX invoice_emails_message ON invoice_emails (message_id) WHERE message_id IS NOT NULL;

-- For an invoice's limit, and for deleting with it.
CREATE INDEX invoice_emails_invoice ON invoice_emails (business_id, document_id, day);

-- How many emails each business asked for in its latest UTC day. Apart from the rows above, which turning
-- the cloud off deletes: that mustn't start the count again.
CREATE TABLE cloud_emails (
  business_id TEXT NOT NULL PRIMARY KEY REFERENCES businesses (business_id),
  day INTEGER NOT NULL,
  count INTEGER NOT NULL
) STRICT;
