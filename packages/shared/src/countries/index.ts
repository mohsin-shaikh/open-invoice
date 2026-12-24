import type { CountryPack } from "./types.ts"
import { US } from "./us.ts"

export type { CountryPack, Option } from "./types.ts"

export const COUNTRY_PACKS: readonly CountryPack[] = [US]

export const findCountryPack = (code: string | null | undefined) =>
  COUNTRY_PACKS.find((pack) => pack.code === code)

export function countryPack(code: string): CountryPack {
  const pack = findCountryPack(code)
  if (!pack) throw new Error(`There is no country pack for "${code}"`)
  return pack
}

/** A level's own value when the pack doesn't have it. */
export const taxLevelLabel = (pack: CountryPack, level: string) =>
  pack.tax_levels.find(({ value }) => value === level)?.label ?? level

/** Sorts levels in the pack's order, with those it doesn't have last. */
export function compareTaxLevels(pack: CountryPack) {
  const rank = (level: string) => {
    const at = pack.tax_levels.findIndex(({ value }) => value === level)
    return at < 0 ? pack.tax_levels.length : at
  }
  return (a: string, b: string) => rank(a) - rank(b) || a.localeCompare(b)
}
