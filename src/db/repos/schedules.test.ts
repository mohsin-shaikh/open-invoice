import type { Database } from "sql.js"
import { expect, test } from "vitest"
import { row, rows, update } from "../query.ts"
import { readChanges } from "../replay.ts"
import { ValidationError } from "./common.ts"
import {
  copyDocument,
  deleteDraft,
  documentEventsQuery,
  draftOf,
  getDocument,
  newInvoice,
  restoreDraft,
  saveDraft,
} from "./documents.ts"
import { archiveParty, saveParty } from "./parties.ts"
import {
  archiveSchedule,
  createDueDrafts,
  getSchedule,
  hasDue,
  listSchedules,
  newSchedule,
  occurrences,
  pauseSchedule,
  resumeSchedule,
  saveSchedule,
  scheduleDraft,
  scheduleFromInvoice,
  type ScheduleInput,
  type ScheduleRule,
} from "./schedules.ts"
import { setModule } from "./settings.ts"
import { books } from "./testing.ts"

type Books = Awaited<ReturnType<typeof books>>

const today = "2026-03-15"

async function setup() {
  const set = await books()
  setModule(set.db, "recurring", true)
  return set
}

const input = (set: Books, values: Partial<ScheduleInput> = {}): ScheduleInput => ({
  ...newSchedule(set.db, { party_id: set.client, today }),
  name: "Retainer",
  lines: [{ id: crypto.randomUUID(), item_id: set.item, quantity: "1", unit_price: "100", tax_group_id: set.tax }],
  ...values,
})

const dates = (db: Database, id: string) =>
  rows<{ d: string }>(db, "SELECT schedule_date AS d FROM documents WHERE schedule_id = ? ORDER BY d", [id])
    .map(({ d }) => d)

function refused(db: Database, run: () => unknown, expected: string[]) {
  const seq = readChanges(db).at(-1)!.seq
  try {
    run()
    expect.unreachable("should have been refused")
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error
    expect(error.problems.map(({ field }) => field)).toEqual(expected)
    expect(readChanges(db, seq)).toEqual([])
  }
}

const rule = (frequency: ScheduleRule["frequency"], start_date: string, interval_count = 1) => ({
  frequency,
  start_date,
  interval_count,
})

test.each([
  [rule("monthly", "2026-01-31"), ["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30", "2026-05-31"]],
  [rule("monthly", "2028-01-29"), ["2028-01-29", "2028-02-29", "2028-03-29"]],
  [rule("monthly", "2026-11-30", 3), ["2026-11-30", "2027-02-28", "2027-05-30"]],
  [rule("quarterly", "2028-02-29"), ["2028-02-29", "2028-05-29", "2028-08-29", "2028-11-29", "2029-02-28"]],
  [rule("yearly", "2028-02-29"), ["2028-02-29", "2029-02-28", "2030-02-28", "2031-02-28", "2032-02-29"]],
  [rule("weekly", "2026-12-24", 2), ["2026-12-24", "2027-01-07", "2027-01-21"]],
])("dates are counted from the start: %o", (of, expected) => {
  expect(occurrences(of, { from: of.start_date, count: expected.length })).toEqual(expected)
  expect(occurrences(of, { from: "1990-01-01", count: 1 })).toEqual(expected.slice(0, 1))
  expect(occurrences(of, { from: expected[2], count: 1 })).toEqual([expected[2]])
})

test("the end date is included, and a rule that can't be read has no dates", () => {
  const ending = { ...rule("monthly", "2026-01-31"), end_date: "2026-03-31" }
  expect(occurrences(ending, { from: "2026-01-01", count: 9 })).toEqual(["2026-01-31", "2026-02-28", "2026-03-31"])
  expect(occurrences(ending, { from: "2026-04-01", count: 9 })).toEqual([])
  for (const bad of [rule("monthly", "soon"), rule("monthly", "2026-01-01", 0), rule("weekly", "2026-01-01", 1.5)]) {
    expect(occurrences(bad, { from: "2026-01-01", count: 3 })).toEqual([])
  }
  expect(occurrences(rule("yearly", "9998-01-01"), { from: "9998-01-01", count: 9 })).toHaveLength(2)
})

test("saving refuses what couldn't become an invoice", async () => {
  const set = await setup()
  const { db } = set
  const save = (values: Partial<ScheduleInput>) => () => saveSchedule(db, input(set, values), today)
  refused(db, save({ party_id: null }), ["party_id"])
  refused(db, save({ lines: [] }), ["lines"])
  refused(db, save({ lines: [{ id: "a" }] }), ["lines[0].name", "lines[0].quantity", "lines[0].unit_price"])
  refused(db, save({ start_date: "2025-03-14" }), ["start_date"])
  refused(db, save({ start_date: "2026-02-30" }), ["start_date"])
  refused(db, save({ end_date: "2026-03-14" }), ["end_date"])
  for (const interval_count of [0, 100, 1.5]) refused(db, save({ interval_count }), ["interval_count"])
  refused(db, save({ terms_days: -1 }), ["terms_days"])
  refused(db, save({ lines: [{ id: "a", name: "x", quantity: "1e3", unit_price: "1" }] }), ["lines[0].quantity"])
  refused(
    db,
    save({ lines: [{ id: "a", name: "x", quantity: "999999999999", unit_price: "999999999999" }] }),
    ["lines[0].amount"]
  )
  saveSchedule(db, input(set, { start_date: "2025-03-15", name: "" }), today)
})

test("a new schedule creates a draft for every date that has come, once", async () => {
  const set = await setup()
  const { db, client, tax } = set
  saveParty(db, { id: client, terms_days: 10 })
  const id = saveSchedule(db, input(set, { start_date: "2026-01-31", po_number: "7" }), today)
  expect(hasDue(db, today)).toBe(true)
  const { created, failed } = createDueDrafts(db, today, "sam")
  expect(failed).toEqual([])
  expect(created.map((c) => [c.schedule_id, c.date])).toEqual([
    [id, "2026-01-31"],
    [id, "2026-02-28"],
  ])
  const first = getDocument(db, created[0].document_id)!
  expect(first).toMatchObject({
    type: "invoice",
    status: "draft",
    issue_date: "2026-01-31",
    due_date: "2026-02-10",
    po_number: "7",
    schedule_id: id,
    schedule_date: "2026-01-31",
  })
  expect(first.lines[0]).toMatchObject({ tax_group_id: tax })
  expect(documentEventsQuery(first.id).read(db)).toMatchObject([
    { type: "created_by_schedule", actor: "sam", data: { schedule_id: id, date: "2026-01-31" } },
  ])
  expect(getSchedule(db, id)).toMatchObject({
    state: "active",
    next_date: "2026-03-31",
    last_date: "2026-02-28",
    party_name: "Globex",
    total: first.total,
    invoices: [{}, {}],
  })

  // Nothing due, nothing written; a deleted draft stays deleted.
  deleteDraft(db, created[1].document_id)
  const seq = readChanges(db).at(-1)!.seq
  expect(hasDue(db, today)).toBe(false)
  expect(createDueDrafts(db, today)).toEqual({ created: [], failed: [] })
  expect(readChanges(db, seq)).toEqual([])
  expect(hasDue(db, "2026-03-31")).toBe(true)
})

test("the end date is included, after which the schedule has ended", async () => {
  const set = await setup()
  const { db } = set
  const id = saveSchedule(db, input(set, { start_date: "2026-03-01", frequency: "weekly", end_date: "2026-03-15" }), today)
  expect(createDueDrafts(db, "2026-06-01").created.map((c) => c.date)).toEqual([
    "2026-03-01",
    "2026-03-08",
    "2026-03-15",
  ])
  expect(getSchedule(db, id)).toMatchObject({ state: "ended", next_date: null })
  expect(hasDue(db, "2027-01-01")).toBe(false)
})

test("paused or archived skips what passed; the module off or an archived client only waits", async () => {
  const set = await setup()
  const { db, client } = set
  const id = saveSchedule(db, input(set, { start_date: "2026-04-01" }), today)

  setModule(db, "recurring", false)
  expect(hasDue(db, "2026-05-01")).toBe(false)
  expect(createDueDrafts(db, "2026-05-01").created).toEqual([])
  setModule(db, "recurring", true)
  archiveParty(db, client)
  expect(hasDue(db, "2026-05-01")).toBe(false)
  archiveParty(db, client, "local", false)
  expect(createDueDrafts(db, "2026-05-01").created).toHaveLength(2)

  pauseSchedule(db, id)
  expect(getSchedule(db, id)!.state).toBe("paused")
  expect(createDueDrafts(db, "2026-09-01").created).toEqual([])
  resumeSchedule(db, id, "2026-09-01")
  // A date that is today hasn't passed.
  expect(getSchedule(db, id)).toMatchObject({ state: "active", next_date: "2026-09-01" })
  expect(createDueDrafts(db, "2026-09-01").created).toHaveLength(1)

  archiveSchedule(db, id, true, "2026-09-01")
  expect(getSchedule(db, id)!.state).toBe("archived")
  expect(hasDue(db, "2027-01-01")).toBe(false)
  archiveSchedule(db, id, false, "2026-12-15")
  expect(getSchedule(db, id)).toMatchObject({ state: "active", next_date: "2027-01-01" })
  expect(createDueDrafts(db, "2027-01-01").created).toHaveLength(1)
})

test("undoing a pause or an archive the same day keeps the dates that were waiting", async () => {
  const set = await setup()
  const { db } = set
  const now = new Date()
  const two = (n: number) => String(n).padStart(2, "0")
  const day = `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`
  const start_date = later(day, -40)
  const id = saveSchedule(db, input(set, { start_date }), day)
  archiveSchedule(db, id, true, day)
  archiveSchedule(db, id, false, day)
  pauseSchedule(db, id)
  resumeSchedule(db, id, day)
  expect(getSchedule(db, id)).toMatchObject({ state: "active", next_date: start_date })
})

test("an edit never repeats a date or makes up past ones", async () => {
  const set = await setup()
  const { db } = set
  const id = saveSchedule(db, input(set, { start_date: "2026-03-01" }), today)
  const edit = (values: Partial<ScheduleInput>, on = today) => {
    saveSchedule(db, { ...getSchedule(db, id)!, ...values }, on)
    return getSchedule(db, id)!.next_date
  }
  // Waiting since the 1st: it stays waiting, and dates from then on count.
  expect(edit({ name: "Renamed" })).toBe("2026-03-01")
  expect(edit({ start_date: "2025-06-10" })).toBe("2026-03-10")
  createDueDrafts(db, today)
  expect(getSchedule(db, id)!.next_date).toBe("2026-04-10")

  // Nothing waiting: an earlier start adds nothing before today.
  expect(edit({ start_date: "2026-01-01" })).toBe("2026-04-01")
  expect(edit({ frequency: "weekly" })).toBe("2026-03-19")
  // Never on or before the last date created, even once its draft is gone.
  for (const { id: made } of getSchedule(db, id)!.invoices) deleteDraft(db, made)
  expect(edit({ start_date: "2026-03-03" }, "2026-03-01")).toBe("2026-03-17")
  expect(edit({ start_date: "2026-03-10" }, "2026-03-01")).toBe("2026-03-17")
  expect(edit({ start_date: "2026-05-05" })).toBe("2026-05-05")

  // Extending an ended schedule starts from today.
  expect(edit({ start_date: "2026-05-05", end_date: "2026-05-05" })).toBe("2026-05-05")
  createDueDrafts(db, "2026-05-05")
  expect(getSchedule(db, id)!.state).toBe("ended")
  expect(edit({ end_date: null }, "2026-08-01")).toBe("2026-08-04")
})

test("a schedule that has run for years can still be edited", async () => {
  const set = await setup()
  const { db } = set
  const id = saveSchedule(db, input(set, { start_date: "2025-03-15", frequency: "yearly" }), today)
  saveSchedule(db, { ...getSchedule(db, id)!, name: "Later" }, "2029-01-01")
})

test("one schedule that fails keeps its date and doesn't stop the others", async () => {
  const set = await setup()
  const { db } = set
  const start_date = "2026-01-15"
  const bad = saveSchedule(db, input(set, { start_date }), today)
  const unreadable = saveSchedule(db, input(set, { start_date }), today)
  const good = saveSchedule(db, input(set, { start_date }), today)
  const line = row(db, "SELECT id FROM schedule_lines WHERE schedule_id = ?", [bad])!
  update(db, "schedule_lines", String(line.id), { quantity: "lots" })
  update(db, "schedules", unreadable, { next_date: "2026-01-99" })

  const { created, failed } = createDueDrafts(db, today)
  expect(created.map((c) => c.schedule_id)).toEqual([good, good, good])
  expect(failed.map((f) => f.schedule_id).sort()).toEqual([bad, unreadable].sort())
  expect(failed.find((f) => f.schedule_id === bad)!.message).toMatch(/lines\[0\]\.quantity/)
  expect(dates(db, bad)).toEqual([])
  expect(listSchedules(db).find((s) => s.id === bad)).toMatchObject({ next_date: start_date, total: null })

  update(db, "schedule_lines", String(line.id), { quantity: "2" })
  expect(createDueDrafts(db, today).created.map((c) => c.schedule_id)).toEqual([bad, bad, bad])
})

test("copying a scheduled draft drops the link; restoring keeps it if the date is free", async () => {
  const set = await setup()
  const { db } = set
  const id = saveSchedule(db, input(set, { start_date: today }), today)
  const [{ document_id }] = createDueDrafts(db, today).created
  expect(getDocument(db, copyDocument(db, document_id, today))!.schedule_id).toBeNull()

  const kept = draftOf(getDocument(db, document_id)!)
  // A save that leaves the link out doesn't lose it.
  saveDraft(db, { ...kept, schedule_id: undefined, schedule_date: undefined })
  expect(getDocument(db, document_id)!.schedule_id).toBe(id)
  deleteDraft(db, document_id)
  const back = restoreDraft(db, kept)
  expect(getDocument(db, back)).toMatchObject({ schedule_id: id, schedule_date: today })
  expect(getDocument(db, restoreDraft(db, kept))).toMatchObject({ schedule_id: null, schedule_date: null })
})

test("from an invoice: monthly, from the next month on", async () => {
  const set = await setup()
  const { db, client } = set
  const from = (issue_date: string) => {
    const draft = newInvoice(db, { party_id: client, today: issue_date })
    draft.lines[0] = { ...draft.lines[0], name: "Work", unit_price: "5" }
    return saveDraft(db, { ...draft, po_number: "3", discount: { type: "percent", value: "5" } })
  }
  const invoice = from("2026-03-01")
  const seq = readChanges(db).at(-1)!.seq
  const made = scheduleFromInvoice(db, invoice, today)
  expect(made).toMatchObject({
    party_id: client,
    frequency: "monthly",
    start_date: "2026-04-01",
    end_date: null,
    po_number: "3",
    discount: { type: "percent", value: "5" },
    lines: [{ name: "Work", unit_price: "5" }],
  })
  expect(made.lines[0].id).not.toBe(getDocument(db, invoice)!.lines[0].id)
  expect(readChanges(db, seq)).toEqual([])
  expect(scheduleFromInvoice(db, from("2025-10-15"), today).start_date).toBe("2026-04-15")
  expect(scheduleFromInvoice(db, from("2026-05-20"), today).start_date).toBe("2026-06-20")
  expect(scheduleDraft(db, made, "2026-04-01")).toMatchObject({ issue_date: "2026-04-01", due_date: "2026-05-01" })
  saveSchedule(db, made, today)
})

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const later = (date: string, days: number) =>
  new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10)

/** Opens on random days; with `meddle`, also edits, pauses, resumes and deletes drafts. */
async function randomSchedules(seed: number, meddle: boolean) {
  const set = await setup()
  const { db } = set
  const next = random(seed)
  const int = (max: number) => Math.floor(next() * max)
  const pick = <T>(values: T[]) => values[int(values.length)]
  let now = "2026-01-20"
  const rules = () => {
    const start_date = later(now, int(120) - 80)
    return {
      frequency: pick(["weekly", "monthly", "monthly", "quarterly", "yearly"] as const),
      interval_count: 1 + int(3),
      start_date,
      end_date: next() < 0.3 ? later(start_date, int(300)) : null,
    }
  }
  const ids = Array.from({ length: 8 }, () => saveSchedule(db, input(set, rules()), now))
  const operations = {
    edit: () => {
      const current = getSchedule(db, pick(ids))!
      const changed = pick([rules(), { start_date: later(now, -int(200)) }, { end_date: null }, { name: "x" }])
      saveSchedule(db, { ...current, ...changed }, now)
    },
    pause: () => pauseSchedule(db, pick(ids)),
    resume: () => resumeSchedule(db, pick(ids), now),
    delete: () => {
      const made = pick(rows<{ id: string }>(db, "SELECT id FROM documents"))
      if (made) deleteDraft(db, made.id)
    },
  }

  for (let i = 0; i < 40; i++) {
    now = later(now, int(25))
    if (meddle) {
      try {
        pick(Object.values(operations))()
      } catch (error) {
        if (!(error instanceof ValidationError)) throw error
      }
    }
    expect(createDueDrafts(db, now).failed).toEqual([])
    const seq = row(db, "SELECT max(seq) AS n FROM changes")!.n
    expect(createDueDrafts(db, now).created).toEqual([])
    expect(row(db, "SELECT max(seq) AS n FROM changes")!.n).toBe(seq)
  }

  // Every date ever created, deleted drafts' too.
  const created = rows<{ key: string }>(
    db,
    `SELECT json_extract(data, '$.schedule_id') || ' ' || json_extract(data, '$.date') AS key
     FROM events WHERE type = 'created_by_schedule'`
  ).map(({ key }) => key)
  expect(new Set(created).size).toBe(created.length)
  expect(created.length).toBeGreaterThan(20)
  return { db, ids, now }
}

test("random edits, pauses and deletions never make two invoices for one date", { timeout: 30_000 }, async () => {
  await randomSchedules(1, true)
})

test("left alone, a schedule has exactly one invoice for every date up to today", { timeout: 30_000 }, async () => {
  const { db, ids, now } = await randomSchedules(2, false)
  for (const id of ids) {
    const schedule = getSchedule(db, id)!
    const all = occurrences(schedule, { from: schedule.start_date, count: 1000 })
    expect(dates(db, id)).toEqual(all.filter((date) => date <= now))
    expect(schedule.next_date).toBe(all.find((date) => date > now) ?? null)
  }
})
