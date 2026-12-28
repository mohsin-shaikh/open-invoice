// How often a code can be sent and tried, and an invoice sent. Kept in D1, as the assistant's limits are.

import type { D1Database } from "@cloudflare/workers-types"
import { safely } from "../db/db.ts"

const HOUR = 3_600_000
const DAY = 24 * HOUR

// For one business in one UTC day, new or again.
export const SENDS_PER_DAY = 100

export const CODE_LIFE = 600_000
export const CODE_TRIES = 3

// For one clock hour. A browser that signed in to the address before has its own count, and skips the pair's
// and the address's, so strangers can't use up what its owner has. Tries have none for an address: that
// locked its owner out, and the codes sent already hold guessing down.
export const PER_HOUR = {
  send: { network: 20, pair: 3, address: 10, browser: 5 },
  try: { network: 50 },
}

type Count = [key: string, limit: number]

// Network and address are keyed hashes. The narrower counts come first, so one that's used up can't use up
// the wider ones.
export function sendCounts(network: string, address: string, browser: string | null): Count[] {
  const { send } = PER_HOUR
  const first: Count = [`send:network:${network}`, send.network]
  if (browser) return [first, [`send:browser:${browser}:${address}`, send.browser]]
  return [first, [`send:pair:${network}:${address}`, send.pair], [`send:address:${address}`, send.address]]
}

export const tryCounts = (network: string): Count[] => [[`try:network:${network}`, PER_HOUR.try.network]]

// Counts one in each, or says how many seconds to wait. A count that refuses doesn't go up, and the ones
// after it aren't touched.
export async function take(db: D1Database, counts: Count[], time: number) {
  const hour = Math.floor(time / HOUR)
  for (const [key, limit] of counts) {
    const counted = await safely(() =>
      db
        .prepare(
          `INSERT INTO cloud_limits (key, hour, count) VALUES (?1, ?2, 1)
           ON CONFLICT (key) DO UPDATE SET
             count = CASE WHEN excluded.hour > hour THEN 1 ELSE count + 1 END,
             hour = max(hour, excluded.hour)
           WHERE excluded.hour > hour OR count < ?3`,
        )
        .bind(key, hour, limit)
        .run(),
    )
    if (!counted.meta.changes) return Math.ceil(((hour + 1) * HOUR - time) / 1000)
  }
  return null
}

// Old rows are cleared here: the limits above keep both tables small.
export async function newCode(
  db: D1Database,
  { request, address, code }: { request: string; address: string; code: string },
  time: number,
) {
  await safely(() =>
    db.batch([
      db
        .prepare(
          `INSERT INTO cloud_code_requests (request_hash, address_hash, code_hash, tries, expires_at)
           VALUES (?1, ?2, ?3, 0, ?4)`,
        )
        .bind(request, address, code, time + CODE_LIFE),
      db.prepare("DELETE FROM cloud_code_requests WHERE expires_at <= ?1").bind(time),
      db.prepare("DELETE FROM cloud_limits WHERE hour < ?1").bind(Math.floor(time / HOUR)),
    ]),
  )
}

// Counts a try at this request's code and gives its hash, or null when there's none to try. One statement,
// taken before the code is compared, so guesses arriving together can't get past the limit.
export async function tryCode(db: D1Database, request: string, address: string, time: number) {
  const row = await safely(() =>
    db
      .prepare(
        `UPDATE cloud_code_requests SET tries = tries + 1
         WHERE request_hash = ?1 AND address_hash = ?2 AND tries < ?3 AND expires_at > ?4
         RETURNING code_hash`,
      )
      .bind(request, address, CODE_TRIES, time)
      .first<{ code_hash: string }>(),
  )
  return row?.code_hash ?? null
}

// Uses the code up. Of two that arrive together, one gets true.
export async function useCode(db: D1Database, request: string) {
  const row = await safely(() =>
    db.prepare("DELETE FROM cloud_code_requests WHERE request_hash = ?1 RETURNING request_hash").bind(request).first(),
  )
  return row !== null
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
