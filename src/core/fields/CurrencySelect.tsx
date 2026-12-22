import type { LabelledProps } from "./Labelled"
import { SearchPicker, type PickerOption } from "./SearchPicker"

const names = new Intl.DisplayNames("en-US", { type: "currency" })
const COMMON = ["USD", "EUR", "GBP", "INR", "CAD", "AUD"]
const currencies: PickerOption[] = [
  ...COMMON,
  ...Intl.supportedValuesOf("currency").filter((code) => !COMMON.includes(code)),
].map((code) => ({ value: code, label: `${code} – ${names.of(code)}` }))

export type CurrencySelectProps = Omit<LabelledProps, "label"> & {
  label?: string
  /** "" is the default choice, when there is one. */
  value: string
  onValueChange: (currency: string) => void
  /** Such as "Default (USD)": lets the currency be left unset. */
  defaultOption?: string
  id?: string
  disabled?: boolean
}

export function CurrencySelect({
  label = "Currency",
  value,
  onValueChange,
  defaultOption,
  ...field
}: CurrencySelectProps) {
  return (
    <SearchPicker
      {...field}
      label={label}
      options={
        defaultOption ? [{ value: "-", label: defaultOption }, ...currencies] : currencies
      }
      value={value || "-"}
      onValueChange={(next) => {
        if (next) onValueChange(next === "-" ? "" : next)
      }}
    />
  )
}
