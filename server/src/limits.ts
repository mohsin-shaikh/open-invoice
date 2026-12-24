// Per-code limits and the server's daily token budget, kept in memory. Only known codes reach this,
// and each keeps at most perMinute times, so it can't grow without bound.

export const PER_MINUTE = 20
export const PER_DAY = 300

const MINUTE = 60_000
const DAY = 86_400_000

type Use = { recent: number[]; day: number; count: number }

export type Limits = ReturnType<typeof createLimits>

export function createLimits({
  dailyTokens,
  perMinute,
  perDay,
  now,
}: {
  dailyTokens: number
  perMinute: number
  perDay: number
  now: () => number
}) {
  const uses = new Map<string, Use>()
  let tokenDay = 0
  let tokens = 0

  // Days are UTC days since 1970.
  const today = () => Math.floor(now() / DAY)

  function usage(code: string) {
    const found = uses.get(code) ?? { recent: [], day: today(), count: 0 }
    uses.set(code, found)
    if (found.day !== today()) {
      found.day = today()
      found.count = 0
    }
    found.recent = found.recent.filter((time) => time > now() - MINUTE)
    return found
  }

  return {
    // Seconds until the code may ask again, or 0 when it may now. Counts nothing.
    wait(code: string) {
      const { recent, count } = usage(code)
      let until = now()
      // A limit of 0 leaves no earlier time to count from.
      if (recent.length >= perMinute) until = (recent[0] ?? now()) + MINUTE
      if (count >= perDay) until = Math.max(until, (today() + 1) * DAY)
      return Math.ceil((until - now()) / 1000)
    },
    count(code: string) {
      const found = usage(code)
      found.recent.push(now())
      found.count++
    },
    budgetLeft() {
      return (tokenDay === today() ? tokens : 0) < dailyTokens
    },
    spend(amount: number) {
      if (tokenDay !== today()) {
        tokenDay = today()
        tokens = 0
      }
      tokens += amount
    },
  }
}
