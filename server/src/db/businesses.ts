// The accounts.

import type { D1Database } from "@cloudflare/workers-types"
import { safely } from "./db.ts"
import { BusinessStoppedError, NotFoundError } from "./errors.ts"

export async function createBusiness(db: D1Database, name: string) {
  const businessId = crypto.randomUUID()
  await safely(() =>
    db.prepare("INSERT INTO businesses (business_id, name) VALUES (?1, ?2)").bind(businessId, name).run(),
  )
  return businessId
}

// Its links stop working and it can't send. Stopping it again keeps the first time.
export async function stopBusiness(db: D1Database, businessId: string) {
  const row = await safely(() =>
    db
      .prepare(
        `UPDATE businesses SET stopped_at = coalesce(stopped_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         WHERE business_id = ?1 RETURNING 1`,
      )
      .bind(businessId)
      .first(),
  )
  if (!row) throw new NotFoundError()
}

// Whether a business can send, from a row with its `stopped`. No row is no business.
export function mustSend<T extends { stopped: number }>(row: T | null | undefined): T {
  if (!row) throw new NotFoundError()
  if (row.stopped) throw new BusinessStoppedError()
  return row
}

// Only tells. What writes has this condition inside its own SQL, since a business can be stopped in between.
export async function checkCanSend(db: D1Database, businessId: string) {
  mustSend(
    await safely(() =>
      db
        .prepare("SELECT stopped_at IS NOT NULL AS stopped FROM businesses WHERE business_id = ?1")
        .bind(businessId)
        .first<{ stopped: number }>(),
    ),
  )
}
