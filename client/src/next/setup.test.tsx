import { COUNTRY_PACKS, countryPack, type CountryPack } from "@open-invoice/shared"
import { act, screen, waitFor } from "@testing-library/react"
import { expect, onTestFinished, test } from "vitest"
import { booksFrom, pickedFiles } from "../db/connect"
import { getOrganization, getSetting, updateOrganization } from "../db/repos/settings"
import { listTaxGroups } from "../db/repos/taxes"
import type { Store } from "../db/store"
import type { Database } from "sql.js"
import { renderNext } from "./testing"

/** Opens a database that has no business name, as a remembered file. */
async function unnamed(path = "/next") {
  await (await booksFrom(pickedFiles).create())!.close()
  let store!: Store
  const view = renderNext(path, { onStore: (next) => next && (store = next) })
  await screen.findByRole("heading", { level: 1, name: "Set up your business" })
  const read = <T,>(run: (db: Database) => T) => store.query({ key: "test", areas: [], read: run })
  return { ...view, read, store: () => store }
}

const name = () => screen.getByRole("textbox", { name: "Business name" })
const create = () => screen.getByRole("button", { name: "Create first invoice" })

test.each(["/next", "/next/invoices", "/next/settings/taxes", "/next/nothing"])(
  "%s shows setup and no other page",
  async (path) => {
    await unnamed(path)
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull()
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1)
  },
)

test("setup saves everything and lands on the first invoice", async () => {
  const { user, router, read } = await unnamed()
  await user.type(name(), " Acme ")
  await user.click(screen.getByRole("radio", { name: /^Shop/ }))
  const stock = screen.getByRole("checkbox", { name: "Stock" })
  expect(stock.getAttribute("aria-checked")).toBe("true")
  await user.click(screen.getByRole("checkbox", { name: "Quotes" }))
  await user.click(screen.getByRole("combobox", { name: "State" }))
  await user.click(await screen.findByRole("option", { name: "Texas" }))
  expect((screen.getByRole("textbox", { name: "Tax name" }) as HTMLInputElement).value).toBe(
    "Texas sales tax",
  )
  const rate = screen.getByRole("textbox", { name: "Tax rate (%)" }) as HTMLInputElement
  expect(rate.value).toBe("")
  await user.type(rate, "8.25")
  await user.click(create())

  await screen.findByRole("navigation", { name: "Main" })
  expect(router.state.location.pathname).toBe("/next/invoices/new")
  expect(await read(getOrganization)).toMatchObject({ name: "Acme", state: "TX" })
  expect(await read((db) => getSetting(db, "modules"))).toEqual(["expenses", "stock", "quotes"])
  const [group] = await read((db) => listTaxGroups(db))
  expect(group).toMatchObject({ name: "Texas sales tax", rates: [{ rate: "8.25" }] })
  expect(group.rates[0].jurisdiction).toBe("state")
  expect((await read(getOrganization)).country_code).toBe("US")
})

test("a new database goes from the connect screen through setup to the first invoice", async () => {
  let store!: Store
  const { user, router } = renderNext("/next", { onStore: (next) => next && (store = next) })
  await user.click(await screen.findByRole("button", { name: "Create database…" }))
  await screen.findByRole("heading", { level: 1, name: "Set up your business" })
  expect((name() as HTMLInputElement).value).toBe("")
  expect(screen.getByRole("radio", { name: /^Services/ }).getAttribute("aria-checked")).toBe("true")

  await user.type(name(), "Acme")
  await user.click(create())
  await screen.findByRole("heading", { level: 1, name: "New invoice" })
  expect(router.state.location.pathname).toBe("/next/invoices/new")
  const organization = await store.query({ key: "o", areas: [], read: getOrganization })
  expect(organization.name).toBe("Acme")
})

test("the tax is optional", async () => {
  const { user, read } = await unnamed()
  await user.type(name(), "Acme")
  await user.click(create())
  await screen.findByRole("navigation", { name: "Main" })
  expect(await read((db) => listTaxGroups(db))).toEqual([])
  expect(await read((db) => getSetting(db, "modules"))).toEqual(["quotes", "expenses", "time"])
})

test("a refused rate leaves nothing half done", async () => {
  const { user, read, router } = await unnamed()
  await user.type(name(), "Acme")
  await user.type(screen.getByRole("textbox", { name: "Tax rate (%)" }), "a lot")
  await user.click(create())
  expect(await screen.findAllByText("Tax rate must be a number such as 12.50")).not.toHaveLength(0)
  expect((await read(getOrganization)).name).toBe("")
  expect(await read((db) => getSetting(db, "modules"))).toEqual([])
  expect(router.state.location.pathname).toBe("/next")
})

test("a business name is required", async () => {
  const { user, read } = await unnamed()
  await user.type(name(), "   ")
  await user.click(create())
  expect(await screen.findAllByText("Business name is required")).not.toHaveLength(0)
  expect((await read(getOrganization)).name).toBe("")
})

test("setup can be left by closing the file", async () => {
  const { user, store } = await unnamed()
  await act(() => store().flush())
  await user.click(screen.getByRole("button", { name: "Close file" }))
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Reopen books.db" })).toBeTruthy(),
  )
})

test("setup takes its states, tax name and tax level from the tax country's pack", async () => {
  const packs = COUNTRY_PACKS as CountryPack[]
  packs.push({
    ...countryPack("US"),
    code: "ZZ",
    states: [{ value: "NS", label: "Northshire" }],
    state_label: "Province",
    sales_tax_name: "Value tax",
    tax_levels: [{ value: "national", label: "National" }],
  })
  onTestFinished(() => {
    packs.length = 1
  })
  const { user, read, store } = await unnamed()
  await act(() =>
    store().write((db, actor) => updateOrganization(db, { tax_country: "ZZ" }, actor)),
  )
  await user.type(name(), "Acme")
  const province = await screen.findByRole("combobox", { name: "Province" })
  expect(province.textContent).toContain("No province")
  await user.click(province)
  await user.click(await screen.findByRole("option", { name: "Northshire" }))
  expect((screen.getByRole("textbox", { name: "Tax name" }) as HTMLInputElement).value).toBe(
    "Northshire value tax",
  )
  await user.type(screen.getByRole("textbox", { name: "Tax rate (%)" }), "5")
  await user.click(create())
  await screen.findByRole("navigation", { name: "Main" })
  expect(await read(getOrganization)).toMatchObject({ state: "NS", country_code: "ZZ" })
  const [group] = await read((db) => listTaxGroups(db))
  expect(group.rates[0].jurisdiction).toBe("national")
})
