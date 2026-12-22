import { expect, test } from "vitest"
import { readChanges } from "../replay.ts"
import { omit, ValidationError } from "./common.ts"
import { getItem, listItems, saveItem } from "./items.ts"
import { archiveParty, getParty, listParties, saveParty } from "./parties.ts"
import { getSetting, getOrganization, setModule, setSetting, updateOrganization } from "./settings.ts"
import { getTaxGroup, listTaxRates, saveTaxGroup, saveTaxRate } from "./taxes.ts"
import { books } from "./testing.ts"

test("a new database has one organization, the settings' defaults and no modules", async () => {
  const { db } = await books()
  expect(getOrganization(db)).toMatchObject({ name: "Acme", default_currency: "USD" })
  expect(getSetting(db, "modules")).toEqual([])
  expect(getSetting(db, "terms_days")).toBe(30)
  setSetting(db, "modules", ["quotes"])
  setSetting(db, "terms_days", 15)
  expect([getSetting(db, "modules"), getSetting(db, "terms_days")]).toEqual([["quotes"], 15])
  expect(() => updateOrganization(db, { default_currency: "dollars" })).toThrow(ValidationError)
})

test("one module changes at a time, in module order, keeping ids it doesn't know", async () => {
  const { db } = await books()
  setSetting(db, "modules", ["stock", "payroll" as never])
  setModule(db, "quotes", true)
  expect(getSetting(db, "modules")).toEqual(["quotes", "stock", "payroll"])
  setModule(db, "stock", false)
  setModule(db, "stock", false)
  expect(getSetting(db, "modules")).toEqual(["quotes", "payroll"])
})

test("saving a party, item or group as it is writes nothing", async () => {
  const { db, client, item, tax, rates } = await books()
  const seq = readChanges(db).at(-1)!.seq
  saveParty(db, omit(getParty(db, client)!, "archived_at"))
  saveItem(db, omit(getItem(db, item)!, "archived_at"))
  saveTaxGroup(db, { id: tax, name: "Austin", rate_ids: rates })
  updateOrganization(db, { name: "Acme" })
  expect(readChanges(db, seq)).toEqual([])
})

test("child lists are replaced, rates keep their order and archived records are hidden", async () => {
  const { db, client, item, tax, rates } = await books()
  saveParty(db, { id: client, contacts: [{ name: "Scorpio" }], addresses: [] })
  expect(getParty(db, client)).toMatchObject({
    name: "Globex",
    contacts: [{ name: "Scorpio" }],
    addresses: [],
    exemptions: [{ state: "TX" }],
  })
  saveItem(db, { id: item, prices: [{ currency: "EUR", unit_price: "100" }] })
  expect(listItems(db)[0].prices).toEqual([{ currency: "EUR", unit_price: "100" }])
  saveTaxGroup(db, { id: tax, rate_ids: [rates[2], rates[0]] })
  expect(getTaxGroup(db, tax)!.rates.map((r) => r.name)).toEqual(["City", "State"])
  expect(listTaxRates(db)).toHaveLength(3)

  archiveParty(db, client)
  expect(listParties(db)).toEqual([])
  expect(listParties(db, { includeArchived: true, role: "client" })).toHaveLength(1)
  expect(listParties(db, { includeArchived: true, role: "supplier" })).toEqual([])
})

test("bad records are refused with every field named", async () => {
  const { db } = await books()
  const fields = (run: () => unknown) => {
    try {
      run()
    } catch (error) {
      return (error as ValidationError).problems.map(({ field }) => field)
    }
  }
  expect(fields(() => saveParty(db, {}))).toEqual(["name", "is_client"])
  expect(fields(() => saveTaxRate(db, { name: "", rate: "x" }))).toEqual(["name", "rate"])
  expect(
    fields(() => saveItem(db, { name: "A", cost: "-1", prices: [{ currency: "no", unit_price: "" }] }))
  ).toEqual(["type", "cost", "prices[0].unit_price", "prices[0].currency"])
})
