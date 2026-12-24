// The client and supplier tools on the real app, read back from the books.

import { waitFor } from "@testing-library/react"
import { afterEach, describe, expect, test } from "vitest"
import { getParty, listParties, saveParty } from "../../db/repos/parties"
import { setModule } from "../../db/repos/settings"
import { taxGroupsQuery } from "../../db/repos/taxes"
import { changeBooks, readBooks, renderBooks, seedBooks } from "../../test/books"
import { ask, call, leave } from "../../test/online"

afterEach(leave)

async function seed() {
  await seedBooks({ clients: [{ name: "Initech", email: "ap@initech.com" }] })
  await changeBooks((db) => {
    setModule(db, "stock", true)
    saveParty(db, { name: "Paper Co", is_supplier: true })
  })
}

const parties = () =>
  readBooks((db) => listParties(db, { includeArchived: true }).map(({ id }) => getParty(db, id)!))
const party = async (name: string) => (await parties()).find((found) => found.name === name)!
const taxName = async (id: string | null) =>
  readBooks((db) => taxGroupsQuery({ includeArchived: true }).read(db).find((tax) => tax.id === id)?.name)

async function done(name: string, args: Record<string, unknown>) {
  const result = await ask(name.replaceAll("_", " "), call(name, args))
  expect(result.status, result.message).toBe("done")
}

/** The command stops with this, and nobody has changed. */
async function stops(words: string | RegExp, name: string, args: Record<string, unknown>) {
  const before = await parties()
  const result = await ask(name.replaceAll("_", " "), call(name, args))
  expect(result.status, result.message).not.toBe("done")
  expect(result.message).toMatch(words)
  expect(await parties()).toEqual(before)
}

const everything = {
  email: "pay@globex.com",
  phone: "+1 555 0100",
  tax_id: "99-1234567",
  currency: "eur",
  terms_days: 14,
  default_tax: "18%",
  notes: "Pays late",
  billing_line1: "1 Main St",
  billing_line2: "Suite 2",
  billing_city: "Springfield",
  billing_country: "United States",
  billing_state: "California",
  billing_postal_code: "94000",
  shipping_line1: "2 Dock Rd",
  shipping_city: "Pune",
  shipping_country: "IN",
  shipping_state: "Maharashtra",
  shipping_postal_code: "411001",
  contact_name: "Jane Roe",
  contact_role: "Accounts",
  contact_email: "jane@globex.com",
  contact_phone: "555",
  exemption_state: "Texas",
  exemption_certificate: "TX-9",
  exemption_expires: "2027-05-01",
}

describe("add_contact", () => {
  test("a client, with every field", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("add_contact", { role: "client", name: "Globex", also_other: true, ...everything })
    await waitFor(async () => expect(await party("Globex")).toBeTruthy())
    const found = await party("Globex")
    expect(found).toMatchObject({
      email: "pay@globex.com",
      phone: "+1 555 0100",
      tax_id: "99-1234567",
      currency: "EUR",
      terms_days: 14,
      notes: "Pays late",
      is_client: true,
      is_supplier: true,
      contacts: [{ name: "Jane Roe", role: "Accounts", email: "jane@globex.com", phone: "555", is_primary: true }],
      exemptions: [{ state: "TX", certificate_number: "TX-9", expires_on: "2027-05-01" }],
    })
    expect(await taxName(found.default_tax_group_id)).toBe("GST 18%")
    expect(found.addresses).toMatchObject([
      { kind: "billing", line1: "1 Main St", line2: "Suite 2", city: "Springfield", state: "CA", postal_code: "94000", country_code: "US" },
      { kind: "shipping", line1: "2 Dock Rd", city: "Pune", postal_code: "411001", country_code: "IN" },
    ])
  }, 20_000)

  test("a supplier", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("add_contact", { role: "supplier", name: "Ink Ltd", phone: "123", contractor: true, billing_city: "Leeds", billing_country: "GB" })
    await waitFor(async () =>
      expect(await party("Ink Ltd")).toMatchObject({ is_supplier: true, is_client: false, phone: "123", is_contractor_1099: true }),
    )
  })

  test("with what can't be used, adds nobody", async () => {
    await seed()
    await renderBooks("/invoices")
    await stops(/isn't a country/, "add_contact", { role: "client", name: "Globex", billing_country: "Narnia" })
    await stops(/no ship-to/, "add_contact", { role: "supplier", name: "Ink", shipping_city: "Leeds" })
    await stops(/isn't a currency/, "add_contact", { role: "client", name: "Globex", currency: "XXQ" })
    await stops(/Social Security/, "add_contact", { role: "client", name: "Globex", tax_id: "123-45-6789" })
  })

  test("a supplier with Stock off says so", async () => {
    await renderBooks("/invoices")
    await stops(/Stock is switched off/, "add_contact", { role: "supplier", name: "Ink" })
  })
})

describe("update_contact", () => {
  test("changes what was said, and adds then changes a contact person", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("update_contact", { role: "client", name: "initech", phone: "42", new_name: "Initech LLC", notes: "Key account" })
    await waitFor(async () =>
      expect(await party("Initech LLC")).toMatchObject({ phone: "42", notes: "Key account", email: "ap@initech.com" }),
    )
    await done("update_contact", { role: "client", name: "Initech LLC", contact_name: "Bill", contact_action: "add" })
    await done("update_contact", { role: "client", name: "Initech LLC", contact_name: "Peter", contact_action: "add", contact_primary: true })
    await done("update_contact", { role: "client", name: "Initech LLC", contact_name: "Bill", contact_phone: "7", contact_primary: true })
    await waitFor(async () =>
      expect((await party("Initech LLC")).contacts).toMatchObject([
        { name: "Bill", phone: "7", is_primary: true },
        { name: "Peter", is_primary: false },
      ]),
    )
  })

  test("the one that's open, and a supplier", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("open_record", { kind: "client", name: "Initech" })
    await done("update_contact", { role: "client", tax_id: "T-1" })
    await waitFor(async () => expect((await party("Initech")).tax_id).toBe("T-1"))
    await done("update_contact", { role: "supplier", name: "Paper Co", currency: "THB" })
    await waitFor(async () => expect((await party("Paper Co")).currency).toBe("THB"))
  })

  test("never guesses", async () => {
    await seedBooks({ clients: [{ name: "Acme Corp" }, { name: "Acme Ltd" }] })
    await renderBooks("/invoices")
    await stops(/More than one client matches “Acme”/, "update_contact", { role: "client", name: "Acme", phone: "1" })
    await stops("I couldn't find a client for “Globex”.", "update_contact", { role: "client", name: "Globex", phone: "1" })
    await stops(/Say which client/, "update_contact", { role: "client", phone: "1" })
    await stops(/say what to change/, "update_contact", { role: "client", name: "Acme Ltd" })
    await stops(/no contact called “Zed”/, "update_contact", { role: "client", name: "Acme Ltd", contact_name: "Zed", contact_phone: "1" })
  })
})

describe("archive_contact", () => {
  test.each([
    ["client", "Initech"],
    ["supplier", "Paper Co"],
  ])("archives and restores a %s", async (role, name) => {
    await seed()
    await renderBooks("/invoices")
    await done("archive_contact", { role, name, action: "archive" })
    await waitFor(async () => expect((await party(name)).archived_at).toBeTruthy())
    await stops(`${name} is already archived.`, "archive_contact", { role, name, action: "archive" })
    await done("archive_contact", { role, name, action: "restore" })
    await waitFor(async () => expect((await party(name)).archived_at).toBeNull())
    await stops(`${name} is not archived.`, "archive_contact", { role, name, action: "restore" })
  })

  test("the open one", async () => {
    await seed()
    await renderBooks("/invoices")
    await done("open_record", { kind: "client", name: "Initech" })
    await done("archive_contact", { role: "client", action: "archive" })
    await waitFor(async () => expect((await party("Initech")).archived_at).toBeTruthy())
  })

  test("not found, or two", async () => {
    await seedBooks({ clients: [{ name: "Acme Corp" }, { name: "Acme Ltd" }] })
    await renderBooks("/invoices")
    await stops(/More than one client/, "archive_contact", { role: "client", name: "Acme", action: "archive" })
    await stops("I couldn't find a client for “Globex”.", "archive_contact", { role: "client", name: "Globex", action: "archive" })
  })
})
