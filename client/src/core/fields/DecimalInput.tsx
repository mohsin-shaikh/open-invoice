import { Input } from "@ui-sdk/react/input"
import { useState } from "react"
import { decimalProblem, normalizeDecimal } from "./decimal"
import { Labelled, type LabelledProps } from "./Labelled"

export type DecimalInputProps = LabelledProps & {
  value: string
  onValueChange: (value: string) => void
  id?: string
  placeholder?: string
  disabled?: boolean
  required?: boolean
  inputMode?: "decimal" | "numeric"
}

export function DecimalInput({
  value,
  onValueChange,
  id,
  placeholder,
  disabled,
  required,
  inputMode = "decimal",
  error,
  ...field
}: DecimalInputProps) {
  const [text, setText] = useState(value)
  const [touched, setTouched] = useState(false)
  // A value set from outside replaces what was typed.
  if (normalizeDecimal(text) !== value && text !== value) setText(value)

  return (
    <Labelled {...field} error={error ?? (touched ? decimalProblem(text) : undefined)}>
      <Input
        id={id}
        className="nx-decimal"
        inputMode={inputMode}
        autoComplete="off"
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        value={text}
        onBlur={() => setTouched(true)}
        onValueChange={(next) => {
          setTouched(false)
          setText(next)
          onValueChange(normalizeDecimal(next))
        }}
      />
    </Labelled>
  )
}
