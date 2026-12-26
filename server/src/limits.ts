// Per-code limits and the server's daily token budget, kept in D1: a Worker's memory is neither shared
// nor kept. Only known codes reach this, and only their hashes are stored.

import type { D1Database } from "@cloudflare/workers-types"

export const PER_MINUTE = 20
export const PER_DAY = 300

const MINUTE = 60_000
const DAY = 86_400_000

// A refusal for the rate says how many seconds to wait.
export type Taken = { refused: null } | { refused: "rate"; wait: number } | { refused: "budget" }

export type Limits = {
  // Counts the command if the code may send it and there's budget left. A refused one isn't counted.
  take(codeHash: string): Promise<Taken>
  spend(tokens: number): Promise<void>
}

// For the eval, which runs in plain Node with no database and measures the model, not the limits.
export const NO_LIMITS: Limits = {
  take: async () => ({ refused: null }),
  spend: async () => {},
}

export function createLimits({
  db,
  dailyTokens,
  perMinute,
  perDay,
  now,
}: {
  db: D1Database
  dailyTokens: number
  perMinute: number
  perDay: number
  now: () => number
}): Limits {
  return {
    async take(codeHash) {
      const time = now()
      // Clock minutes and UTC days since 1970.
      const minute = Math.floor(time / MINUTE)
      const day = Math.floor(time / DAY)
      // One statement, so commands arriving together can't all pass on the same count. A command whose
      // clock is behind the row's counts towards the row's minute and day.
      const counted = await db
        .prepare(
          `INSERT INTO assistant_uses (code_hash, minute, minute_count, day, day_count)
           SELECT ?1, ?2, 1, ?3, 1
           WHERE ?4 > 0 AND ?5 > 0
             AND coalesce((SELECT tokens FROM assistant_tokens WHERE day = ?3), 0) < ?6
           ON CONFLICT (code_hash) DO UPDATE SET
             minute_count = CASE WHEN excluded.minute > minute THEN 1 ELSE minute_count + 1 END,
             minute = max(minute, excluded.minute),
             day_count = CASE WHEN excluded.day > day THEN 1 ELSE day_count + 1 END,
             day = max(day, excluded.day)
           WHERE (excluded.minute > minute OR minute_count < ?4)
             AND (excluded.day > day OR day_count < ?5)`,
        )
        .bind(codeHash, minute, day, perMinute, perDay, dailyTokens)
        .run()
      if (counted.meta.changes) return { refused: null }

      // Only to say why. The code's own limit comes before the budget.
      const used = await db
        .prepare("SELECT minute, minute_count, day, day_count FROM assistant_uses WHERE code_hash = ?1")
        .bind(codeHash)
        .first<{ minute: number; minute_count: number; day: number; day_count: number }>()
      let until = time
      if (perMinute === 0 || (used && used.minute >= minute && used.minute_count >= perMinute))
        until = (minute + 1) * MINUTE
      if (perDay === 0 || (used && used.day >= day && used.day_count >= perDay)) until = (day + 1) * DAY
      const wait = Math.ceil((until - time) / 1000)
      return wait ? { refused: "rate", wait } : { refused: "budget" }
    },

    async spend(tokens) {
      const day = Math.floor(now() / DAY)
      // Past days are never read again. Both tables stay small, so clearing them here costs little.
      await db.batch([
        db
          .prepare(
            `INSERT INTO assistant_tokens (day, tokens) VALUES (?1, ?2)
             ON CONFLICT (day) DO UPDATE SET tokens = tokens + excluded.tokens`,
          )
          .bind(day, tokens),
        db.prepare("DELETE FROM assistant_tokens WHERE day < ?1").bind(day),
        db.prepare("DELETE FROM assistant_uses WHERE day < ?1").bind(day),
      ])
    },
  }
}
