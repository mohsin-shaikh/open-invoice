import { screen, waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { today } from "../../core/read"
import { addDays } from "../../db/repos/common"
import { getDocument, listDocuments } from "../../db/repos/documents"
import { listParties } from "../../db/repos/parties"
import {
  archiveSchedule,
  getSchedule,
  listSchedules,
  newSchedule,
  pauseSchedule,
  saveSchedule,
} from "../../db/repos/schedules"
import { setModule } from "../../db/repos/settings"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { ask, call, leave } from "../../test/online"

afterEach(leave)

const schedules = () => readBooks((db) => listSchedules(db).map(({ id }) => getSchedule(db, id)!))
const invoices = () => readBooks((db) => listDocuments(db, { type: "invoice" }).map(({ id }) => getDocument(db, id)!))

type Seeded = { name: string; client?: string; state?: "paused" | "archived" }

async function seed({ on = true, clients = ["Initech"], made = [] as Seeded[] } = {}) {
  await seedBooks({ clients: clients.map((name) => ({ name })) })
  return changeBooks((db) => {
    setModule(db, "recurring", on)
    const parties = listParties(db, { role: "client" })
    return made.map(({ name, client = clients[0], state }) => {
      const id = saveSchedule(
        db,
        {
          ...newSchedule(db, { party_id: parties.find((p) => p.name === client)!.id, today: today() }),
          name,
          start_date: addDays(today(), 10),
          lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100" }],
        },
        today(),
      ) as unknown as string
      if (state === "paused") pauseSchedule(db, id)
      if (state === "archived") archiveSchedule(db, id, true, today())
      return id
    })
  })
}

const states = async () => Object.fromEntries((await schedules()).map((s) => [s.name, s.state]))
const becomes = (expected: Record<string, string>) => waitFor(async () => expect(await states()).toMatchObject(expected))

const done = async (command: string, ...calls: ReturnType<typeof call>[]) => {
  const result = await ask(command, ...calls)
  expect(result.status, result.message).toBe("done")
  expect(screen.queryByRole("alertdialog")).toBeNull()
  return result
}

const create = (args: Record<string, unknown> = {}) =>
  call("create_recurring", { client: "Initech", description: "Retainer", rate: 500, ...args })

describe("create_recurring", () => {
  test("saves a schedule with what was said, and issues nothing", async () => {
    await seed()
    await renderBooks("/invoices")
    const start = addDays(today(), 5)
    await done(
      "bill Initech 500 a quarter",
      create({
        quantity: 2,
        name: "Support",
        frequency: "quarterly",
        every: 2,
        start_date: start,
        end_date: addDays(start, 400),
        terms_days: 7,
        po_number: "PO-9",
      }),
    )
    await waitFor(async () => expect(await schedules()).toHaveLength(1))
    const [found] = await schedules()
    expect(found).toMatchObject({
      name: "Support",
      party_name: "Initech",
      frequency: "quarterly",
      interval_count: 2,
      start_date: start,
      end_date: addDays(start, 400),
      terms_days: 7,
      po_number: "PO-9",
      state: "active",
    })
    expect(found.lines).toMatchObject([{ name: "Retainer", quantity: "2", unit_price: "500" }])
    expect(await invoices()).toEqual([])
  })

  test("starting today, it makes a draft and doesn't issue it", async () => {
    await seed()
    await renderBooks("/recurring")
    await done("bill Initech monthly", create())
    await waitFor(async () => expect(await invoices()).toHaveLength(1))
    expect((await invoices())[0]).toMatchObject({ status: "draft", number: null })
    expect((await schedules())[0]).toMatchObject({ name: "Initech", frequency: "monthly" })
  })

  test.each([
    ["a client who isn't there", ["Initech"], { client: "Globex" }, /couldn't find a client for “Globex”/],
    ["two clients who match", ["Acme East", "Acme West"], { client: "Acme" }, /More than one client matches “Acme”/],
  ])("%s", async (_name, clients, args, message) => {
    await seed({ clients })
    await renderBooks("/invoices")
    const result = await ask("bill them", create(args))
    expect(result.message).toMatch(message)
    expect(await schedules()).toEqual([])
    expect(await readBooks((db) => listParties(db, { role: "client" }))).toHaveLength(clients.length)
  })

  test("a date the form refuses saves nothing", async () => {
    await seed()
    await renderBooks("/invoices")
    const result = await ask("bill Initech", create({ start_date: "2001-01-01" }))
    expect(result.status).not.toBe("done")
    expect(result.message).toMatch(/couldn't be saved/)
    expect(await schedules()).toEqual([])
  })

  test("without a price, or with a date that isn't one, nothing happens", async () => {
    await seed()
    await renderBooks("/invoices")
    await ask("bill Initech", call("create_recurring", { client: "Initech" }))
    await ask("bill Initech", create({ start_date: "next week" }))
    expect(window.location.pathname).toBe("/invoices")
    expect(await schedules()).toEqual([])
  })

  test("module off", async () => {
    await seed({ on: false })
    await renderBooks("/invoices")
    const result = await ask("bill Initech", create())
    expect(result.message).toMatch(/Recurring is switched off/)
    expect(await schedules()).toEqual([])
  })
})

const act = (action: string, name?: string) => call("recurring_action", { action, ...(name ? { name } : {}) })

describe("recurring_action", () => {
  test("pause, resume, archive and restore, by name", async () => {
    await seed({ made: [{ name: "Retainer" }, { name: "Hosting" }] })
    await renderBooks("/invoices")
    await done("pause the retainer", act("pause", "retainer"))
    await becomes({ Retainer: "paused", Hosting: "active" })
    await done("resume it", act("resume", "Retainer"))
    await becomes({ Retainer: "active" })
    await done("archive it", act("archive", "Retainer"))
    await becomes({ Retainer: "archived" })
    await done("restore it", act("restore", "Retainer"))
    await becomes({ Retainer: "active", Hosting: "active" })
  })

  test("by the client's name", async () => {
    await seed({ made: [{ name: "Hosting" }] })
    await renderBooks("/invoices")
    await done("pause Initech's", act("pause", "Initech"))
    await becomes({ Hosting: "paused" })
  })

  test("the one that's open", async () => {
    const [id] = await seed({ made: [{ name: "Retainer" }] })
    await renderBooks(`/recurring/${id}`)
    await done("pause this", act("pause"))
    await becomes({ Retainer: "paused" })
    await done("resume this", act("resume"))
    await becomes({ Retainer: "active" })
  })

  test.each([
    ["resume", "active", /can't be resumed: it's active/],
    ["restore", "active", /can't be restored: it's active/],
  ])("%s one that is %s", async (action, state, message) => {
    await seed({ made: [{ name: "Retainer" }] })
    await renderBooks("/invoices")
    const result = await ask("do it", act(action, "Retainer"))
    expect(result.message).toMatch(message)
    expect(await states()).toEqual({ Retainer: state })
  })

  test("pause one already paused, or archived", async () => {
    await seed({ made: [{ name: "Retainer", state: "paused" }, { name: "Hosting", state: "archived" }] })
    await renderBooks("/invoices")
    expect((await ask("pause", act("pause", "Retainer"))).message).toMatch(/it's paused/)
    expect((await ask("pause", act("pause", "Hosting"))).message).toMatch(/it's archived/)
    expect(await states()).toEqual({ Retainer: "paused", Hosting: "archived" })
  })

  test("not found, two matches, and no name", async () => {
    await seed({ made: [{ name: "Retainer East" }, { name: "Retainer West" }] })
    await renderBooks("/invoices")
    expect((await ask("pause", act("pause", "Hosting"))).message).toMatch(/couldn't find a recurring invoice/)
    expect((await ask("pause", act("pause", "Retainer"))).message).toMatch(/More than one recurring invoice/)
    expect((await ask("pause", act("pause"))).message).toMatch(/Say which recurring invoice/)
    expect(await states()).toEqual({ "Retainer East": "active", "Retainer West": "active" })
  })

  test("module off", async () => {
    await seed({ on: false, made: [{ name: "Retainer" }] })
    await renderBooks("/invoices")
    const result = await ask("pause", act("pause", "Retainer"))
    expect(result.message).toMatch(/Recurring is switched off/)
    expect(await states()).toEqual({ Retainer: "active" })
  })
})
