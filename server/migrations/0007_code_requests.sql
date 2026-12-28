-- Each request for a sign-in code has its own code and tries, so a stranger who asks for someone's address
-- can't replace their code or use up its tries. One row for each request, cleared once it has expired.
-- Nothing is kept as typed: all three hashes are keyed.
CREATE TABLE cloud_code_requests (
  request_hash TEXT NOT NULL PRIMARY KEY,
  address_hash TEXT NOT NULL,
  -- Bound to the request and the address, so a code's hash means nothing in another row.
  code_hash TEXT NOT NULL,
  tries INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;

-- cloud_codes is no longer used. It's emptied but not dropped: the Worker that's running reads it until the
-- new one is deployed, and keeps running if the deploy fails after this migration.
DELETE FROM cloud_codes;
