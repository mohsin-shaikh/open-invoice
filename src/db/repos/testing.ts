import { createDatabase } from "../open.ts"
import { loadSql } from "../testing.ts"
import { saveItem } from "./items.ts"
import { saveParty } from "./parties.ts"
import { seed } from "./settings.ts"
import { saveTaxGroup, saveTaxRate } from "./taxes.ts"

/** A seeded database with a client, a taxed item and a three-part tax. */
export async function books() {
  const db = createDatabase(await loadSql())
  seed(db, { name: "Acme" })
  const rates = [
    saveTaxRate(db, { name: "State", rate: "6.25", jurisdiction: "state" }),
    saveTaxRate(db, { name: "County", rate: "1.5", jurisdiction: "county" }),
    saveTaxRate(db, { name: "City", rate: "1.125", jurisdiction: "city" }),
  ]
  const tax = saveTaxGroup(db, { name: "Austin", rate_ids: rates })
  const client = saveParty(db, {
    name: "Globex",
    is_client: true,
    email: "ap@globex.test",
    contacts: [{ name: "Hank", is_primary: true }],
    addresses: [{ kind: "billing", line1: "1 Main St", city: "Austin", state: "TX" }],
    exemptions: [{ state: "TX", certificate_number: "E-1" }],
  })
  const item = saveItem(db, {
    type: "service",
    name: "Consulting",
    unit_label: "hour",
    prices: [{ currency: "USD", unit_price: "120" }],
  })
  return { db, rates, tax, client, item }
}
