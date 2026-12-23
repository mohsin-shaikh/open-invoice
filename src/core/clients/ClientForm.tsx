import { countryPack } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Checkbox, CheckboxIndicator } from "@ui-sdk/react/checkbox"
import { Field, FieldError, FieldLabel } from "@ui-sdk/react/field"
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio"
import { toast } from "@ui-sdk/react/toast"
import { useEffect, useState } from "react"
import { flushSync } from "react-dom"
import { useNavigate, useParams } from "react-router"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { partyQuery, saveParty, type PartyDetails } from "../../db/repos/parties"
import { organizationQuery, settingQuery, type Organization } from "../../db/repos/settings"
import { taxGroupsQuery } from "../../db/repos/taxes"
import {
  AddressFields,
  CurrencySelect,
  DateField,
  fieldId,
  lowerFirst,
  problemAt,
  SelectField,
  showProblems,
  TextAreaField,
  TextField,
  useLeaveGuard,
} from "../fields"
import { FieldRow, FormPage, FormSection, type FormError } from "../FormPage"
import { href } from "../modules"
import { useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import {
  clientInput,
  clientProblems,
  clientValues,
  newContact,
  newExemption,
  primaryKey,
  type ClientValues,
} from "./clientValues"
import { ROLES, type Role } from "./roles"

const LABELS = {
  tax_id: "Tax ID",
  terms_days: "Payment terms",
  "contacts[].name": "Contact {n} name",
  "exemptions[].state": "Exemption {n} state",
}

const allTaxes = taxGroupsQuery({ includeArchived: true })
const termsQuery = settingQuery("terms_days")

const focus = (id: string) => document.getElementById(id)?.focus()

function Choice({
  label,
  id,
  error,
  checked,
  onChange,
}: {
  label: string
  id?: string
  error?: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <Field className="nx-check" invalid={error ? true : undefined}>
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)}>
        <CheckboxIndicator />
      </Checkbox>
      <FieldLabel>{label}</FieldLabel>
      {error && <FieldError match>{error}</FieldError>}
    </Field>
  )
}

type PartyFormProps = { role: Role; party?: PartyDetails; organization: Organization }

function PartyForm({ role, party, organization }: PartyFormProps) {
  const { noun, title, path } = ROLES[role]
  const other = ROLES[role === "client" ? "supplier" : "client"]
  const labels = { ...LABELS, name: `${title} name`, [other.flag]: `Also a ${other.noun}` }
  const store = useStore()
  const navigate = useNavigate()
  const taxes = useRead(allTaxes)
  const terms = useRead(termsQuery)
  const [initial] = useState(() => clientValues(party, role, organization.tax_country))
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<FormError[]>([])
  const [saving, setSaving] = useState(false)
  const [savedId, setSavedId] = useState<string>()
  const dirty = JSON.stringify(values) !== JSON.stringify(initial)
  const guard = useLeaveGuard(dirty && !savedId, values.name.trim() || `this ${noun}`)

  useEffect(() => {
    if (savedId) void navigate(href(`${path}/${savedId}`))
  }, [savedId, path, navigate])

  const set = <K extends keyof ClientValues>(key: K, value: ClientValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }))

  const setRow = <K extends "contacts" | "exemptions">(
    list: K,
    index: number,
    changes: Partial<ClientValues[K][number]>,
  ) =>
    setValues((current) => ({
      ...current,
      [list]: current[list].map((row, i) => (i === index ? { ...row, ...changes } : row)),
    }))

  const add = (list: "contacts" | "exemptions", first: (index: number) => string) => {
    const index = values[list].length
    flushSync(() =>
      list === "contacts"
        ? set("contacts", [...values.contacts, newContact()])
        : set("exemptions", [...values.exemptions, newExemption()]),
    )
    focus(first(index))
  }

  // Focus goes to the row that took the removed one's place, or to the button that adds one.
  const remove = (list: "contacts" | "exemptions", index: number) => {
    flushSync(() =>
      setValues((current) => ({ ...current, [list]: current[list].filter((_, i) => i !== index) })),
    )
    setErrors([])
    const left = values[list].length - 1
    focus(left ? `remove-${list}-${Math.min(index, left - 1)}` : `add-${list}`)
  }

  const save = async () => {
    const problems = clientProblems(values)
    if (problems.length) {
      setErrors(showProblems(new ValidationError(problems), labels))
      return
    }
    setSaving(true)
    try {
      const id = await store.write((db, actor) =>
        saveParty(db, clientInput(values, party?.id), actor),
      )
      toast(party ? `Saved ${values.name.trim()}` : `Added ${values.name.trim()}`)
      setSavedId(id)
    } catch (error) {
      setErrors(showProblems(error, labels))
      setSaving(false)
    }
  }

  const error = (path: string) => problemAt(errors, path)
  const { states, state_label } = countryPack(organization.tax_country)
  const exemptState = (state: string) => [
    { value: "", label: `Choose a ${lowerFirst(state_label)}` },
    ...(state && !states.some((other) => other.value === state)
      ? [{ value: state, label: state }]
      : []),
    ...states,
  ]

  return (
    <>
      <FormPage
        title={party ? `Edit ${party.name}` : `New ${noun}`}
        saving={saving}
        errors={errors}
        onSubmit={() => void save()}
        onCancel={() => void navigate(href(party ? `${path}/${party.id}` : path))}
      >
        <FormSection title={title}>
          <TextField
            label={`${title} name`}
            id={fieldId("name")}
            error={error("name")}
            autoComplete="off"
            value={values.name}
            onValueChange={(value) => set("name", value)}
          />
          <FieldRow>
            <TextField
              label={`${title} email`}
              type="email"
              autoComplete="off"
              value={values.email}
              onValueChange={(value) => set("email", value)}
            />
            <TextField
              label={`${title} phone`}
              type="tel"
              autoComplete="off"
              value={values.phone}
              onValueChange={(value) => set("phone", value)}
            />
          </FieldRow>
          <TextField
            label="Tax ID"
            id={fieldId("tax_id")}
            error={error("tax_id")}
            description="Don't enter a Social Security number, because the books aren't encrypted."
            autoComplete="off"
            value={values.tax_id}
            onValueChange={(value) => set("tax_id", value)}
          />
          <Choice
            label={`Also a ${other.noun}`}
            id={fieldId(other.flag)}
            error={error(other.flag)}
            checked={values[other.flag]}
            onChange={(checked) => set(other.flag, checked)}
          />
        </FormSection>

        <FormSection title={values.is_client ? "Invoicing" : "Purchasing"}>
          <FieldRow>
            <CurrencySelect
              value={values.currency}
              defaultOption={`Default (${organization.default_currency})`}
              onValueChange={(value) => set("currency", value)}
            />
            {values.is_client && (
              <>
                <TextField
                  label="Payment terms (days)"
                  id={fieldId("terms_days")}
                  error={error("terms_days")}
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder={`Default (${terms ?? 30})`}
                  value={values.terms}
                  onValueChange={(value) => set("terms", value)}
                />
                <SelectField
                  label="Default tax"
                  value={values.tax}
                  onValueChange={(value) => set("tax", value)}
                  options={[
                    { value: "", label: "No default" },
                    ...(taxes ?? [])
                      .filter((tax) => !tax.archived_at || tax.id === values.tax)
                      .map((tax) => ({ value: tax.id, label: tax.name })),
                  ]}
                />
              </>
            )}
          </FieldRow>
          <TextAreaField
            label="Notes"
            description="Only you see these."
            value={values.notes}
            onValueChange={(value) => set("notes", value)}
          />
          {values.is_supplier && (
            <Choice
              label="1099 contractor"
              checked={values.contractor}
              onChange={(checked) => set("contractor", checked)}
            />
          )}
        </FormSection>

        <FormSection title="Contacts">
          {values.contacts.map((contact, i) => {
            const n = i + 1
            return (
              <div className="nx-row-group nx-pairs" key={contact.key}>
                <FieldRow>
                  <TextField
                    label={`Contact ${n} name`}
                    id={fieldId(`contacts[${i}].name`)}
                    error={error(`contacts[${i}].name`)}
                    autoComplete="off"
                    value={contact.name}
                    onValueChange={(name) => setRow("contacts", i, { name })}
                  />
                  <TextField
                    label={`Contact ${n} role`}
                    autoComplete="off"
                    value={contact.role}
                    onValueChange={(role) => setRow("contacts", i, { role })}
                  />
                  <TextField
                    label={`Contact ${n} email`}
                    type="email"
                    autoComplete="off"
                    value={contact.email}
                    onValueChange={(email) => setRow("contacts", i, { email })}
                  />
                  <TextField
                    label={`Contact ${n} phone`}
                    type="tel"
                    autoComplete="off"
                    value={contact.phone}
                    onValueChange={(phone) => setRow("contacts", i, { phone })}
                  />
                </FieldRow>
                <Button id={`remove-contacts-${i}`} onClick={() => remove("contacts", i)}>
                  Remove contact {n}
                </Button>
              </div>
            )
          })}
          {values.contacts.length > 1 && (
            <Field className="nx-choices">
              <FieldLabel>Primary contact</FieldLabel>
              <RadioGroup
                value={primaryKey(values)}
                onValueChange={(key) => key && set("primary", key)}
              >
                {values.contacts.map((contact, i) => (
                  <label className="nx-choice" key={contact.key}>
                    <Radio value={contact.key}>
                      <RadioIndicator />
                    </Radio>
                    {contact.name.trim() || `Contact ${i + 1}`}
                  </label>
                ))}
              </RadioGroup>
            </Field>
          )}
          <Button
            id="add-contacts"
            className="nx-add"
            onClick={() => add("contacts", (i) => fieldId(`contacts[${i}].name`))}
          >
            Add contact
          </Button>
        </FormSection>

        <FormSection title="Addresses">
          <AddressFields
            legend="Billing address"
            prefix="Billing"
            idPrefix="billing"
            value={values.billing}
            onChange={(value) => set("billing", value)}
          />
          {values.is_client && (
            <>
              <Choice
                label="Ship to the billing address"
                checked={values.sameAsBilling}
                onChange={(checked) => set("sameAsBilling", checked)}
              />
              {!values.sameAsBilling && (
                <AddressFields
                  legend="Ship-to address"
                  prefix="Ship-to"
                  idPrefix="shipping"
                  value={values.shipping}
                  onChange={(value) => set("shipping", value)}
                />
              )}
            </>
          )}
        </FormSection>

        {values.is_client && (
          <FormSection
            title="Tax exemptions"
            description="For a client you don't charge sales tax, with the certificate they gave you."
          >
            {values.exemptions.map((exemption, i) => {
              const n = i + 1
              return (
                <div className="nx-row-group" key={exemption.key}>
                  <FieldRow>
                    <SelectField
                      label={`Exemption ${n} state`}
                      id={fieldId(`exemptions[${i}].state`)}
                      error={error(`exemptions[${i}].state`)}
                      value={exemption.state}
                      options={exemptState(exemption.state)}
                      onValueChange={(state) => setRow("exemptions", i, { state })}
                    />
                    <TextField
                      label={`Exemption ${n} certificate number`}
                      autoComplete="off"
                      value={exemption.certificate_number}
                      onValueChange={(certificate_number) =>
                        setRow("exemptions", i, { certificate_number })
                      }
                    />
                    <DateField
                      label={`Exemption ${n} expiry date`}
                      value={exemption.expires_on}
                      onValueChange={(expires_on) => setRow("exemptions", i, { expires_on })}
                    />
                  </FieldRow>
                  <Button id={`remove-exemptions-${i}`} onClick={() => remove("exemptions", i)}>
                    Remove exemption {n}
                  </Button>
                </div>
              )
            })}
            <Button
              id="add-exemptions"
              className="nx-add"
              onClick={() => add("exemptions", (i) => fieldId(`exemptions[${i}].state`))}
            >
              Add exemption
            </Button>
          </FormSection>
        )}
      </FormPage>
      {guard.dialog}
    </>
  )
}

function NewParty({ role }: { role: Role }) {
  const organization = useRead(organizationQuery)
  return organization ? <PartyForm role={role} organization={organization} /> : null
}

export const NewClientPage = () => <NewParty key="client" role="client" />

export const NewSupplierPage = () => <NewParty key="supplier" role="supplier" />

function EditParty({ role }: { role: Role }) {
  const { title, list, path, flag } = ROLES[role]
  const { id = "" } = useParams()
  const party = useRead(partyQuery(id))
  const organization = useRead(organizationQuery)
  if (party === undefined || !organization) return null
  if (!party?.[flag]) {
    return <RecordNotFound title={`${title} not found`} list={list} path={path} />
  }
  return (
    <PartyForm key={`${role} ${party.id}`} role={role} party={party} organization={organization} />
  )
}

export const EditClientPage = () => <EditParty role="client" />

export const EditSupplierPage = () => <EditParty role="supplier" />
