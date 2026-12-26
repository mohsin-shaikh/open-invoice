// What happened to a business's invoices, numbered from 1 with no gaps.

import type { D1Database } from "@cloudflare/workers-types"
import { safely } from "./db.ts"
import { NotFoundError } from "./errors.ts"
import { readWhole } from "./money.ts"

export type NewEvent = { type: string; document_id: string; data?: object }

export type StoredEvent = { number: number; type: string; document_id: string; data: object; created_at: Date }

// An event for an invoice that isn't there takes no number.
const SENT = "EXISTS (SELECT 1 FROM sent_invoices WHERE business_id = ?1 AND document_id = ?2)"

// Returns the event's number.
export async function addEvent(db: D1Database, businessId: string, { type, document_id, data = {} }: NewEvent) {
  const json = JSON.stringify(data)
  // One batch: if the event is refused, the count doesn't go up.
  const [, added] = await safely(() =>
    db.batch<{ number: number }>([
      db
        .prepare(`UPDATE businesses SET last_event = last_event + 1 WHERE business_id = ?1 AND ${SENT}`)
        .bind(businessId, document_id),
      db
        .prepare(
          `INSERT INTO events (business_id, number, type, document_id, data)
           SELECT business_id, last_event, ?3, ?2, ?4 FROM businesses WHERE business_id = ?1 AND ${SENT}
           RETURNING number`,
        )
        .bind(businessId, document_id, type, json),
    ]),
  )
  const [row] = added.results
  if (!row) throw new NotFoundError()
  return readWhole(row.number)
}

export async function eventsAfter(db: D1Database, businessId: string, after: number, limit: number) {
  const { results } = await safely(() =>
    db
      .prepare(
        `SELECT number, type, document_id, data, created_at FROM events
         WHERE business_id = ?1 AND number > ?2 ORDER BY number LIMIT ?3`,
      )
      .bind(businessId, after, limit)
      .all<{ number: number; type: string; document_id: string; data: string; created_at: string }>(),
  )
  return results.map(
    (row): StoredEvent => ({
      ...row,
      number: readWhole(row.number),
      data: JSON.parse(row.data),
      created_at: new Date(row.created_at),
    }),
  )
}
