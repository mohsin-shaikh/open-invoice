-- How many invoices each business sent in its latest UTC day. One row for each, so there's nothing old to
-- clear. Apart from cloud_limits, whose rows are deleted after their hour.
CREATE TABLE cloud_sends (
  business_id TEXT NOT NULL PRIMARY KEY REFERENCES businesses (business_id),
  day INTEGER NOT NULL,
  count INTEGER NOT NULL
) STRICT;
