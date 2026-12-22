import { FieldLegend, FieldSet } from "@ui-sdk/react/field"
import { FieldRow } from "../FormPage"
import type { AddressValue } from "./address"
import { COUNTRIES, US_STATES } from "./places"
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
  // "City" becomes "Billing city", but "ZIP code" keeps its capitals.
  const lower = (text: string) =>
    /^[A-Z][a-z]/.test(text) ? text[0].toLowerCase() + text.slice(1) : text
  const label = (text: string) => (prefix ? `${prefix} ${lower(text)}` : text)
  const props = (key: keyof AddressValue, text: string) => ({
    label: label(text),
    id: idPrefix ? `${idPrefix}-${key}` : undefined,
    error: errors[key],
  })
  const us = value.country_code === "US"

  return (
    <FieldSet className="nx-fieldset">
      {legend && <FieldLegend>{legend}</FieldLegend>}
      <SearchPicker
        {...props("country_code", "Country")}
        options={COUNTRIES}
        value={value.country_code || null}
        onValueChange={(code) =>
          // A state from the US list means nothing elsewhere, and the other way round.
          onChange({
            ...value,
            country_code: code ?? "",
            state: (code === "US") === us ? value.state : "",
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
        {us ? (
          <SelectField
            {...props("state", "State")}
            value={value.state}
            onValueChange={set("state")}
            options={[
              { value: "", label: "No state" },
              ...(value.state && !US_STATES.some((state) => state.value === value.state)
                ? [{ value: value.state, label: value.state }]
                : []),
              ...US_STATES,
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
          {...props("postal_code", us ? "ZIP code" : "Postal code")}
          value={value.postal_code}
          onValueChange={set("postal_code")}
        />
      </FieldRow>
    </FieldSet>
  )
}
