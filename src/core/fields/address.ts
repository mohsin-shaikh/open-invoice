export type AddressValue = {
  line1: string
  line2: string
  city: string
  state: string
  postal_code: string
  country_code: string
}

export const emptyAddress: AddressValue = {
  line1: "",
  line2: "",
  city: "",
  state: "",
  postal_code: "",
  country_code: "US",
}

type Stored = { [Key in keyof AddressValue]?: string | null }

export const toAddressValue = (stored: Stored | undefined | null): AddressValue => ({
  line1: stored?.line1 ?? "",
  line2: stored?.line2 ?? "",
  city: stored?.city ?? "",
  state: stored?.state ?? "",
  postal_code: stored?.postal_code ?? "",
  country_code: stored ? (stored.country_code ?? "") : "US",
})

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
