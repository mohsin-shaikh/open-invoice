import { Field, FieldDescription, FieldError, FieldLabel } from "@ui-sdk/react/field"
import type { ReactNode } from "react"

export type LabelledProps = {
  label: string
  /** Keeps the label for screen readers and agents only, as in a table of lines. */
  hideLabel?: boolean
  error?: string
  description?: string
  className?: string
}

export function Labelled({
  label,
  hideLabel,
  error,
  description,
  className,
  children,
}: LabelledProps & { children: ReactNode }) {
  return (
    <Field
      className={className ? `nx-field ${className}` : "nx-field"}
      invalid={error ? true : undefined}
    >
      <FieldLabel className={hideLabel ? "nx-sr" : undefined}>{label}</FieldLabel>
      {children}
      {description && <FieldDescription>{description}</FieldDescription>}
      {error && <FieldError match>{error}</FieldError>}
    </Field>
  )
}
