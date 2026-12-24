import {
  ColorPicker,
  ColorPickerInput,
  ColorPickerSwatches,
  ColorPickerSwatchItem,
} from "@ui-sdk/react/color-picker"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import {
  imageQuery,
  organizationQuery,
  setSetting,
  settingQuery,
  type Organization,
  type Settings,
} from "../../db/repos/settings"
import { fieldId, problemAt, SelectField, TextAreaField, TextField } from "../fields"
import { FormPage, FormSection } from "../FormPage"
import { readableAccent } from "../paper"
import { useRead } from "../read"
import { InvoicePreview } from "./InvoicePreview"
import { LogoSetting } from "./LogoSetting"
import { ReminderSettings } from "./ReminderSettings"
import { SettingsFrame } from "./SettingsFrame"
import { useSettingsForm } from "./useSettingsForm"

const queries = {
  accent_color: settingQuery("accent_color"),
  layout: settingQuery("layout"),
  paper_size: settingQuery("paper_size"),
  terms_days: settingQuery("terms_days"),
  notes: settingQuery("notes"),
  terms: settingQuery("terms"),
  reminder_subject: settingQuery("reminder_subject"),
  reminder_body: settingQuery("reminder_body"),
  report_basis: settingQuery("report_basis"),
}

const swatches = [
  { value: "#2563eb", label: "Blue" },
  { value: "#1f4e79", label: "Navy" },
  { value: "#0f766e", label: "Teal" },
  { value: "#15803d", label: "Green" },
  { value: "#b45309", label: "Amber" },
  { value: "#b91c1c", label: "Red" },
  { value: "#7e22ce", label: "Purple" },
  { value: "#1f2937", label: "Charcoal" },
]

type Stored = Pick<Settings, keyof typeof queries>

const lookValues = (stored: Stored) => ({ ...stored, terms_days: String(stored.terms_days) })

type FormProps = { stored: Stored; organization: Organization; logo: string | null }

function InvoiceForm({ stored, organization, logo }: FormProps) {
  const store = useStore()
  const form = useSettingsForm(() => lookValues(stored), {
    what: "your invoicing settings",
    saved: "Invoicing settings saved",
    labels: {
      terms_days: "Payment terms",
      accent_color: "Accent color",
      reminder_subject: "Reminder subject",
      reminder_body: "Reminder message",
    },
    save: async (values) => {
      const days = values.terms_days.trim()
      if (!/^\d{1,4}$/.test(days)) {
        throw new ValidationError([
          { field: "terms_days", message: "must be a whole number of days" },
        ])
      }
      const blank = (["reminder_subject", "reminder_body"] as const).filter(
        (key) => !values[key].trim(),
      )
      if (blank.length) {
        throw new ValidationError(blank.map((field) => ({ field, message: "is required" })))
      }
      const next: Stored = { ...values, terms_days: Number(days) }
      await store.write((db, actor) => {
        for (const key of Object.keys(queries) as (keyof Stored)[]) {
          setSetting(db, key, next[key], actor)
        }
      })
      return lookValues(next)
    },
  })
  const { values, set } = form
  const printed = readableAccent(values.accent_color)

  return (
    <>
      <FormPage
        title="Invoicing"
        saving={form.saving}
        errors={form.errors}
        onSubmit={() => void form.submit()}
        onCancel={form.reset}
      >
        <LogoSetting logo={logo} />
        <FormSection title="Look">
          <Field className="nx-field">
            <FieldLabel>Accent color</FieldLabel>
            <ColorPicker
              id={fieldId("accent_color")}
              format="hex"
              value={values.accent_color}
              onValueChange={(value) => set("accent_color", value.slice(0, 7).toLowerCase())}
            >
              <ColorPickerSwatches aria-label="Accent color presets">
                {swatches.map((swatch) => (
                  <ColorPickerSwatchItem
                    key={swatch.value}
                    value={swatch.value}
                    aria-label={swatch.label}
                  />
                ))}
              </ColorPickerSwatches>
              <ColorPickerInput aria-label="Accent color code" />
            </ColorPicker>
            {printed !== values.accent_color.toLowerCase() && (
              <FieldDescription>
                This color is too light to read, so invoices use {printed} instead.
              </FieldDescription>
            )}
          </Field>
          <Field className="nx-field">
            <FieldLabel>Layout</FieldLabel>
            <RadioGroup
              value={values.layout}
              onValueChange={(value) => set("layout", value === "modern" ? "modern" : "classic")}
            >
              {(["classic", "modern"] as const).map((layout) => (
                <label data-slot="label" className="nx-option" key={layout}>
                  <Radio value={layout}>
                    <RadioIndicator />
                  </Radio>
                  {layout === "classic" ? "Classic" : "Modern"}
                </label>
              ))}
            </RadioGroup>
          </Field>
          <SelectField
            label="Paper size"
            value={values.paper_size}
            onValueChange={(value) => set("paper_size", value === "a4" ? "a4" : "letter")}
            options={[
              { value: "letter", label: "Letter" },
              { value: "a4", label: "A4" },
            ]}
          />
        </FormSection>
        <FormSection title="Defaults" description="What a new invoice starts with.">
          <TextField
            label="Payment terms (days)"
            id={fieldId("terms_days")}
            error={problemAt(form.errors, "terms_days")}
            inputMode="numeric"
            autoComplete="off"
            value={values.terms_days}
            onValueChange={(value) => set("terms_days", value)}
          />
          <TextAreaField
            label="Notes"
            value={values.notes}
            onValueChange={(value) => set("notes", value)}
          />
          <TextAreaField
            label="Terms"
            value={values.terms}
            onValueChange={(value) => set("terms", value)}
          />
        </FormSection>
        <FormSection title="Reports">
          <SelectField
            label="When income counts"
            description="Reports start this way, and each one can be switched while you look at it."
            value={values.report_basis}
            onValueChange={(value) => set("report_basis", value === "cash" ? "cash" : "invoiced")}
            options={[
              { value: "invoiced", label: "When invoiced" },
              { value: "cash", label: "When paid" },
            ]}
          />
        </FormSection>
        <ReminderSettings
          values={values}
          set={set}
          errors={form.errors}
          business={organization.name}
          currency={organization.default_currency}
        />
        <FormSection title="Sample" description="How a new invoice will look.">
          <InvoicePreview
            business={organization}
            logo={logo}
            look={{
              accent_color: values.accent_color,
              layout: values.layout,
              paper_size: values.paper_size,
            }}
            notes={values.notes}
            terms={values.terms}
          />
        </FormSection>
      </FormPage>
      {form.guard}
    </>
  )
}

function Loaded({ organization }: { organization: Organization }) {
  const accent_color = useRead(queries.accent_color)
  const layout = useRead(queries.layout)
  const paper_size = useRead(queries.paper_size)
  const terms_days = useRead(queries.terms_days)
  const notes = useRead(queries.notes)
  const terms = useRead(queries.terms)
  const reminder_subject = useRead(queries.reminder_subject)
  const reminder_body = useRead(queries.reminder_body)
  const report_basis = useRead(queries.report_basis)
  const logo = useRead(imageQuery(organization.logo_image_id ?? ""))
  if (
    accent_color === undefined ||
    layout === undefined ||
    paper_size === undefined ||
    terms_days === undefined ||
    notes === undefined ||
    terms === undefined ||
    reminder_subject === undefined ||
    reminder_body === undefined ||
    report_basis === undefined
  ) {
    return null
  }
  return (
    <InvoiceForm
      stored={{
        accent_color,
        layout,
        paper_size,
        terms_days,
        notes,
        terms,
        reminder_subject,
        reminder_body,
        report_basis,
      }}
      organization={organization}
      logo={logo ?? null}
    />
  )
}

export function InvoiceSettings() {
  const organization = useRead(organizationQuery)
  return <SettingsFrame>{organization && <Loaded organization={organization} />}</SettingsFrame>
}
