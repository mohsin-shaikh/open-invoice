export type AddressValue = {
  line1: string
  line2: string
  city: string
  state: string
  postal_code: string
  country_code: string
}

export const blankAddress = (country: string): AddressValue => ({
  line1: "",
  line2: "",
  city: "",
  state: "",
  postal_code: "",
  country_code: country,
})

type Stored = { [Key in keyof AddressValue]?: string | null }

/** `country` is what a new, blank address starts in. */
export const toAddressValue = (stored: Stored | undefined | null, country: string): AddressValue =>
  stored
    ? {
        line1: stored.line1 ?? "",
        line2: stored.line2 ?? "",
        city: stored.city ?? "",
        state: stored.state ?? "",
        postal_code: stored.postal_code ?? "",
        country_code: stored.country_code ?? "",
      }
    : blankAddress(country)

/** For the middle of a sentence: "State" becomes "state", but "ZIP code" keeps its capitals. */
export const lowerFirst = (text: string) =>
  /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text

/** A country alone isn't an address. */
export const isBlankAddress = ({ line1, line2, city, state, postal_code }: AddressValue) =>
  ![line1, line2, city, state, postal_code].some((part) => part.trim())

/** The columns to store: trimmed, with null for what is empty. */
export function fromAddressValue(value: AddressValue) {
  const column = (text: string) => text.trim() || null
  return {
    line1: column(value.line1),
    line2: column(value.line2),
    city: column(value.city),
    state: column(value.state),
    postal_code: column(value.postal_code),
    country_code: column(value.country_code),
  }
}
