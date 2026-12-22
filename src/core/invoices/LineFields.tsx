import { Button } from "@ui-sdk/react/button"
import { FieldLegend, FieldSet } from "@ui-sdk/react/field"
import type { DraftLine } from "../../db/repos/documents"
import type { ItemWithPrices } from "../../db/repos/items"
import {
  DecimalInput,
  ItemPicker,
  SelectField,
  TextAreaField,
  TextField,
  type SelectOption,
} from "../fields"
import { BilledNote } from "./billed"
import { lineField, lineName, type DraftProblem } from "./draft"
import { DiscountFields } from "./DiscountFields"

export type LineFieldsProps = {
  lines: readonly DraftLine[]
  line: DraftLine
  taxes: readonly SelectOption[]
  problems: readonly DraftProblem[]
  onChange: (changes: Partial<DraftLine>) => void
  onTax: (id: string | null) => void
  onItem: (item: ItemWithPrices | null) => void
  onRemove: () => void
  onMove?: (by: -1 | 1) => void
}

export function LineFields({
  lines,
  line,
  taxes,
  problems,
  onChange,
  onTax,
  onItem,
  onRemove,
  onMove,
}: LineFieldsProps) {
  const name = lineName(lines, line)
  const shipping = line.kind === "shipping"
  const lower = name.toLowerCase()
  const field = (key: string) => lineField(line.id, key)
  const error = (key: string) =>
    problems.find((problem) => problem.fieldId === field(key))?.message

  const price = (
    <DecimalInput
      label={shipping ? "Amount" : "Unit price"}
      id={field("price")}
      error={error("price")}
      value={line.unit_price ?? ""}
      onValueChange={(unit_price) => onChange({ unit_price })}
    />
  )
  const tax = (
    <SelectField
      label="Tax"
      id={field("tax")}
      error={error("tax")}
      value={line.tax_group_id ?? ""}
      options={taxes}
      onValueChange={(id) => onTax(id || null)}
    />
  )

  return (
    <FieldSet className="nx-line">
      <FieldLegend>{name}</FieldLegend>
      <div className="nx-line-tools">
        {onMove && (
          <>
            <Button
              id={field("up")}
              aria-label={`Move ${lower} up`}
              disabled={lines.indexOf(line) === 0}
              onClick={() => onMove(-1)}
            >
              <span aria-hidden="true">↑</span>
            </Button>
            <Button
              id={field("down")}
              aria-label={`Move ${lower} down`}
              disabled={
                lines.indexOf(line) === lines.filter((other) => other.kind !== "shipping").length - 1
              }
              onClick={() => onMove(1)}
            >
              <span aria-hidden="true">↓</span>
            </Button>
          </>
        )}
        <Button
          id={field("remove")}
          aria-label={`Remove ${lower}`}
          aria-describedby={line.billed ? field("billed") : undefined}
          onClick={onRemove}
        >
          Remove
        </Button>
      </div>

      {line.billed && (
        <p className="nx-line-billed" id={field("billed")}>
          <BilledNote work={line.billed} />
          {error("remove") && <strong>{error("remove")}.</strong>}
        </p>
      )}
      {!shipping && (
        <ItemPicker
          id={field("item")}
          value={line.item_id ?? null}
          onValueChange={(_, item) => onItem(item)}
        />
      )}
      <TextField
        label="Name"
        id={field("name")}
        error={error("name")}
        autoComplete="off"
        value={line.name ?? ""}
        onValueChange={(value) => onChange({ name: value })}
      />
      {!shipping && (
        <TextAreaField
          label="Description"
          rows={1}
          value={line.description ?? ""}
          onValueChange={(description) => onChange({ description })}
        />
      )}
      {shipping ? (
        <div className="nx-field-row">
          {price}
          {tax}
        </div>
      ) : (
        <>
          <div className="nx-numbers">
            <DecimalInput
              label="Quantity"
              id={field("quantity")}
              error={error("quantity")}
              value={line.quantity ?? ""}
              onValueChange={(quantity) => onChange({ quantity })}
            />
            <TextField
              label="Unit"
              autoComplete="off"
              placeholder="hour, each…"
              value={line.unit_label ?? ""}
              onValueChange={(unit_label) => onChange({ unit_label })}
            />
            {price}
          </div>
          <div className="nx-field-row">
            <DiscountFields
              label="Line discount"
              id={field("discount")}
              error={error("discount")}
              value={line.discount ?? null}
              onChange={(discount) => onChange({ discount })}
            />
            {tax}
          </div>
        </>
      )}
    </FieldSet>
  )
}
