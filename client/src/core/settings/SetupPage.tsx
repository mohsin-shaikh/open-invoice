import { countryPack } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldDescription, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { useState } from "react"
import { useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import { downloadBooks } from "../../db/downloadBooks"
import { ValidationError } from "../../db/repos/common"
import { organizationQuery, setSetting, updateOrganization } from "../../db/repos/settings"
import { saveTaxGroup, saveTaxRate } from "../../db/repos/taxes"
import {
  DecimalInput,
  fieldId,
  lowerFirst,
  problemAt,
  SelectField,
  showProblems,
  TextField,
} from "../fields"
import { FieldRow, FormSection, type FormError } from "../FormPage"
import { href, presets, type AppModule, type ModuleId, type Preset } from "../modules"
import { useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import "./settings.css"

const kinds: { value: Preset; label: string; detail: string }[] = [
  { value: "services", label: "Services", detail: "You sell your time and work." },
  { value: "shop", label: "Shop", detail: "You sell goods." },
  { value: "both", label: "Both", detail: "Work and goods." },
]

const labels = { name: "Business name", tax_name: "Tax name", rate: "Tax rate" }

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id) => b.includes(id))

type SetupPageProps = {
  modules: readonly AppModule[]
  /** Already on in this database. */
  enabled: readonly ModuleId[]
  onClose: () => void
}

export function SetupPage(props: SetupPageProps) {
  const organization = useRead(organizationQuery)
  return organization ? <SetupForm {...props} country={organization.tax_country} /> : null
}

function SetupForm({ modules, enabled, onClose, country }: SetupPageProps & { country: string }) {
  const pack = countryPack(country)
  const store = useStore()
  const navigate = useNavigate()
  const heading = useHeadingFocus()
  const [name, setName] = useState("")
  const [state, setState] = useState("")
  const [on, setOn] = useState<readonly ModuleId[]>(() =>
    enabled.length ? enabled : presets.services,
  )
  const [kind, setKind] = useState<Preset | "">(
    () => kinds.find(({ value }) => same(presets[value], on))?.value ?? (enabled.length ? "" : "services"),
  )
  const [taxName, setTaxName] = useState<string>()
  const [rate, setRate] = useState("")
  const [errors, setErrors] = useState<FormError[]>([])
  const [saving, setSaving] = useState(false)

  const stateName = pack.states.find((option) => option.value === state)?.label
  const suggested = stateName
    ? `${stateName} ${lowerFirst(pack.sales_tax_name)}`
    : pack.sales_tax_name
  const tax = taxName ?? (state ? suggested : "")

  const finish = async () => {
    const business = name.trim()
    const typed = taxName?.trim()
    const problems = [
      ...(business ? [] : [{ field: "name", message: "is required" }]),
      ...(typed && !rate ? [{ field: "rate", message: "is needed to add this tax" }] : []),
    ]
    setSaving(true)
    try {
      if (problems.length) throw new ValidationError(problems)
      await store.write((db, actor) => {
        updateOrganization(
          db,
          { name: business, ...(state && { state, country_code: pack.code }) },
          actor,
        )
        setSetting(db, "modules", [...on], actor)
        if (rate) {
          const label = tax.trim() || suggested
          const jurisdiction = pack.tax_levels[0].value
          const id = saveTaxRate(db, { name: label, rate, jurisdiction }, actor)
          saveTaxGroup(db, { name: label, rate_ids: [id] }, actor)
        }
      })
      await navigate(href("invoices/new"), { replace: true })
    } catch (error) {
      setErrors(showProblems(error, labels))
      setSaving(false)
    }
  }

  return (
    <main className="nx-connect">
      <form
        className="nx-page"
        aria-label="Set up your business"
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          void finish()
        }}
      >
        <h1 ref={heading} tabIndex={-1}>
          Set up your business
        </h1>
        <p>A few details, then your first invoice. You can change all of them in Settings.</p>
        {errors.length > 0 && (
          <div className="nx-errors" role="alert">
            <ul>
              {errors.map((error) => (
                <li key={error.message}>{error.message}</li>
              ))}
            </ul>
          </div>
        )}
        <FormSection title="Business">
          <TextField
            label="Business name"
            id={fieldId("name")}
            error={problemAt(errors, "name")}
            required
            autoComplete="organization"
            value={name}
            onValueChange={setName}
          />
          <SelectField
            label={pack.state_label}
            value={state}
            onValueChange={setState}
            options={[{ value: "", label: `No ${lowerFirst(pack.state_label)}` }, ...pack.states]}
          />
        </FormSection>
        <FormSection title="What you do">
          <Field className="nx-field">
            <FieldLabel>Kind of business</FieldLabel>
            <RadioGroup
              value={kind}
              onValueChange={(value) => {
                setKind(value as Preset)
                setOn(presets[value as Preset])
              }}
            >
              {kinds.map((option) => (
                <label data-slot="label" className="nx-option" key={option.value}>
                  <Radio value={option.value}>
                    <RadioIndicator />
                  </Radio>
                  <span>
                    {option.label} <span className="nx-muted">{option.detail}</span>
                  </span>
                </label>
              ))}
            </RadioGroup>
          </Field>
          <fieldset className="nx-fieldset">
            <legend>Turn on</legend>
            {modules.map((module) => (
              <Field className="nx-module" key={module.id}>
                <Checkbox
                  checked={on.includes(module.id)}
                  onCheckedChange={(checked) =>
                    setOn((current) =>
                      checked === true
                        ? [...current, module.id]
                        : current.filter((id) => id !== module.id),
                    )
                  }
                >
                  <CheckboxIndicator />
                </Checkbox>
                <div>
                  <FieldLabel>{module.name}</FieldLabel>
                  <FieldDescription>{module.description}</FieldDescription>
                </div>
              </Field>
            ))}
          </fieldset>
        </FormSection>
        <FormSection
          title="Sales tax (optional)"
          description="Leave the rate empty to skip. Rates vary by address, so check yours."
        >
          <FieldRow>
            <TextField
              label="Tax name"
              autoComplete="off"
              value={tax}
              onValueChange={setTaxName}
            />
            <DecimalInput
              label="Tax rate (%)"
              id={fieldId("rate")}
              error={problemAt(errors, "rate")}
              value={rate}
              onValueChange={(next) => setRate(next.replace(/\s*%$/, ""))}
            />
          </FieldRow>
        </FormSection>
        <div className="nx-setup-actions">
          <Button type="submit" data-variant="solid" disabled={saving}>
            Create first invoice
          </Button>
          <Button onClick={() => void downloadBooks(store)}>Download a copy</Button>
          <Button onClick={onClose}>Close file</Button>
        </div>
      </form>
    </main>
  )
}
