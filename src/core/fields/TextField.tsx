import { Input } from "@ui-sdk/react/input"
import { Textarea } from "@ui-sdk/react/textarea"
import type { ComponentProps } from "react"
import { Labelled, type LabelledProps } from "./Labelled"

type Text = { value: string; onValueChange: (value: string) => void }

export type TextFieldProps = LabelledProps &
  Text &
  Omit<ComponentProps<typeof Input>, keyof Text | "className" | "defaultValue">

export function TextField({
  label,
  hideLabel,
  error,
  description,
  className,
  onValueChange,
  ...input
}: TextFieldProps) {
  return (
    <Labelled {...{ label, hideLabel, error, description, className }}>
      <Input {...input} onValueChange={(value) => onValueChange(value)} />
    </Labelled>
  )
}

export type TextAreaFieldProps = LabelledProps & Text & { id?: string; rows?: number }

export function TextAreaField({ id, rows = 3, value, onValueChange, ...field }: TextAreaFieldProps) {
  return (
    <Labelled {...field}>
      <Textarea
        id={id}
        rows={rows}
        autoResize
        value={value}
        onValueChange={(next) => onValueChange(next)}
      />
    </Labelled>
  )
}
