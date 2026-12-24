import { waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { today } from "../../core/read"
import { listDocuments } from "../../db/repos/documents"
import { categoriesQuery, expensesQuery } from "../../db/repos/expenses"
import { listParties, saveParty } from "../../db/repos/parties"
import { projectsQuery, saveProject } from "../../db/repos/projects"
import { getSetting, setModule } from "../../db/repos/settings"
import { runningTimerQuery, saveTime, startTimer, timeQuery } from "../../db/repos/time"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { ask, call, leave } from "../../test/online"

afterEach(leave)

async function seed({ on = true, projects = ["Website"], timer = false } = {}) {
  await seedBooks({ clients: [{ name: "Initech" }, { name: "Globex" }] })
  await changeBooks((db) => {
    for (const id of ["time", "expenses"] as const) setModule(db, id, true)
    const client = listParties(db, { role: "client" }).find((found) => found.name === "Initech")!.id
    const ids = projects.map((name) => saveProject(db, { party_id: client, name, hourly_rate: "50", currency: null, notes: null }))
    saveParty(db, { name: "Paper Co", is_supplier: true })
    if (timer) startTimer(db, { project_id: ids[0] }, new Date(Date.now() - 60_000))
    if (!on) for (const id of ["time", "expenses"] as const) setModule(db, id, false)
  })
}

const entries = () => readBooks((db) => timeQuery().read(db))
const running = () => readBooks((db) => runningTimerQuery.read(db))
const expenses = () => readBooks((db) => expensesQuery().read(db))
const projects = () => readBooks((db) => projectsQuery({ includeArchived: true }).read(db))

const done = async (command: string, ...calls: ReturnType<typeof call>[]) => {
  const result = await ask(command, ...calls)
  expect(result.status, result.message).toBe("done")
}
const refusedWith = async (words: string, ...calls: ReturnType<typeof call>[]) => {
  const result = await ask("do it", ...calls)
  expect(result.status, result.message).not.toBe("done")
  expect(result.message).toContain(words)
}

describe("start_timer and stop_timer", () => {
  test("starts on the named project with a note, then stops", async () => {
    await seed({ projects: ["Website", "Logo"] })
    await renderBooks("/invoices")
    await done("start", call("start_timer", { project: "logo", note: "sketches" }))
    await waitFor(async () => expect(await running()).toMatchObject({ project_name: "Logo", description: "sketches" }))
    await done("stop", call("stop_timer"))
    await waitFor(async () => expect(await running()).toBeNull())
    expect(await entries()).toHaveLength(1)
  })

  test("with one project, none need be said; a running one is stopped and kept", async () => {
    await seed({ timer: true })
    await renderBooks("/time")
    await done("start", call("start_timer", { note: "more" }))
    await waitFor(async () => expect((await running())?.description).toBe("more"))
    expect(await entries()).toHaveLength(2)
  })

  test("which project, a missing one, and no timer running", async () => {
    await seed({ projects: ["Website", "Logo"] })
    await renderBooks("/invoices")
    await refusedWith("Say which project: ", call("start_timer"))
    await refusedWith("I couldn't find a project called “Rebrand”.", call("start_timer", { project: "Rebrand" }))
    await refusedWith("No timer is running.", call("stop_timer"))
    expect(await entries()).toHaveLength(0)
  })

  test("two projects match", async () => {
    await seed({ projects: ["Website design", "Website hosting"] })
    await renderBooks("/invoices")
    await refusedWith("More than one project matches “website”", call("start_timer", { project: "website" }))
    expect(await running()).toBeNull()
  })

  test.each(["start_timer", "stop_timer"])("%s with Time off", async (name) => {
    await seed({ on: false })
    await renderBooks("/invoices")
    await refusedWith("Time is switched off", call(name))
  })
})

describe("add_time", () => {
  test("adds time with its date, note and billing", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("add", call("add_time", { project: "website", duration: "1h 30m", date: "2026-03-05", note: "fixes", billable: false }))
    await waitFor(async () => expect(await entries()).toHaveLength(1))
    expect((await entries())[0]).toMatchObject({ minutes: 90, entry_date: "2026-03-05", description: "fixes", is_billable: false })
  })

  test("today and billable when not said, with a timer running too", async () => {
    await seed({ timer: true })
    await renderBooks("/invoices")
    await done("add", call("add_time", { duration: "1.5" }))
    await waitFor(async () => expect(await entries()).toHaveLength(2))
    expect((await entries()).find((entry) => !entry.started_at)).toMatchObject({ minutes: 90, entry_date: today(), is_billable: true })
  })

  test("a bad length, a missing project, two matches, and Time off", async () => {
    await seed({ projects: ["Website design", "Website hosting"] })
    await renderBooks("/invoices")
    await refusedWith("isn't a length of time", call("add_time", { duration: "ages" }))
    await refusedWith("I couldn't find a project called “Logo”.", call("add_time", { project: "Logo", duration: "1" }))
    await refusedWith("More than one project matches", call("add_time", { project: "website", duration: "1" }))
    expect(await entries()).toHaveLength(0)
  })

  test("Time off", async () => {
    await seed({ on: false })
    await renderBooks("/invoices")
    await refusedWith("Time is switched off", call("add_time", { duration: "1" }))
  })
})

describe("add_project", () => {
  test("creates one with a rate and currency", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("new project", call("add_project", { client: "globex", name: "Audit", hourly_rate: 80, currency: "eur", notes: "q1" }))
    await waitFor(async () => expect(await projects()).toHaveLength(2))
    expect((await projects()).find((found) => found.name === "Audit")).toMatchObject({
      party_name: "Globex",
      hourly_rate: "80",
      currency: "EUR",
      notes: "q1",
    })
  })

  test("a client that isn't saved, or two, adds nothing", async () => {
    await seed()
    await changeBooks((db) => {
      saveParty(db, { name: "Initech Labs", is_client: true })
      saveParty(db, { name: "Initech Research Labs", is_client: true })
    })
    await renderBooks("/invoices")
    await refusedWith("I couldn't find a client called “Hooli”.", call("add_project", { client: "Hooli", name: "A" }))
    await refusedWith("More than one client matches “labs”", call("add_project", { client: "labs", name: "A" }))
    expect(await projects()).toHaveLength(1)
    expect(await readBooks((db) => listParties(db, { role: "client" }))).toHaveLength(4)
  })

  test("Time off", async () => {
    await seed({ on: false })
    await renderBooks("/invoices")
    await refusedWith("Time is switched off", call("add_project", { client: "Globex", name: "Audit" }))
  })
})

describe("add_expense", () => {
  const category = (id: string) => readBooks((db) => categoriesQuery().read(db).find((found) => found.id === id)!.name)

  test("records an amount with what was said", async () => {
    await seed()
    await renderBooks("/invoices")
    await done(
      "expense",
      call("add_expense", {
        amount: 42.5,
        category: "travel",
        date: "2026-03-05",
        supplier: "paper",
        description: "train",
        payment_method: "card",
        project: "website",
        billable: true,
      }),
    )
    await waitFor(async () => expect(await expenses()).toHaveLength(1))
    const [expense] = await expenses()
    expect(expense).toMatchObject({
      amount: 4250,
      expense_date: "2026-03-05",
      description: "train",
      payment_method: "Card",
      supplier_name: "Paper Co",
      client_name: "Initech",
      project_name: "Website",
      is_billable: true,
    })
    expect(await category(expense.category_id)).toBe("Travel")
  })

  test("records mileage", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("drive", call("add_expense", { miles: 12, rate_per_mile: 0.7 }))
    await waitFor(async () => expect(await expenses()).toHaveLength(1))
    expect((await expenses())[0]).toMatchObject({ miles: "12", mileage_rate: "0.7", amount: 840 })
  })

  test("a rate said for one drive isn't kept for next time", async () => {
    await seed()
    await renderBooks("/invoices")
    const saved = () => readBooks((db) => getSetting(db, "mileage_rate"))
    const before = await saved()
    await done("drive", call("add_expense", { miles: 12, rate_per_mile: 0.7 }))
    await waitFor(async () => expect(await expenses()).toHaveLength(1))
    expect(await saved()).toEqual(before)
  })

  test("needs a category, and never makes up a supplier", async () => {
    await seed()
    await renderBooks("/invoices")
    await refusedWith("Say which category: ", call("add_expense", { amount: 5 }))
    await refusedWith("I couldn't find a category called “Snacks”.", call("add_expense", { amount: 5, category: "Snacks" }))
    await refusedWith("More than one category matches", call("add_expense", { amount: 5, category: "interest" }))
    await refusedWith("I couldn't find a supplier called “Ink Ltd”.", call("add_expense", { amount: 5, category: "Meals", supplier: "Ink Ltd" }))
    expect(await expenses()).toHaveLength(0)
    expect(await readBooks((db) => listParties(db, { role: "supplier" }))).toHaveLength(1)
  })

  test("Expenses off", async () => {
    await seed({ on: false })
    await renderBooks("/invoices")
    await refusedWith("Expenses is switched off", call("add_expense", { amount: 5, category: "Meals" }))
  })
})

describe("bill_work", () => {
  async function seedWork(clients: string[]) {
    await seed()
    await changeBooks((db) => {
      for (const name of clients) {
        const client = listParties(db, { role: "client" }).find((found) => found.name === name)!.id
        const project = saveProject(db, { party_id: client, name: `${name} work`, hourly_rate: "50", currency: null, notes: null })
        saveTime(db, { project_id: project, entry_date: today(), minutes: 60, description: "x", hourly_rate: null, is_billable: true })
      }
    })
  }
  const invoices = () => readBooks((db) => listDocuments(db, { type: "invoice" }))

  test("makes a draft, not issued", async () => {
    await seedWork(["Initech", "Globex"])
    await renderBooks("/invoices")
    await done("bill globex", call("bill_work", { client: "globex", time_lines: "entry" }))
    await waitFor(async () => expect(await invoices()).toHaveLength(1))
    expect((await invoices())[0]).toMatchObject({ status: "draft", party_name: "Globex", total: 5000 })
    expect((await entries()).filter((entry) => entry.document_id)).toHaveLength(1)
  })

  test("the only client with work need not be named", async () => {
    await seedWork(["Initech"])
    await renderBooks("/invoices")
    await done("bill", call("bill_work"))
    await waitFor(async () => expect(await invoices()).toHaveLength(1))
  })

  test("asks which of two currencies, and bills the one said", async () => {
    await seedWork(["Initech"])
    await changeBooks((db) => {
      const client = listParties(db, { role: "client" }).find((found) => found.name === "Initech")!.id
      const project = saveProject(db, { party_id: client, name: "Europe", hourly_rate: "60", currency: "EUR", notes: null })
      saveTime(db, { project_id: project, entry_date: today(), minutes: 60, description: "y", hourly_rate: null, is_billable: true })
    })
    await renderBooks("/invoices")
    await refusedWith("Say which currency.", call("bill_work", { client: "Initech" }))
    await refusedWith("There's no work to bill in GBP.", call("bill_work", { client: "Initech", currency: "GBP" }))
    expect(await invoices()).toHaveLength(0)
    await done("bill", call("bill_work", { client: "Initech", currency: "eur" }))
    await waitFor(async () => expect((await invoices())[0]).toMatchObject({ currency: "EUR", total: 6000 }))
  })

  test("the only currency has to be the one said", async () => {
    await seedWork(["Initech"])
    await renderBooks("/invoices")
    await refusedWith("There's no work to bill in EUR.", call("bill_work", { currency: "EUR" }))
    expect(await invoices()).toHaveLength(0)
    await done("bill", call("bill_work", { currency: "USD" }))
    await waitFor(async () => expect(await invoices()).toHaveLength(1))
  })

  test("which client, one with nothing, and both modules off", async () => {
    await seedWork(["Initech", "Globex"])
    await renderBooks("/invoices")
    await refusedWith("Say which client: ", call("bill_work"))
    await refusedWith("There's nothing to bill for “Hooli”.", call("bill_work", { client: "Hooli" }))
    expect(await invoices()).toHaveLength(0)
  })

  test("Time and Expenses off", async () => {
    await seed({ on: false })
    await renderBooks("/invoices")
    await refusedWith("Time or Expenses is switched off", call("bill_work"))
  })
})
