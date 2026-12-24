import { waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { checkCalls, ONLINE_PAGES, ONLINE_TOOLS } from "@open-invoice/shared"
import { organizationQuery, listSequences, modulesQuery } from "../../db/repos/settings"
import { archiveTaxGroup, listTaxGroups, listTaxRates, saveTaxGroup } from "../../db/repos/taxes"
import { rows } from "../../db/query"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { answer, ask, call, leave } from "../../test/online"
import { startCursor } from "../needle/tools"
import { beginCursor } from "./shared"
import { HANDLERS, mapOnlineCalls } from "./index"

afterEach(leave)

const business = () => readBooks((db) => organizationQuery.read(db))
const taxes = () =>
  readBooks((db) => ({ groups: listTaxGroups(db), rates: listTaxRates(db) }))
const names = (list: { name: string }[]) => list.map(({ name }) => name).sort()

const done = async (command: string, ...calls: ReturnType<typeof call>[]) => {
  const result = await ask(command, ...calls)
  expect(result.status, result.message).toBe("done")
  return result
}

const details = (args: Record<string, unknown>) => call("set_business_details", args)

describe("set_business_details", () => {
  test("every text field, from another page", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    await done(
      "update my business",
      details({
        name: "Acme Works",
        legal_name: "Acme Works LLC",
        tax_id: "12-3456789",
        email: "hi@acme.test",
        phone: "555 0100",
        website: "acme.test",
        address_line1: "1 Main St",
        address_line2: "Suite 2",
        city: "Austin",
        state: "Texas",
        postal_code: "78701",
      }),
    )
    await waitFor(async () =>
      expect(await business()).toMatchObject({
        name: "Acme Works",
        legal_name: "Acme Works LLC",
        tax_id: "12-3456789",
        email: "hi@acme.test",
        phone: "555 0100",
        website: "acme.test",
        address_line1: "1 Main St",
        address_line2: "Suite 2",
        city: "Austin",
        state: "TX",
        postal_code: "78701",
        default_currency: "USD",
      }),
    )
  })

  test("only what was said changes", async () => {
    await seedBooks()
    await renderBooks("/settings/invoices")
    await done("our email", details({ email: "hi@acme.test" }))
    await waitFor(async () => expect(await business()).toMatchObject({ name: "Acme Studio", email: "hi@acme.test" }))
  })

  test("a state that isn't one, or nothing said, changes nothing", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const before = await business()
    const result = await ask("state", details({ state: "Narnia", city: "Cair" }))
    expect(result.message).toMatch(/don't know the state/)
    await ask("nothing", details({}))
    expect(await business()).toEqual(before)
  })
})

const addTax = (args: Record<string, unknown>) => call("add_tax", args)

describe("add_tax", () => {
  test("adds the rate and the tax that charges it", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    await done("add a 7.5% city tax", addTax({ name: "City tax", rate: 7.5, jurisdiction: "city" }))
    await waitFor(async () => expect(names((await taxes()).groups)).toContain("City tax"))
    expect((await taxes()).rates.find((rate) => rate.name === "City tax")).toMatchObject({
      rate: "7.5",
      jurisdiction: "city",
    })
  })

  test("a name that's taken, or a percentage that isn't one", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const before = await taxes()
    expect((await ask("add", addTax({ name: "gst 18%", rate: 18 }))).message).toMatch(/already a tax or rate/)
    expect((await ask("add", addTax({ name: "Odd", rate: -5 }))).message).toMatch(/couldn't be saved/)
    expect(await taxes()).toEqual(before)
  })
})

const archive = (name: string, kind?: string) => call("archive_tax", { name, ...(kind ? { kind } : {}) })

describe("archive_tax", () => {
  test("asks, and archives when allowed", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const pending = ask("stop offering GST", archive("GST"))
    expect(await answer("Allow")).toMatch("Removes the tax GST 18% from new documents")
    expect((await pending).status).toBe("done")
    await waitFor(async () => expect(names((await taxes()).groups)).toEqual([]))
    expect(names((await taxes()).rates)).toEqual(["GST"])
  })

  test("a rate", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const pending = ask("archive the GST rate", archive("GST", "rate"))
    await answer("Allow")
    expect((await pending).status).toBe("done")
    await waitFor(async () => expect((await taxes()).rates).toEqual([]))
    expect(names((await taxes()).groups)).toEqual(["GST 18%"])
  })

  test("refused, nothing changes", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const before = await taxes()
    const pending = ask("archive GST", archive("GST 18%"))
    await answer("Don't allow")
    expect((await pending).status).toBe("failed")
    expect(await taxes()).toEqual(before)
  })

  test("not found, two matches, and already archived", async () => {
    await seedBooks()
    await changeBooks((db) => {
      const [rate] = listTaxRates(db)
      saveTaxGroup(db, { name: "Sales east", rate_ids: [rate.id] })
      saveTaxGroup(db, { name: "Sales west", rate_ids: [rate.id] })
      archiveTaxGroup(db, listTaxGroups(db).find((group) => group.name === "GST 18%")!.id)
    })
    await renderBooks("/invoices")
    const before = await taxes()
    expect((await ask("a", archive("VAT"))).message).toMatch(/no tax in use called “VAT”/)
    expect((await ask("a", archive("Sales"))).message).toMatch(/More than one tax matches/)
    expect((await ask("a", archive("GST 18%"))).message).toMatch(/no tax in use/)
    expect(await taxes()).toEqual(before)
  })
})

// Rule 6: nothing the model can say reaches numbering, modules, files, import or the assistant.
describe("out of reach", () => {
  const banned = /numbering|module|files|backup|restore_books|import|assistant|logo/i
  const mine = ["set_business_details", "add_tax", "archive_tax", "open_report", "open_statement", "export_csv", "create_recurring", "recurring_action"]

  test("no argument of these tools names one", () => {
    for (const name of mine) {
      const tool = ONLINE_TOOLS.find((found) => found.name === name)!
      const properties = (tool.parameters as { properties: Record<string, { enum?: string[] }> }).properties
      for (const [key, value] of Object.entries(properties)) {
        expect(key).not.toMatch(banned)
        for (const choice of value.enum ?? []) expect(choice).not.toMatch(banned)
      }
      expect(HANDLERS[name]).toBeTypeOf("function")
    }
    for (const page of ONLINE_PAGES) expect(page).not.toMatch(banned)
  })

  const pages = ["numbering_settings", "modules_settings", "files_settings", "import_settings", "assistant_settings", "numbering", "modules", "import", "assistant"]

  const fresh = () => {
    const page = { path: "/invoices", labels: [] }
    return beginCursor(startCursor(page), page, new Date())
  }

  test("go_to_page can't be given one", () => {
    for (const page of pages) {
      expect(checkCalls([call("go_to_page", { page })], ONLINE_TOOLS).calls).toEqual([])
      const cursor = fresh()
      expect(mapOnlineCalls([call("go_to_page", { page })], cursor).steps, page).toEqual([])
    }
  })

  test("odd arguments reach none of them", async () => {
    await seedBooks()
    await renderBooks("/invoices")
    const state = () =>
      readBooks((db) => JSON.stringify([listSequences(db), modulesQuery.read(db), organizationQuery.read(db), rows(db, "SELECT * FROM settings")]))
    const before = await state()
    for (const attempt of [
      call("set_business_details", { numbering: "X-1", modules: "stock", logo: "me.png", tax_country: "IN", currency: "EUR" }),
      call("export_csv", { what: "backup" }),
      call("open_report", { report: "../settings/files" }),
    ]) {
      // Past the server's check, as if a model got one through.
      const cursor = fresh()
      expect(mapOnlineCalls([attempt], cursor).steps, attempt.name).toEqual([])
    }
    expect(await state()).toBe(before)
    expect(window.location.pathname).toBe("/invoices")
  })
})
