// The business an account owns, and leaving. Who the account is comes from Better Auth.

import type { D1Database } from "@cloudflare/workers-types"
import { safely } from "./db.ts"
import { NotFoundError } from "./errors.ts"

const find = (db: D1Database, userId: string) =>
  db.prepare("SELECT business_id FROM businesses WHERE user_id = ?1").bind(userId).first<{ business_id: string }>()

// The account's business, made if it has none. The unique index keeps it to one when two ask together.
export async function ensureBusiness(db: D1Database, userId: string) {
  return safely(async () => {
    let row = await find(db, userId)
    if (!row) {
      await db
        .prepare(
          `INSERT INTO businesses (business_id, name, user_id) VALUES (?1, 'My business', ?2)
           ON CONFLICT (user_id) DO NOTHING`,
        )
        .bind(crypto.randomUUID(), userId)
        .run()
      row = await find(db, userId)
    }
    if (!row) throw new NotFoundError()
    return row.business_id
  })
}

const OWN = "business_id IN (SELECT business_id FROM businesses WHERE user_id = ?1)"

// Everything the account has, in one batch, each table before the ones it points to.
export async function deleteAccount(
  db: D1Database,
  { userId, codeIdentifier, addressHash }: { userId: string; codeIdentifier: string; addressHash: string },
) {
  const gone = (table: string, where: string, value = userId) =>
    db.prepare(`DELETE FROM ${table} WHERE ${where}`).bind(value)
  await safely(() =>
    db.batch([
      gone("events", OWN),
      gone("invoice_emails", OWN),
      gone("cloud_emails", OWN),
      gone("invoice_links", OWN),
      gone("sent_logos", OWN),
      gone("sent_invoices", OWN),
      gone("cloud_sends", OWN),
      gone("businesses", "user_id = ?1"),
      gone('"verification"', "identifier = ?1", codeIdentifier),
      gone("cloud_code_requests", "address_hash = ?1", addressHash),
      gone('"session"', '"userId" = ?1'),
      gone('"account"', '"userId" = ?1'),
      gone('"user"', "id = ?1"),
    ]),
  )
}

export async function deleteExpiredSessions(db: D1Database, time: number) {
  await safely(() => db.prepare('DELETE FROM "session" WHERE "expiresAt" <= ?1').bind(new Date(time).toISOString()).run())
}
