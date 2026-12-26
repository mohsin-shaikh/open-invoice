// How often a code can be sent and tried, and an invoice sent. Kept in D1, as the assistant's limits are.

import type { D1Database } from "@cloudflare/workers-types"
import { safely } from "../db/db.ts"

const HOUR = 3_600_000
const DAY = 24 * HOUR

// For one business in one UTC day, new or again.
export const SENDS_PER_DAY = 100

export const CODE_LIFE = 600_000
export const CODE_TRIES = 3

// For one clock hour.
export const PER_HOUR = {
  send: { address: 5, network: 20 },
  try: { address: 10, network: 50 },
}

// Counts one, or says how many seconds to wait. The network address comes first, so one that's used up
// can't use up anyone's email address too. A refused one isn't counted.
export async function take(
  db: D1Database,
  kind: keyof typeof PER_HOUR,
  keys: { network: string; address: string },
  time: number,
) {
  const hour = Math.floor(time / HOUR)
  for (const scope of ["network", "address"] as const) {
    const counted = await safely(() =>
      db
        .prepare(
          `INSERT INTO cloud_limits (key, hour, count) VALUES (?1, ?2, 1)
           ON CONFLICT (key) DO UPDATE SET
             count = CASE WHEN excluded.hour > hour THEN 1 ELSE count + 1 END,
             hour = max(hour, excluded.hour)
           WHERE excluded.hour > hour OR count < ?3`,
        )
        .bind(`${kind}:${scope}:${keys[scope]}`, hour, PER_HOUR[kind][scope])
        .run(),
    )
    if (!counted.meta.changes) return Math.ceil(((hour + 1) * HOUR - time) / 1000)
  }
  return null
}

// A new code has all its tries. Old rows are cleared here: the limits above keep both tables small.
export async function newCode(db: D1Database, addressHash: string, time: number) {
  await safely(() =>
    db.batch([
      db
        .prepare(
          `INSERT INTO cloud_codes (address_hash, tries, expires_at) VALUES (?1, 0, ?2)
           ON CONFLICT (address_hash) DO UPDATE SET tries = 0, expires_at = excluded.expires_at`,
        )
        .bind(addressHash, time + CODE_LIFE),
      db.prepare("DELETE FROM cloud_codes WHERE expires_at <= ?1").bind(time),
      db.prepare("DELETE FROM cloud_limits WHERE hour < ?1").bind(Math.floor(time / HOUR)),
    ]),
  )
}

// Whether the address's code may be tried once more. One statement, taken before the code is looked at.
export async function tryCode(db: D1Database, addressHash: string, time: number) {
  const taken = await safely(() =>
    db
      .prepare("UPDATE cloud_codes SET tries = tries + 1 WHERE address_hash = ?1 AND tries < ?2 AND expires_at > ?3")
      .bind(addressHash, CODE_TRIES, time)
      .run(),
  )
  return taken.meta.changes > 0
}

// Counts one invoice sent, or says how many seconds until the next UTC day. A refused one isn't counted.
export async function takeSend(db: D1Database, businessId: string, time: number) {
  const day = Math.floor(time / DAY)
  const counted = await safely(() =>
    db
      .prepare(
        `INSERT INTO cloud_sends (business_id, day, count) VALUES (?1, ?2, 1)
         ON CONFLICT (business_id) DO UPDATE SET
           count = CASE WHEN excluded.day > day THEN 1 ELSE count + 1 END,
           day = max(day, excluded.day)
         WHERE excluded.day > day OR count < ?3`,
      )
      .bind(businessId, day, SENDS_PER_DAY)
      .run(),
  )
  return counted.meta.changes ? null : Math.ceil(((day + 1) * DAY - time) / 1000)
}
