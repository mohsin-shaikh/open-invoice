import { findCountryPack } from "@open-invoice/shared"
import { FieldLegend, FieldSet } from "@ui-sdk/react/field"
import { FieldRow } from "../FormPage"
import { lowerFirst, type AddressValue } from "./address"
import { COUNTRIES } from "./places"
import { SearchPicker } from "./SearchPicker"
import { SelectField } from "./SelectField"
import { TextField } from "./TextField"

export type AddressFieldsProps = {
  value: AddressValue
  onChange: (value: AddressValue) => void
  legend?: string
  /** Starts every label, such as "Billing", so two addresses on a page can be told apart. */
  prefix?: string
  idPrefix?: string
  errors?: Partial<Record<keyof AddressValue, string>>
}

export function AddressFields({
  value,
  onChange,
  legend,
  prefix,
  idPrefix,
  errors = {},
}: AddressFieldsProps) {
  const set = (key: keyof AddressValue) => (next: string) => onChange({ ...value, [key]: next })
  const label = (text: string) => (prefix ? `${prefix} ${lowerFirst(text)}` : text)
  const props = (key: keyof AddressValue, text: string) => ({
    label: label(text),
    id: idPrefix ? `${idPrefix}-${key}` : undefined,
    error: errors[key],
  })
  const pack = findCountryPack(value.country_code)

  return (
    <FieldSet className="nx-fieldset">
      {legend && <FieldLegend>{legend}</FieldLegend>}
      <SearchPicker
        {...props("country_code", "Country")}
        options={COUNTRIES}
        value={value.country_code || null}
        onValueChange={(code) =>
          // A state from one country's list means nothing in another, or in free text.
          onChange({
            ...value,
            country_code: code ?? "",
            state: findCountryPack(code) === pack ? value.state : "",
          })
        }
      />
      <TextField
        {...props("line1", "Address line 1")}
        value={value.line1}
        onValueChange={set("line1")}
      />
      <TextField
        {...props("line2", "Address line 2")}
        value={value.line2}
        onValueChange={set("line2")}
      />
      <FieldRow>
        <TextField {...props("city", "City")} value={value.city} onValueChange={set("city")} />
        {pack ? (
          <SelectField
            {...props("state", pack.state_label)}
            value={value.state}
            onValueChange={set("state")}
            options={[
              { value: "", label: `No ${lowerFirst(pack.state_label)}` },
              ...(value.state && !pack.states.some((state) => state.value === value.state)
                ? [{ value: value.state, label: value.state }]
                : []),
              ...pack.states,
            ]}
          />
        ) : (
          <TextField
            {...props("state", "State or province")}
            value={value.state}
            onValueChange={set("state")}
          />
        )}
        <TextField
          {...props("postal_code", pack?.postal_label ?? "Postal code")}
          value={value.postal_code}
          onValueChange={set("postal_code")}
        />
      </FieldRow>
    </FieldSet>
  )
}
