import { COUNTRY_PACKS, countryPack, type CountryPack } from "@open-invoice/shared"
import { afterEach, expect, test } from "vitest"
import { createDatabase } from "../open.ts"
import { recordTables, rows, update } from "../query.ts"
import { readChanges, replayChanges } from "../replay.ts"
import { issued, loadSql, newDatabase } from "../testing.ts"
import { ValidationError } from "./common.ts"
import { getDocument, issueDocument, saveDraft } from "./documents.ts"
import { getParty, partyTaxIdProblem, saveParty } from "./parties.ts"
import { exportQuery, taxQuery } from "./reports.ts"
import { getOrganization, getSetting, seed, updateOrganization } from "./settings.ts"
import { listTaxRates, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

const packs = COUNTRY_PACKS as CountryPack[]
afterEach(() => {
  packs.length = 1
})

// A second country, so a change between two supported ones can be tried.
const addPack = () =>
  packs.push({ ...countryPack("US"), code: "ZZ", name: "Testland", currency: "EUR", paper_size: "a4" })

const problems = (run: () => unknown) => {
  try {
    run()
  } catch (error) {
    if (error instanceof ValidationError) return error.problems.map(({ field, message }) => `${field} ${message}`)
    throw error
  }
  return []
}

type Books = Awaited<ReturnType<typeof books>>

const invoice = ({ db, client, tax }: Books) => {
  const id = saveDraft(db, {
    type: "invoice",
    party_id: client,
    issue_date: "2026-03-10",
    due_date: "2026-04-10",
    lines: [{ id: crypto.randomUUID(), name: "Work", quantity: "1", unit_price: "100", tax_group_id: tax }],
  })
  issueDocument(db, id)
  return id
}

test("new books take the country's currency and categories, and write no paper size for the US", async () => {
  const db = createDatabase(await loadSql())
  seed(db)
  expect(getOrganization(db)).toMatchObject({ tax_country: "US", default_currency: "USD", tax_id: null })
  expect(rows(db, "SELECT key FROM settings")).toEqual([{ key: "modules" }])
  const categories = rows(db, "SELECT name, schedule_c_line AS line FROM expense_categories")
  expect(categories).toHaveLength(countryPack("US").expense_categories.length)
  expect(categories).toContainEqual({ name: "Meals", line: "24b" })
})

test("another country's paper size and currency are stored, and a given currency wins", async () => {
  addPack()
  const SQL = await loadSql()
  const own = createDatabase(SQL)
  seed(own, { country: "ZZ" })
  expect(getOrganization(own)).toMatchObject({ tax_country: "ZZ", default_currency: "EUR" })
  expect(getSetting(own, "paper_size")).toBe("a4")

  const given = createDatabase(SQL)
  seed(given, { country: "ZZ", currency: "GBP" })
  expect(getOrganization(given).default_currency).toBe("GBP")

  expect(() => seed(createDatabase(SQL), { country: "XX" })).toThrow("no country pack")
})

test("only a country with a pack is accepted", async () => {
  const { db } = await books()
  expect(problems(() => updateOrganization(db, { tax_country: "XX" }))).toEqual([
    "tax_country isn't a supported country",
  ])
  expect(getOrganization(db).tax_country).toBe("US")
})

test("the tax country is fixed once a document is issued, though saving the same one is fine", async () => {
  addPack()
  const made = await books()
  updateOrganization(made.db, { tax_country: "ZZ" })
  updateOrganization(made.db, { tax_country: "US" })
  invoice(made)
  expect(problems(() => updateOrganization(made.db, { tax_country: "ZZ" }))).toEqual([
    "tax_country can't change once a document is issued",
  ])
  updateOrganization(made.db, { tax_country: "US", name: "Acme Two" })
  expect(getOrganization(made.db)).toMatchObject({ tax_country: "US", name: "Acme Two" })
})

test("a party's tax ID is trimmed, and empty is stored as none", async () => {
  const { db, client } = await books()
  saveParty(db, { id: client, tax_id: "  98-7654321 " })
  expect(getParty(db, client)!.tax_id).toBe("98-7654321")
  saveParty(db, { id: client, name: "Globex Corp" })
  expect(getParty(db, client)!.tax_id).toBe("98-7654321")
  saveParty(db, { id: client, tax_id: "   " })
  expect(getParty(db, client)!.tax_id).toBeNull()
})

test("a tax ID written like a Social Security number is refused, and nothing is saved", async () => {
  const { db, client } = await books()
  const message = "looks like a Social Security number. The books aren't encrypted, so those aren't kept"
  expect(problems(() => saveParty(db, { id: client, tax_id: " 123-45-6789 " }))).toEqual([`tax_id ${message}`])
  expect(getParty(db, client)!.tax_id).toBeNull()
  expect(readChanges(db).some((change) => change.data?.includes("123-45-6789"))).toBe(false)
  for (const fine of ["123456789", "12-3456789", "123-456-789", "GB 123-45-6789", "", null]) {
    expect(partyTaxIdProblem(fine)).toBeNull()
  }
  saveParty(db, { id: client, tax_id: "123456789" })
  expect(getParty(db, client)!.tax_id).toBe("123456789")
  // The business's own isn't checked.
  updateOrganization(db, { tax_id: "123-45-6789" })
})

test("an issued document keeps the tax IDs and tax country it was issued with", async () => {
  const made = await books()
  const { db, client } = made
  updateOrganization(db, { tax_id: "12-3456789" })
  saveParty(db, { id: client, tax_id: "98-7654321" })
  const id = invoice(made)
  updateOrganization(db, { tax_id: "11-1111111" })
  saveParty(db, { id: client, tax_id: "22-2222222" })
  expect(getDocument(db, id)).toMatchObject({
    organization_snapshot: { tax_id: "12-3456789", tax_country: "US" },
    party_snapshot: { tax_id: "98-7654321" },
  })
  const draft = saveDraft(db, { type: "invoice", party_id: client, lines: [] })
  expect(getDocument(db, draft)).toMatchObject({
    organization_snapshot: { tax_id: "11-1111111", tax_country: "US" },
    party_snapshot: { tax_id: "22-2222222" },
  })
})

test("a tax rate's level must be one of the country's", async () => {
  const { db, rates } = await books()
  const message = ["jurisdiction isn't a tax level of this country"]
  expect(problems(() => saveTaxRate(db, { name: "Parish", rate: "1", jurisdiction: "parish" }))).toEqual(message)
  expect(problems(() => saveTaxRate(db, { id: rates[0], jurisdiction: "" }))).toEqual(message)
  expect(listTaxRates(db)).toHaveLength(3)
  saveTaxRate(db, { name: "Other", rate: "1", jurisdiction: "other" })
  saveTaxRate(db, { name: "Left out", rate: "1" })
})

test("a level the country doesn't have sorts last and still adds up", async () => {
  const made = await books()
  const { db, rates } = made
  // Sorts before "state" by name, so only the pack's order can put it last.
  db.run("UPDATE tax_rates SET jurisdiction = 'borough', revision = revision + 1 WHERE id = ?", [rates[0]])
  const id = invoice(made)
  expect(getDocument(db, id)!.lines[0].taxes.map((tax) => tax.jurisdiction)).toEqual(["county", "city", "borough"])

  const period = { from: "2026-01-01", to: "2026-12-31" }
  const report = taxQuery({ report: "tax", currency: "USD", basis: "invoiced", ...period }).read(db)
  expect(report.rates.map((rate) => rate.jurisdiction)).toEqual(["county", "city", "borough"])
  expect(report.jurisdictions.map((level) => level.jurisdiction)).toEqual(["county", "city", "borough"])
  const sum = report.jurisdictions.reduce((total, level) => total + level.tax.amount, 0)
  expect(sum).toBe(report.total.tax.amount)
  expect(sum).toBe(getDocument(db, id)!.tax_total)

  const tables = exportQuery(period, "invoiced", "2026-12-31").read(db)
  const column = (name: string, header: string) => {
    const [headers, ...body] = tables.find((table) => table.name === name)!.rows
    return body.map((cells) => cells[headers.indexOf(header)])
  }
  expect(column("line-taxes", "Jurisdiction")).toEqual(["county", "city", "borough"])
  expect(column("sales-tax-by-rate-usd", "Jurisdiction")).toEqual(["county", "city", "borough"])
})

test("the export has each party's tax ID beside the 1099 mark", async () => {
  const { db, client } = await books()
  saveParty(db, { id: client, tax_id: "98-7654321" })
  const tables = exportQuery({ from: "2026-01-01", to: "2026-12-31" }, "invoiced", "2026-12-31").read(db)
  const [headers, first] = tables.find((table) => table.name === "clients-and-suppliers")!.rows
  const at = headers.indexOf("1099 contractor")
  expect(headers[at + 1]).toBe("Tax ID")
  expect(first[at + 1]).toBe("98-7654321")
})

test("replaying the changes gives the same tax IDs, tax country and levels", async () => {
  addPack()
  const source = await newDatabase()
  update(source, "organizations", "org", { tax_country: "ZZ", tax_id: "12-3456789" })
  const client = saveParty(source, { name: "Globex", is_client: true, tax_id: "98-7654321" })
  update(source, "organizations", "org", { tax_country: "US" })
  source.run("INSERT INTO tax_rates (id, organization_id, name, rate, jurisdiction) VALUES ('r', 'org', 'R', '1', 'parish')")
  issued(source, "invoice", { party_id: client })

  const copy = createDatabase(await loadSql())
  replayChanges(copy, readChanges(source))
  for (const table of recordTables(source)) {
    const all = `SELECT * FROM ${table} ORDER BY id`
    expect(rows(copy, all), table).toEqual(rows(source, all))
  }
})
