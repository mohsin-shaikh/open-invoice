-- Accounts: Better Auth's four tables, who owns each business, and the counts that limit sign-in.
--
-- The first four are what Better Auth expects for the settings in server/src/cloud/auth.ts, names and types
-- included, so they aren't STRICT. accounts.test.ts fails when a new version expects something else.

CREATE TABLE "user" (
  "id" text NOT NULL PRIMARY KEY,
  "name" text NOT NULL,
  "email" text NOT NULL UNIQUE,
  "emailVerified" integer NOT NULL,
  "image" text,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL
);

CREATE TABLE "session" (
  "id" text NOT NULL PRIMARY KEY,
  "expiresAt" date NOT NULL,
  "token" text NOT NULL UNIQUE,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL,
  "ipAddress" text,
  "userAgent" text,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE
);

CREATE INDEX "session_userId_idx" ON "session" ("userId");

-- Stays empty: there are no passwords or social sign-ins.
CREATE TABLE "account" (
  "id" text NOT NULL PRIMARY KEY,
  "accountId" text NOT NULL,
  "providerId" text NOT NULL,
  "userId" text NOT NULL REFERENCES "user" ("id") ON DELETE CASCADE,
  "accessToken" text,
  "refreshToken" text,
  "idToken" text,
  "accessTokenExpiresAt" date,
  "refreshTokenExpiresAt" date,
  "scope" text,
  "password" text,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL
);

CREATE INDEX "account_userId_idx" ON "account" ("userId");

-- The codes, each under a hash of its address.
CREATE TABLE "verification" (
  "id" text NOT NULL PRIMARY KEY,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expiresAt" date NOT NULL,
  "createdAt" date NOT NULL,
  "updatedAt" date NOT NULL
);

CREATE INDEX "verification_identifier_idx" ON "verification" ("identifier");

-- One business for each account. NULL is a business with no account, and there can be many.
ALTER TABLE businesses ADD COLUMN user_id TEXT REFERENCES "user" ("id");

CREATE UNIQUE INDEX businesses_user ON businesses (user_id);

-- One row for each thing limited: codes sent or tried, by an address or a network address, in its latest
-- clock hour. The key holds a keyed hash, never the address.
CREATE TABLE cloud_limits (
  key TEXT NOT NULL PRIMARY KEY,
  hour INTEGER NOT NULL,
  count INTEGER NOT NULL
) STRICT;

-- How many times the latest code for an address was tried. Counted here first, in one statement, so guesses
-- arriving together can't get past the limit.
CREATE TABLE cloud_codes (
  address_hash TEXT NOT NULL PRIMARY KEY,
  tries INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
) STRICT;
