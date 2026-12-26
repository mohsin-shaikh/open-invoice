import type { D1Database } from "@cloudflare/workers-types"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createLimits } from "./limits.ts"
import { testD1 } from "./testD1.ts"

const START = Date.UTC(2026, 11, 24, 12, 0, 0)
const MIDNIGHT = Date.UTC(2026, 11, 25)
const code = "a".repeat(64)
const other = "b".repeat(64)

let d1: { db: D1Database; close(): Promise<void> }

beforeAll(async () => {
  d1 = await testD1()
})

afterAll(() => d1.close())

beforeEach(async () => {
  await d1.db.batch([d1.db.prepare("DELETE FROM assistant_uses"), d1.db.prepare("DELETE FROM assistant_tokens")])
})

function make({ perMinute = 5, perDay = 100, dailyTokens = 1000 } = {}) {
  const clock = { time: START }
  const limits = createLimits({ db: d1.db, perMinute, perDay, dailyTokens, now: () => clock.time })
  return { clock, limits }
}

const together = (count: number, limits: ReturnType<typeof make>["limits"], codeHash = code) =>
  Promise.all(Array.from({ length: count }, () => limits.take(codeHash)))

const passed = (taken: Awaited<ReturnType<typeof together>>) => taken.filter((one) => one.refused === null).length

const rows = async (table: string) => (await d1.db.prepare(`SELECT * FROM ${table}`).all()).results

describe("the limits in D1", () => {
  it("never lets more than a minute's limit through, however many ask at once", async () => {
    const { limits } = make()
    const taken = await together(40, limits)
    expect(passed(taken)).toBe(5)
    expect(taken.filter((one) => one.refused === "rate")).toHaveLength(35)
    // Refused asks didn't count.
    expect(await rows("assistant_uses")).toMatchObject([{ minute_count: 5, day_count: 5 }])
    expect(passed(await together(10, limits, other))).toBe(5)
  })

  it("never lets more than a day's limit through", async () => {
    const { limits, clock } = make({ perDay: 12 })
    let total = 0
    for (let minute = 0; minute < 4; minute++) {
      clock.time = START + minute * 60_000
      total += passed(await together(20, limits))
    }
    expect(total).toBe(12)
    expect(await limits.take(code)).toEqual({ refused: "rate", wait: (MIDNIGHT - clock.time) / 1000 })
    clock.time = MIDNIGHT
    expect(await limits.take(code)).toEqual({ refused: null })
  })

  it("waits until the clock minute ends", async () => {
    const { limits, clock } = make({ perMinute: 1 })
    clock.time = START + 45_500
    await limits.take(code)
    expect(await limits.take(code)).toEqual({ refused: "rate", wait: 15 })
    clock.time = START + 60_000
    expect(await limits.take(code)).toEqual({ refused: null })
  })

  it("doesn't reopen a minute for a clock that's behind", async () => {
    const { limits, clock } = make({ perMinute: 1 })
    clock.time = START + 60_000
    await limits.take(code)
    clock.time = START + 59_999
    expect((await limits.take(code)).refused).toBe("rate")
  })

  it("counts nothing once the budget is used, and starts again the next day", async () => {
    const { limits, clock } = make()
    await Promise.all([limits.spend(400), limits.spend(400), limits.spend(200)])
    expect(await limits.take(code)).toEqual({ refused: "budget" })
    expect(await rows("assistant_uses")).toEqual([])
    clock.time = MIDNIGHT
    expect(await limits.take(code)).toEqual({ refused: null })
  })

  it("forgets past days", async () => {
    const { limits, clock } = make()
    await limits.take(code)
    await limits.spend(10)
    clock.time = MIDNIGHT
    await limits.spend(20)
    expect(await rows("assistant_uses")).toEqual([])
    expect(await rows("assistant_tokens")).toMatchObject([{ tokens: 20 }])
  })

  it("lets nothing through with a limit of 0", async () => {
    for (const zero of [{ perMinute: 0 }, { perDay: 0 }]) {
      const { limits } = make(zero)
      expect((await limits.take(code)).refused).toBe("rate")
    }
    expect(await rows("assistant_uses")).toEqual([])
  })
})
