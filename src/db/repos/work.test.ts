import type { Database } from "sql.js"
import { describe, expect, test } from "vitest"
import { row, rows, update } from "../query.ts"
import { billedWorkQuery, billLines, billWork, linesTotal, unbilledQuery, unbilledTotalsQuery, type BillInput } from "./billing.ts"
import { ValidationError } from "./common.ts"
import {
  copyDocument,
  deleteDraft,
  draftOf,
  getDocument,
  issueDocument,
  newCreditNote,
  restoreDraft,
  saveDraft,
  voidDocument,
  type DocumentDraft,
} from "./documents.ts"
import {
  categoriesQuery,
  deleteExpense,
  mileageAmount,
  restoreExpense,
  saveExpense,
  type ExpenseInput,
} from "./expenses.ts"
import { saveParty } from "./parties.ts"
import { projectQuery, saveProject, archiveProject, type ProjectInput } from "./projects.ts"
import { getSetting, setModule, setSetting } from "./settings.ts"
import { books } from "./testing.ts"
import {
  deleteTime,
  discardTimer,
  formatDuration,
  parseDuration,
  restoreTime,
  runningTimerQuery,
  saveTime,
  startTimer,
  stopTimer,
  timeQuery,
  type TimeInput,
} from "./time.ts"

const today = "2026-12-22"

async function setup() {
  const base = await books()
  const { db, client } = base
  setModule(db, "time", true)
  setModule(db, "expenses", true)
  const project = saveProject(db, project_(client))
  const category = categoriesQuery().read(db).find((c) => c.name === "Travel")!.id
  return { ...base, project, category }
}

const project_ = (party_id: string, values: Partial<ProjectInput> = {}): ProjectInput => ({
  party_id,
  name: "Website",
  hourly_rate: "100",
  currency: null,
  notes: null,
  ...values,
})

const time = (project_id: string, values: Partial<TimeInput> = {}): TimeInput => ({
  project_id,
  entry_date: "2026-12-01",
  minutes: 60,
  description: null,
  hourly_rate: null,
  is_billable: true,
  ...values,
})

const expense = (category_id: string, client_id: string | null, values: Partial<ExpenseInput> = {}): ExpenseInput => ({
  expense_date: "2026-12-02",
  amount: 2500,
  currency: "USD",
  miles: null,
  mileage_rate: null,
  category_id,
  supplier_id: null,
  client_id,
  project_id: null,
  description: null,
  payment_method: null,
  receipt_path: null,
  is_billable: true,
  ...values,
})

function fields(run: () => unknown) {
  try {
    run()
  } catch (error) {
    if (error instanceof ValidationError) return error.problems.map((p) => p.field)
    throw error
  }
  return []
}

const lineOf = (db: Database, table: string, id: string) =>
  row(db, `SELECT document_line_id AS line FROM ${table} WHERE id = ?`, [id])!.line
const changes = (db: Database) => Number(row(db, "SELECT total_changes() AS n")!.n)
const draftNow = (db: Database, id: string) => draftOf(getDocument(db, id)!)

/** A refusal that writes nothing. */
function refused(db: Database, run: () => unknown) {
  const before = changes(db)
  const seq = row(db, "SELECT max(seq) AS n FROM changes")!.n
  const found = fields(run)
  expect(found.length).toBeGreaterThan(0)
  expect(row(db, "SELECT max(seq) AS n FROM changes")!.n).toBe(seq)
  expect(changes(db)).toBe(before)
  return found
}

describe("durations", () => {
  test.each([
    ["1:30", 90],
    ["0:05", 5],
    ["1.5", 90],
    ["2", 120],
    [".25", 15],
    ["90m", 90],
    ["1h 30m", 90],
    ["1h30", 90],
    ["1.5h", 90],
    [" 2H ", 120],
    ["25:00", 1500],
  ])("%s is %i minutes", (typed, minutes) => expect(parseDuration(typed)).toBe(minutes))

  test.each(["", "1:60", "1:5", "abc", "-1", "1h 30x", "m", "1,5", "9".repeat(30)])("%s is nothing", (typed) =>
    expect(parseDuration(typed)).toBeNull()
  )

  test("are shown as hours and minutes", () => {
    expect([0, 5, 90, 1500].map(formatDuration)).toEqual(["0:00", "0:05", "1:30", "25:00"])
  })
})

describe("projects, time and timers", () => {
  test("a rate is the entry's own, else the project's, until billed", async () => {
    const { db, client, project } = await setup()
    const own = saveTime(db, time(project, { hourly_rate: "80" }))
    const shared = saveTime(db, time(project, { minutes: 90 }))
    const read = () => new Map(timeQuery({ projectId: project }).read(db).map((e) => [e.id, e]))
    expect(read().get(own)).toMatchObject({ rate: "80", amount: 8000, currency: "USD" })
    expect(read().get(shared)).toMatchObject({ rate: "100", amount: 15000 })
    const invoice = billWork(db, { party_id: client, currency: "USD", work: { time: [shared], expenses: [] }, time_lines: "project" }, today)
    saveProject(db, { ...project_(client), id: project, hourly_rate: "200" })
    expect(read().get(shared)).toMatchObject({ rate: "100", amount: 15000, document_id: invoice, document_state: "draft" })
    expect(projectQuery(project).read(db)).toMatchObject({
      minutes: { unbilled: 60, billed: 90, not_billable: 0 },
      unbilled_amount: 8000,
      billed_amount: 15000,
    })
    deleteDraft(db, invoice)
    expect(read().get(shared)).toMatchObject({ rate: "200", document_id: null })
  })

  test("billed work and a billed project keep what was billed", async () => {
    const { db, client, project, category } = await setup()
    const other = saveParty(db, { name: "Initech", is_client: true })
    const entry = saveTime(db, time(project))
    const spent = saveExpense(db, expense(category, null, { project_id: project }))
    billWork(db, { party_id: client, currency: "USD", work: { time: [entry], expenses: [spent] }, time_lines: "entry" }, today)
    expect(refused(db, () => saveTime(db, { ...time(project), id: entry, minutes: 61, hourly_rate: "1" }))).toEqual(["minutes", "hourly_rate"])
    expect(refused(db, () => saveExpense(db, { ...expense(category, client, { project_id: project }), id: spent, amount: 1 }))).toEqual(["amount"])
    expect(refused(db, () => deleteTime(db, entry))).toEqual(["id"])
    expect(refused(db, () => deleteExpense(db, spent))).toEqual(["id"])
    expect(refused(db, () => saveProject(db, { ...project_(other), id: project, currency: "EUR" }))).toEqual(["party_id", "currency"])
    // What wasn't billed can still change.
    saveTime(db, { ...time(project), id: entry, description: "Planning" })
    saveExpense(db, { ...expense(category, client, { project_id: project }), id: spent, description: "Taxi", receipt_path: "receipts/a.pdf" })
    saveProject(db, { ...project_(client), id: project, name: "Site" })
  })

  test("a project keeps the currency it got, and moves its unbilled expenses with its client", async () => {
    const { db, category } = await setup()
    const client = saveParty(db, { name: "Euro", is_client: true, currency: "EUR" })
    const other = saveParty(db, { name: "Initech", is_client: true })
    const project = saveProject(db, project_(client))
    const spent = saveExpense(db, expense(category, null, { project_id: project }))
    expect(projectQuery(project).read(db)!.currency).toBe("EUR")
    saveParty(db, { id: client, currency: "GBP" })
    saveProject(db, { ...project_(client), id: project })
    expect(projectQuery(project).read(db)!.currency).toBe("EUR")
    saveProject(db, { ...project_(other), id: project })
    expect(projectQuery(project).read(db)!.currency).toBe("USD")
    expect(row(db, "SELECT client_id FROM expenses WHERE id = ?", [spent])!.client_id).toBe(other)
  })

  test("validation", async () => {
    const { db, client, project, category } = await setup()
    expect(refused(db, () => saveProject(db, { ...project_(""), name: " ", hourly_rate: "x" }))).toEqual(["party_id", "name", "hourly_rate"])
    expect(refused(db, () => saveTime(db, time("", { entry_date: "soon", minutes: 1441 })))).toEqual(["project_id", "entry_date", "minutes"])
    expect(refused(db, () => saveTime(db, time(project, { minutes: 0 })))).toEqual(["minutes"])
    expect(refused(db, () => saveExpense(db, expense("", null, { amount: 0 })))).toEqual(["amount", "category_id", "client_id"])
    expect(refused(db, () => saveExpense(db, expense(category, client, { miles: "3" })))).toEqual(["mileage_rate"])
    const other = saveParty(db, { name: "Initech", is_client: true })
    expect(refused(db, () => saveExpense(db, expense(category, other, { project_id: project })))).toEqual(["client_id"])
    archiveProject(db, project, true)
    expect(refused(db, () => saveTime(db, time(project)))).toEqual(["project_id"])
    expect(refused(db, () => startTimer(db, { project_id: project }, new Date()))).toEqual(["project_id"])
  })

  test("one timer runs at a time, on its local day, and never loses a minute", async () => {
    const { db, client, project } = await setup()
    const start = new Date(2026, 11, 1, 23, 50)
    const first = startTimer(db, { project_id: project, description: " late " }, start)
    expect(runningTimerQuery.read(db)).toMatchObject({ id: first, entry_date: "2026-12-01", description: "late", party_name: "Globex", project_name: "Website", minutes: 0 })
    expect(refused(db, () => saveTime(db, { ...time(project), id: first }))).toEqual(["minutes"])
    expect(refused(db, () => billLines(db, { party_id: client, currency: "USD", work: { time: [first], expenses: [] }, time_lines: "entry" }))).toEqual(["work.time[0]"])
    expect(unbilledQuery({ party_id: client }).read(db)).toEqual([])
    const second = startTimer(db, { project_id: project }, new Date(2026, 11, 2, 0, 20, 40))
    expect(row(db, "SELECT minutes, entry_date FROM time_entries WHERE id = ?", [first])).toEqual({ minutes: 31, entry_date: "2026-12-01" })
    // The clock went back.
    expect(stopTimer(db, new Date(2026, 11, 1))).toEqual({ id: second, minutes: 1 })
    expect(stopTimer(db, new Date())).toBeNull()

    startTimer(db, { project_id: project }, new Date(2026, 11, 1))
    const long = stopTimer(db, new Date(2026, 11, 3))!
    expect(long.minutes).toBe(2880)
    saveTime(db, time(project, { id: long.id, minutes: 2880, description: "kept" }))
    expect(refused(db, () => saveTime(db, time(project, { id: long.id, minutes: 2000 })))).toEqual(["minutes"])

    const third = startTimer(db, { project_id: project }, start)
    const deleted = deleteTime(db, third)
    startTimer(db, { project_id: project }, start)
    expect(refused(db, () => restoreTime(db, deleted))).toEqual(["started_at"])
    discardTimer(db)
    expect(runningTimerQuery.read(db)).toBeNull()
    restoreTime(db, deleted)
    setModule(db, "time", false)
    expect(runningTimerQuery.read(db)).toBeNull()
  })

  test("deleted work comes back under a new ID", async () => {
    const { db, project, client, category } = await setup()
    const entry = saveTime(db, time(project, { description: "x", hourly_rate: "3" }))
    const spent = saveExpense(db, expense(category, client, { miles: "10.5", mileage_rate: "0.70" }))
    const again = restoreTime(db, deleteTime(db, entry))
    const back = restoreExpense(db, deleteExpense(db, spent))
    expect([again === entry, back === spent]).toEqual([false, false])
    expect(timeQuery().read(db)).toMatchObject([{ id: again, description: "x", hourly_rate: "3" }])
    expect(row(db, "SELECT amount, miles FROM expenses WHERE id = ?", [back])).toEqual({ amount: 735, miles: "10.5" })
  })

  test("categories are seeded, and the mileage rate starts empty", async () => {
    const { db } = await setup()
    const categories = categoriesQuery().read(db)
    expect(categories).toHaveLength(22)
    expect(categories.find((c) => c.name === "Meals")!.schedule_c_line).toBe("24b")
    expect(getSetting(db, "mileage_rate")).toBe("")
    expect(refused(db, () => setSetting(db, "mileage_rate", "-1"))).toEqual(["mileage_rate"])
    expect(mileageAmount("0.5", "0.01", "USD")).toBe(1)
  })
})

describe("billing", () => {
  async function work() {
    const base = await setup()
    const { db, project, client, category } = base
    saveParty(db, { id: client, default_tax_group_id: base.tax, exemptions: [] })
    const second = saveProject(db, project_(client, { name: "Support", hourly_rate: null }))
    const entries = [
      saveTime(db, time(project, { entry_date: "2026-12-03", minutes: 10 })),
      saveTime(db, time(project, { entry_date: "2026-12-01", minutes: 10, description: "Kickoff" })),
      saveTime(db, time(project, { entry_date: "2026-12-05", minutes: 10, hourly_rate: "100.00" })),
      saveTime(db, time(second, { entry_date: "2026-12-02", minutes: 45 })),
    ]
    const spent = [
      saveExpense(db, expense(category, client)),
      saveExpense(db, expense(category, client, { miles: "12.345", mileage_rate: "0.725", description: "Site visit", expense_date: "2026-12-03" })),
    ]
    const input: BillInput = { party_id: client, currency: "USD", work: { time: entries, expenses: spent }, time_lines: "project" }
    return { ...base, entries, spent, input }
  }

  test("one line per project and rate, rounded once, and one per expense", async () => {
    const { db, input, entries, tax } = await work()
    const lines = billLines(db, input)
    expect(lines).toMatchObject([
      { name: "Website", quantity: "0.5", unit_price: "100", unit_label: "hours", tax_group_id: tax, description: "Dec 1, 2026; Dec 3, 2026; Dec 5, 2026" },
      { name: "Support", quantity: "0.75", unit_price: null },
      { name: "Travel", quantity: "1", unit_price: "25.00", tax_group_id: null },
      { name: "Site visit", quantity: "12.345", unit_price: "0.725", unit_label: "miles" },
    ])
    expect(lines[0].billed!.time).toEqual([entries[1], entries[0], entries[2]])
    const each = billLines(db, { ...input, time_lines: "entry" })
    expect(each).toHaveLength(6)
    expect(each[0]).toMatchObject({ description: "Kickoff (Dec 1, 2026)", quantity: "0.17" })

    const [group] = unbilledQuery({ party_id: input.party_id }).read(db)
    expect(group.amount).toBe(linesTotal(lines, "USD"))
    expect(unbilledTotalsQuery.read(db)).toEqual([{ party_id: input.party_id, party_name: "Globex", totals: [{ currency: "USD", amount: group.amount }] }])
    const id = billWork(db, input, today)
    const invoice = getDocument(db, id)!
    expect(invoice.subtotal).toBe(group.amount)
    expect(invoice.lines.map((l) => l.amount)).toEqual(lines.map((l) => linesTotal([l], "USD")))
    expect(invoice.lines.map((l) => l.billed)).toMatchObject(lines.map((l) => ({ expenses: l.billed!.expenses })))
    expect(unbilledQuery({ party_id: input.party_id }).read(db)).toEqual([])
    // A time line without a rate can't be issued.
    expect(refused(db, () => issueDocument(db, id))).toEqual(["lines[1].unit_price"])
    expect(billedWorkQuery(input.work).read(db)).toEqual({ time: 4, minutes: 75, expenses: 2 })
  })

  test("adding to a draft keeps its lines, and work of a module that's off isn't listed", async () => {
    const { db, input, entries } = await work()
    const id = billWork(db, { ...input, work: { time: [entries[0]], expenses: [] } }, today)
    expect(unbilledQuery({ party_id: input.party_id }).read(db)[0].drafts).toMatchObject([{ id }])
    expect(billWork(db, { ...input, work: { time: [entries[1]], expenses: [] }, add_to: id }, today)).toBe(id)
    expect(getDocument(db, id)!.lines.map((l) => l.billed!.time)).toEqual([[entries[0]], [entries[1]]])
    expect(refused(db, () => billWork(db, { ...input, work: { time: [entries[0]], expenses: [] }, add_to: id }, today))).toEqual(["work.time[0]"])
    expect(refused(db, () => billWork(db, { ...input, currency: "EUR", work: { time: [], expenses: [] } }, today))).toEqual(["work"])
    setModule(db, "time", false)
    expect(unbilledQuery({ party_id: input.party_id }).read(db)[0].time).toEqual([])
  })

  test("removing a line frees its work, and undo takes it back", async () => {
    const { db, input, spent } = await work()
    const id = billWork(db, input, today)
    const full = draftNow(db, id)
    const travel = full.lines[2]
    const without = { ...full, lines: full.lines.filter((l) => l !== travel) }

    // Saving what's stored changes nothing.
    const before = changes(db)
    saveDraft(db, full)
    expect(changes(db)).toBe(before)
    // Nor does a line without `billed`, or with less than it has, unlink anything.
    saveDraft(db, { ...full, lines: full.lines.map(({ billed: _billed, ...line }) => line) })
    saveDraft(db, { ...full, lines: full.lines.map((line) => ({ ...line, billed: { time: [], expenses: [] } })) })
    expect(lineOf(db, "expenses", spent[0])).toBe(travel.id)

    saveDraft(db, without)
    expect(lineOf(db, "expenses", spent[0])).toBeNull()
    saveDraft(db, full)
    expect(lineOf(db, "expenses", spent[0])).toBe(travel.id)

    // Billed elsewhere in between.
    saveDraft(db, without)
    const other = billWork(db, { ...input, work: { time: [], expenses: [spent[0]] } }, today)
    expect(refused(db, () => saveDraft(db, full))).toEqual(["lines[2].billed"])
    deleteDraft(db, other)
    // Naming work of a line that stays is refused; of a line leaving in the same save, it moves.
    const mileage = without.lines[2]
    expect(refused(db, () => saveDraft(db, { ...without, lines: [{ ...without.lines[0], billed: mileage.billed }, ...without.lines.slice(1)] }))).toEqual(["lines[0].billed"])
    const moved = { ...travel, id: crypto.randomUUID(), billed: mileage.billed }
    saveDraft(db, { ...without, lines: [...without.lines.slice(0, 2), moved] })
    expect(lineOf(db, "expenses", spent[1])).toBe(moved.id)
  })

  test("a deleted draft comes back with all its work or not at all", async () => {
    const { db, input, spent, entries } = await work()
    const id = billWork(db, input, today)
    const draft = draftNow(db, id)
    deleteDraft(db, id)
    expect(lineOf(db, "time_entries", entries[0])).toBeNull()
    const restored = restoreDraft(db, draft)
    expect(draftNow(db, restored).lines.map((l) => l.billed)).toEqual(draft.lines.map((l) => l.billed))

    const again = draftNow(db, restored)
    deleteDraft(db, restored)
    const other = billWork(db, { ...input, work: { time: [], expenses: [spent[0]] } }, today)
    const documents = () => rows(db, "SELECT id FROM documents").length
    const count = documents()
    expect(() => restoreDraft(db, again)).toThrow(/can't be brought back/)
    expect(documents()).toBe(count)
    expect(lineOf(db, "time_entries", entries[0])).toBeNull()
    deleteDraft(db, other)
    deleteExpense(db, spent[0])
    expect(() => restoreDraft(db, again)).toThrow(/can't be brought back/)
  })

  test("client and currency stay while there's billed work", async () => {
    const { db, input } = await work()
    const other = saveParty(db, { name: "Initech", is_client: true })
    const id = billWork(db, input, today)
    const draft = draftNow(db, id)
    expect(refused(db, () => saveDraft(db, { ...draft, party_id: other }))).toEqual(["party_id"])
    expect(refused(db, () => saveDraft(db, { ...draft, party_id: null }))).toEqual(["party_id"])
    expect(refused(db, () => saveDraft(db, { ...draft, currency: "EUR" }))).toEqual(["currency"])
    // Without the lines, both can.
    saveDraft(db, { ...draft, party_id: other, currency: "EUR", lines: [] })
    // And work can't come back onto the wrong client.
    expect(refused(db, () => saveDraft(db, { ...draft, party_id: other }))).toEqual(["party_id"])
  })

  test("copies and credit notes bill nothing, and only invoices can", async () => {
    const { db, input } = await work()
    const id = billWork(db, { ...input, work: { time: [], expenses: input.work.expenses } }, today)
    const copy = copyDocument(db, id, today)
    expect(draftNow(db, copy).lines.every((l) => !l.billed)).toBe(true)
    issueDocument(db, id)
    expect(newCreditNote(db, { document_id: id, today }).lines.every((l) => !l.billed)).toBe(true)
    const quote: DocumentDraft = { ...draftNow(db, id), id: undefined, type: "quote" }
    quote.lines = quote.lines.map((line) => ({ ...line, id: crypto.randomUUID() }))
    expect(fields(() => saveDraft(db, quote))).toContain("lines[0].billed")
  })

  test("voiding frees the work, and triggers hold raw SQL to the rules", async () => {
    const { db, input, entries, spent, project, category, client } = await work()
    const id = billWork(db, { ...input, work: { time: [entries[0]], expenses: [spent[0]] } }, today)
    const loose = saveTime(db, time(project))
    const [first, second] = draftNow(db, id).lines.map((l) => l.id)
    const sql = (text: string, ...params: string[]) => () => db.run(text, params)
    const link = "UPDATE time_entries SET document_line_id = ?, revision = revision + 1 WHERE id = ?"
    expect(sql(link, second, entries[0])).toThrow(/one invoice line/)
    expect(sql("DELETE FROM document_lines WHERE id = ?", first)).toThrow(/FOREIGN KEY/)
    const quote = saveDraft(db, { type: "quote", party_id: client, lines: [{ id: "quoted" }] })
    expect(sql(link, "quoted", loose)).toThrow(/draft invoice/)
    deleteDraft(db, quote)

    issueDocument(db, id)
    expect(sql(link, first, loose)).toThrow(/draft invoice/)
    expect(sql("INSERT INTO expenses (id, organization_id, category_id, expense_date, document_line_id) SELECT 'x', organization_id, ?, '2026-01-01', ? FROM document_lines LIMIT 1", category, first)).toThrow(/draft invoice/)
    for (const set of ["minutes = 1", "entry_date = '2020-01-01'", "hourly_rate = '1'", "is_billable = 0", "document_line_id = NULL"]) {
      expect(sql(`UPDATE time_entries SET ${set}, revision = revision + 1 WHERE id = ?`, entries[0]), set).toThrow(/issued invoice/)
    }
    expect(sql("UPDATE time_entries SET started_at = 'x', revision = revision + 1 WHERE id = ?", entries[0])).toThrow(/running timer can't be billed/)
    for (const set of ["amount = 1", "currency = 'EUR'", "client_id = NULL", "expense_date = '2020-01-01'", "miles = '1'", "is_billable = 0", "document_line_id = NULL"]) {
      expect(sql(`UPDATE expenses SET ${set}, revision = revision + 1 WHERE id = ?`, spent[0]), set).toThrow(/issued invoice/)
    }
    expect(sql("DELETE FROM time_entries WHERE id = ?", entries[0])).toThrow(/issued invoice/)
    expect(sql("DELETE FROM expenses WHERE id = ?", spent[0])).toThrow(/issued invoice/)
    update(db, "expenses", spent[0], { description: "still editable" })

    voidDocument(db, id)
    expect([lineOf(db, "time_entries", entries[0]), lineOf(db, "expenses", spent[0])]).toEqual([null, null])
    expect(sql(link, first, loose)).toThrow(/draft invoice/)
    billWork(db, { ...input, work: { time: [entries[0]], expenses: [spent[0]] } }, today)

    startTimer(db, { project_id: project }, new Date())
    const [on] = rows<{ id: string }>(db, "SELECT id FROM time_entries WHERE started_at IS NOT NULL AND ended_at IS NULL")
    const open = saveDraft(db, { type: "invoice", party_id: client, lines: [{ id: "open" }] })
    expect(sql(link, "open", on.id)).toThrow(/running timer can't be billed/)
    deleteDraft(db, open)
    const timer = "UPDATE time_entries SET started_at = '2026-01-01T00:00:00Z', revision = revision + 1 WHERE id = ?"
    expect(sql(timer, loose)).toThrow(/timer is already running/)
    expect(sql("INSERT INTO time_entries (id, organization_id, project_id, entry_date, started_at) SELECT 'y', organization_id, ?, '2026-01-01', 'x' FROM projects LIMIT 1", project)).toThrow(/timer is already running/)
  })
})

function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

test("random billing never bills work twice or leaves an invoice line without it", async () => {
  const { db, client, project, category } = await setup()
  const next = random(7)
  const pick = <T>(values: T[]) => values[Math.floor(next() * values.length)]
  const some = <T>(values: T[]) => {
    const chosen = values.filter(() => next() < 0.3)
    return chosen.length || !values.length ? chosen : [pick(values)]
  }
  // Kept in the order made, since random IDs would change which record a seed picks.
  const time_: string[] = []
  const spent: string[] = []
  const made: string[] = []
  const open: DocumentDraft[] = []
  const trash: DocumentDraft[] = []
  const deleted: { time: ReturnType<typeof deleteTime>[]; expenses: ReturnType<typeof deleteExpense>[] } = { time: [], expenses: [] }
  const status = (id: string) => row(db, "SELECT status FROM documents WHERE id = ?", [id])?.status
  const withStatus = (wanted: string) => made.filter((id) => status(id) === wanted)
  const alive = (table: string, list: string[]) => list.filter((id) => row(db, `SELECT 1 FROM ${table} WHERE id = ?`, [id]))
  const free = (table: string, list: string[]) => alive(table, list).filter((id) => !lineOf(db, table, id))

  const operations: Record<string, () => unknown> = {
    time: () => time_.push(saveTime(db, time(project, { minutes: 1 + Math.floor(next() * 300), entry_date: `2026-12-0${1 + Math.floor(next() * 9)}`, hourly_rate: pick([null, "75", "33.333"]) }))),
    expense: () => spent.push(saveExpense(db, expense(category, client, { amount: 1 + Math.floor(next() * 9999) }))),
    bill: () => {
      const work = { time: some(free("time_entries", time_)), expenses: some(free("expenses", spent)) }
      const id = billWork(db, { party_id: client, currency: "USD", work, time_lines: pick(["project", "entry"]), add_to: pick([undefined, ...withStatus("draft")]) }, today)
      if (!made.includes(id)) made.push(id)
    },
    // The editor's copy goes stale, as it does while someone else writes.
    openDraft: () => {
      const id = pick(withStatus("draft"))
      if (id) open.push(draftNow(db, id))
    },
    staleSave: () => {
      const draft = pick(open.filter((other) => status(other.id!) === "draft"))
      if (draft) saveDraft(db, draft)
    },
    removeLine: () => {
      const id = pick(withStatus("draft"))
      if (!id) return
      const draft = draftNow(db, id)
      open.push(draft)
      const gone = pick(draft.lines)
      saveDraft(db, { ...draft, lines: draft.lines.filter((line) => line !== gone) })
    },
    deleteDraft: () => {
      const id = pick(withStatus("draft"))
      if (!id) return
      trash.push(draftNow(db, id))
      deleteDraft(db, id)
    },
    restoreDraft: () => {
      if (trash.length) made.push(restoreDraft(db, pick(trash)))
    },
    issue: () => {
      const id = pick(withStatus("draft"))
      if (id && getDocument(db, id)!.lines.length) issueDocument(db, id)
    },
    void: () => {
      const id = pick(withStatus("issued"))
      if (id) voidDocument(db, id)
    },
    deleteWork: () => {
      const entry = pick(alive("time_entries", time_))
      const cost = pick(alive("expenses", spent))
      if (entry && next() < 0.5) deleted.time.push(deleteTime(db, entry))
      else if (cost) deleted.expenses.push(deleteExpense(db, cost))
    },
    restoreWork: () => {
      const entry = deleted.time.pop()
      if (entry) time_.push(restoreTime(db, entry))
      const cost = deleted.expenses.pop()
      if (cost) spent.push(restoreExpense(db, cost))
    },
    raw: () => {
      const table = pick(["time_entries", "expenses"])
      const id = pick(alive(table, table === "expenses" ? spent : time_))
      const line = pick([null, ...rows<{ id: string }>(db, "SELECT id FROM document_lines ORDER BY sort_order, amount, name").map((l) => l.id)])
      if (!id) return
      const set = pick(["document_line_id = ?1", table === "expenses" ? "amount = amount + 1" : "minutes = minutes + 1", "delete"])
      if (set === "delete") db.run(`DELETE FROM ${table} WHERE id = ?`, [id])
      else db.run(`UPDATE ${table} SET ${set}, revision = revision + 1 WHERE id = ?2`, set.includes("?1") ? [line, id] : [null, id])
    },
  }

  // Which lines of an issued invoice must still bill exactly what they billed when issued.
  const issuedWork = new Map<string, string>()
  const billedBy = (id: string) =>
    JSON.stringify(
      ["time_entries", "expenses"].map((table) =>
        rows(db, `SELECT w.id, l.id AS line FROM document_lines l JOIN ${table} w ON w.document_line_id = l.id
          WHERE l.document_id = ? ORDER BY w.id`, [id])
      )
    )

  const done = new Map<string, number>()
  const names = Object.keys(operations)
  let refusals = 0
  for (let i = 0; i < 600; i++) {
    const name = pick(names)
    const seq = row(db, "SELECT max(seq) AS n FROM changes")!.n
    try {
      operations[name]()
      // Only what wrote something counts, but opening a draft writes nothing.
      if (name === "openDraft" || row(db, "SELECT max(seq) AS n FROM changes")!.n !== seq) {
        done.set(name, (done.get(name) ?? 0) + 1)
      }
    } catch (error) {
      const expected = /is empty|isn't a draft|lines |work |issued invoice|draft invoice|one invoice line|FOREIGN KEY|UNIQUE/
      if (!(error instanceof ValidationError) && !expected.test(String(error))) throw error
      // Nothing of a refused operation is kept. A failed raw statement may still count as a change.
      expect(row(db, "SELECT max(seq) AS n FROM changes")!.n).toBe(seq)
      refusals++
    }
    for (const table of ["time_entries", "expenses"]) {
      expect(
        rows(db, `SELECT w.id FROM ${table} w LEFT JOIN document_lines l ON l.id = w.document_line_id
          LEFT JOIN documents d ON d.id = l.document_id
          WHERE w.document_line_id IS NOT NULL
            AND (l.id IS NULL OR d.type <> 'invoice' OR d.status = 'void' OR d.party_id <> ?)`, [client]),
        `${name} at ${i}`
      ).toEqual([])
    }
    for (const id of withStatus("issued")) {
      const now = billedBy(id)
      if (issuedWork.has(id)) expect(now, `${name} at ${i}`).toBe(issuedWork.get(id))
      else issuedWork.set(id, now)
    }
  }
  expect([...done.keys()].sort()).toEqual(names.sort())
  expect(refusals).toBeGreaterThan(20)
  expect(withStatus("void").length).toBeGreaterThan(0)
}, 60_000)
