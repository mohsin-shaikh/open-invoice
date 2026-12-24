import { describe, expect, test } from "vitest"
import { COUNTRY_PACKS, compareTaxLevels, countryPack, findCountryPack, taxLevelLabel } from "../index.ts"

const unique = (values: string[]) => expect(new Set(values).size).toBe(values.length)

describe("country packs", () => {
  test("codes and the values in each list are unique", () => {
    unique(COUNTRY_PACKS.map((pack) => pack.code))
    for (const pack of COUNTRY_PACKS) {
      unique(pack.states.map((state) => state.value))
      unique(pack.tax_levels.map((level) => level.value))
      unique(pack.expense_categories.map((category) => category.name))
      unique(pack.expense_categories.map((category) => category.line))
    }
  })

  test("a pack is found by its code", () => {
    expect(countryPack("US")).toMatchObject({ name: "United States", currency: "USD", tax_id_label: "EIN" })
    expect(findCountryPack("US")).toBe(countryPack("US"))
  })

  test("an unknown code has no pack", () => {
    for (const code of ["XX", "us", "", null, undefined]) expect(findCountryPack(code)).toBeUndefined()
    expect(() => countryPack("XX")).toThrow('There is no country pack for "XX"')
  })

  test("tax levels sort in the pack's order, with unknown ones last under their own names", () => {
    const us = countryPack("US")
    const levels = ["parish", "other", "city", "borough", "state", "county"]
    expect(levels.sort(compareTaxLevels(us))).toEqual(["state", "county", "city", "other", "borough", "parish"])
    expect([taxLevelLabel(us, "county"), taxLevelLabel(us, "parish")]).toEqual(["County", "parish"])
  })
})
