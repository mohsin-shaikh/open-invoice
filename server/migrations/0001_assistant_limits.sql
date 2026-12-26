-- The assistant's counts. A code is kept as its SHA-256 hash, never itself.

-- One row for each code: what it has sent in its latest clock minute and UTC day.
CREATE TABLE assistant_uses (
  code_hash TEXT PRIMARY KEY,
  minute INTEGER NOT NULL,
  minute_count INTEGER NOT NULL,
  day INTEGER NOT NULL,
  day_count INTEGER NOT NULL
);

-- One row for each UTC day: the tokens the whole server has used.
CREATE TABLE assistant_tokens (
  day INTEGER PRIMARY KEY,
  tokens INTEGER NOT NULL
);
