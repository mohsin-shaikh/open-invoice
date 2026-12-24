import type { DocumentDraft } from "../../db/repos/documents"
import { DecimalInput, SelectField } from "../fields"

type Discount = NonNullable<DocumentDraft["discount"]>

const TYPES = [
  { value: "percent", label: "Percent" },
  { value: "fixed", label: "Amount" },
]

export function DiscountFields({
  label,
  id,
  error,
  value,
  onChange,
}: {
  label: string
  id: string
  error?: string
  value: Discount | null
  onChange: (value: Discount) => void
}) {
  const type = value?.type ?? "percent"
  return (
    <div className="nx-discount">
      <DecimalInput
        label={label}
        id={id}
        error={error}
        value={value?.value ?? ""}
        onValueChange={(next) => onChange({ type, value: next })}
      />
      <SelectField
        label={label === "Discount" ? "Percent or amount" : "Line percent or amount"}
        hideLabel
        value={type}
        options={TYPES}
        onValueChange={(next) =>
          onChange({ type: next as Discount["type"], value: value?.value ?? "" })
        }
      />
    </div>
  )
}
