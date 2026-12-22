import { DOCUMENT_TYPES, type DocumentType } from "@open-invoice/shared"
import { useStore } from "../../db/hooks"
import { ValidationError, type ProblemInput } from "../../db/repos/common"
import {
  formatNumber,
  modulesQuery,
  saveSequence,
  sequencesQuery,
  type ModuleId,
  type Sequence,
} from "../../db/repos/settings"
import { fieldId, problemAt, TextField } from "../fields"
import { FieldRow, FormPage, FormSection } from "../FormPage"
import { useRead } from "../read"
import { SettingsFrame } from "./SettingsFrame"
import { useSettingsForm } from "./useSettingsForm"

const types: Record<DocumentType, { name: string; module?: ModuleId }> = {
  invoice: { name: "Invoice" },
  quote: { name: "Quote", module: "quotes" },
  credit_note: { name: "Credit note" },
  sales_receipt: { name: "Sales receipt", module: "stock" },
  purchase_order: { name: "Purchase order", module: "stock" },
}

const labels = Object.fromEntries(
  DOCUMENT_TYPES.flatMap((type) => [
    [`${type}.prefix`, `${types[type].name} prefix`],
    [`${type}.next_value`, `${types[type].name} next number`],
    [`${type}.min_digits`, `${types[type].name} minimum digits`],
  ]),
)

type Row = { document_type: DocumentType; prefix: string; next_value: string; min_digits: string }

const toRow = (sequence: Sequence): Row => ({
  document_type: sequence.document_type,
  prefix: sequence.prefix,
  next_value: String(sequence.next_value),
  min_digits: String(sequence.min_digits),
})

const whole = (text: string) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : NaN)

const toSequence = (row: Row): Sequence => ({
  document_type: row.document_type,
  prefix: row.prefix.trim(),
  next_value: whole(row.next_value),
  min_digits: whole(row.min_digits),
})

function example(row: Row) {
  const { prefix, next_value, min_digits } = toSequence(row)
  if (!Number.isSafeInteger(next_value) || !(min_digits <= 20)) return null
  return formatNumber(prefix, next_value, min_digits)
}

function NumberingForm({ sequences }: { sequences: Sequence[] }) {
  const store = useStore()
  const form = useSettingsForm(() => ({ rows: sequences.map(toRow) }), {
    what: "your numbering",
    saved: "Numbering saved",
    labels,
    save: async ({ rows }) => {
      const stored = new Map(sequences.map((sequence) => [sequence.document_type, sequence]))
      await store.write((db, actor) => {
        const problems: ProblemInput[] = []
        for (const sequence of rows.map(toSequence)) {
          const before = stored.get(sequence.document_type)!
          // An untouched row may have moved on since the page was read.
          if (JSON.stringify(toRow(sequence)) === JSON.stringify(toRow(before))) continue
          try {
            saveSequence(db, sequence, actor)
          } catch (error) {
            if (!(error instanceof ValidationError)) throw error
            problems.push(
              ...error.problems.map((problem) => ({
                ...problem,
                field: `${sequence.document_type}.${problem.field}`,
              })),
            )
          }
        }
        // Throwing here undoes the rows that did save.
        if (problems.length) throw new ValidationError(problems)
      })
      return { rows: rows.map((row) => toRow(toSequence(row))) }
    },
  })

  const change = (type: DocumentType, changes: Partial<Row>) =>
    form.set(
      "rows",
      form.values.rows.map((row) => (row.document_type === type ? { ...row, ...changes } : row)),
    )

  return (
    <>
      <FormPage
        title="Numbering"
        saving={form.saving}
        errors={form.errors}
        onSubmit={() => void form.submit()}
        onCancel={form.reset}
      >
        <Sections rows={form.values.rows} errors={form.errors} onChange={change} />
      </FormPage>
      {form.guard}
    </>
  )
}

type SectionsProps = {
  rows: Row[]
  errors: Parameters<typeof problemAt>[0]
  onChange: (type: DocumentType, changes: Partial<Row>) => void
}

function Sections({ rows, errors, onChange }: SectionsProps) {
  const enabled = useRead(modulesQuery)
  if (!enabled) return null
  return rows
    .filter(({ document_type }) => {
      const { module } = types[document_type]
      return !module || enabled.includes(module)
    })
    .map((row) => {
      const type = row.document_type
      const { name } = types[type]
      const field = (key: Exclude<keyof Row, "document_type">, label: string) => ({
        label: `${name} ${label}`,
        id: fieldId(`${type}.${key}`),
        error: problemAt(errors, `${type}.${key}`),
        value: row[key],
        autoComplete: "off",
        onValueChange: (value: string) => onChange(type, { [key]: value }),
      })
      const next = example(row)
      return (
        <FormSection key={type} title={`${name}s`}>
          <FieldRow>
            <TextField {...field("prefix", "prefix")} />
            <TextField {...field("next_value", "next number")} inputMode="numeric" />
            <TextField {...field("min_digits", "minimum digits")} inputMode="numeric" />
          </FieldRow>
          <p className="nx-muted">
            {next === null ? (
              "Enter numbers to see an example."
            ) : (
              <>
                Next {name.toLowerCase()}: <strong className="nx-example">{next}</strong>
              </>
            )}
          </p>
        </FormSection>
      )
    })
}

export function NumberingSettings() {
  const sequences = useRead(sequencesQuery)
  return <SettingsFrame>{sequences && <NumberingForm sequences={sequences} />}</SettingsFrame>
}
