import { expect, test } from "vitest"
import { issueDocument, saveDraft } from "../db/repos/documents"
import { archiveSchedule, newSchedule, saveSchedule } from "../db/repos/schedules"
import { setModule } from "../db/repos/settings"
import { books } from "../db/repos/testing"
import { findRecords } from "./findRecords"

test("finds quotes and schedules only while their modules are on", async () => {
  const { db, client } = await books()
  const line = { id: "l", name: "Work", quantity: "1", unit_price: "10" }
  saveDraft(db, {
    id: "q",
    type: "quote",
    party_id: client,
    issue_date: "2026-01-01",
    lines: [line],
  })
  issueDocument(db, "q")
  saveDraft(db, { id: "d", type: "quote", party_id: client, lines: [] })
  const input = newSchedule(db, { party_id: client, today: "2026-01-01" })
  const id = saveSchedule(
    db,
    { ...input, name: "Globex retainer", lines: [{ ...input.lines[0], ...line, id: "s" }] },
    "2026-01-01",
  )
  const paths = (text: string) => findRecords(text).read(db).map((found) => found.path)

  expect(paths("globex")).toEqual([`clients/${client}`])
  setModule(db, "quotes", true)
  setModule(db, "recurring", true)
  expect(paths("globex")).toEqual([`clients/${client}`, "quotes/q", `recurring/${id}`])
  expect(paths("QUO-0001")).toEqual(["quotes/q"])
  expect(findRecords("retain").read(db)).toEqual([
    { id: `schedule:${id}`, label: "Globex retainer", hint: "Recurring invoice", path: `recurring/${id}` },
  ])
  archiveSchedule(db, id, true, "2026-01-02")
  expect(paths("retain")).toEqual([])
})
