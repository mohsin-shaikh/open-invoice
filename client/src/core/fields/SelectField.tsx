import {
  Select,
  SelectContent,
  SelectItem,
  SelectItemIndicator,
  SelectTrigger,
  SelectValue,
} from "@ui-sdk/react/select"
import { Labelled, type LabelledProps } from "./Labelled"

export type SelectOption = { value: string; label: string }

export type SelectFieldProps = LabelledProps & {
  value: string
  onValueChange: (value: string) => void
  options: readonly SelectOption[]
  id?: string
  disabled?: boolean
}

// A select reads "" as nothing chosen, and "None" or "Default" are choices here.
const EMPTY = "-"

export function SelectField({
  value,
  onValueChange,
  options,
  id,
  disabled,
  ...field
}: SelectFieldProps) {
  const items = options.map((option) => ({ ...option, value: option.value || EMPTY }))
  return (
    <Labelled {...field}>
      <Select
        items={items}
        value={value || EMPTY}
        disabled={disabled}
        onValueChange={(next) => {
          if (typeof next === "string") onValueChange(next === EMPTY ? "" : next)
        }}
      >
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent className="nx-options">
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
              <SelectItemIndicator />
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Labelled>
  )
}
