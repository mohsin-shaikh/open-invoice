import { countryPack } from "@open-invoice/shared"
import { useStore } from "../../db/hooks"
import { ValidationError } from "../../db/repos/common"
import { organizationQuery, updateOrganization, type Organization } from "../../db/repos/settings"
import {
  AddressFields,
  CurrencySelect,
  fieldId,
  fromAddressValue,
  isBlankAddress,
  problemAt,
  TextField,
  toAddressValue,
} from "../fields"
import { FieldRow, FormPage, FormSection } from "../FormPage"
import { useRead } from "../read"
import { SettingsFrame } from "./SettingsFrame"
import { useSettingsForm } from "./useSettingsForm"

const texts = ["name", "legal_name", "tax_id", "email", "phone", "website"] as const

function businessValues(organization: Organization) {
  const address = {
    line1: organization.address_line1,
    line2: organization.address_line2,
    city: organization.city,
    state: organization.state,
    postal_code: organization.postal_code,
    country_code: organization.country_code,
  }
  const blank = Object.values(address).every((part) => !part)
  return {
    ...(Object.fromEntries(texts.map((key) => [key, organization[key] ?? ""])) as Record<
      (typeof texts)[number],
      string
    >),
    address: toAddressValue(blank ? null : address, organization.tax_country),
    currency: organization.default_currency,
  }
}

type Values = ReturnType<typeof businessValues>

function changes(values: Values, home: string) {
  const address = fromAddressValue(values.address)
  // The country that's filled in for you isn't an address by itself.
  const unused = isBlankAddress(values.address) && address.country_code === home
  return {
    name: values.name.trim(),
    legal_name: values.legal_name.trim() || null,
    tax_id: values.tax_id.trim() || null,
    email: values.email.trim() || null,
    phone: values.phone.trim() || null,
    website: values.website.trim() || null,
    address_line1: address.line1,
    address_line2: address.line2,
    city: address.city,
    state: address.state,
    postal_code: address.postal_code,
    country_code: unused ? null : address.country_code,
    default_currency: values.currency,
  }
}

function BusinessForm({ organization }: { organization: Organization }) {
  const store = useStore()
  const form = useSettingsForm(() => businessValues(organization), {
    what: "your business details",
    saved: "Business details saved",
    labels: { name: "Business name", default_currency: "Default currency" },
    save: async (values) => {
      const next = changes(values, organization.tax_country)
      if (!next.name) throw new ValidationError([{ field: "name", message: "is required" }])
      await store.write((db, actor) => updateOrganization(db, next, actor))
      return businessValues({ ...organization, ...next })
    },
  })
  const { values, set } = form
  const pack = countryPack(organization.tax_country)

  return (
    <>
      <FormPage
        title="Business"
        saving={form.saving}
        errors={form.errors}
        onSubmit={() => void form.submit()}
        onCancel={form.reset}
      >
        <FormSection title="Your business" description="Shown on your invoices.">
          <TextField
            label="Business name"
            id={fieldId("name")}
            error={problemAt(form.errors, "name")}
            autoComplete="organization"
            value={values.name}
            onValueChange={(value) => set("name", value)}
          />
          <FieldRow>
            <TextField
              label="Legal name"
              autoComplete="off"
              value={values.legal_name}
              onValueChange={(value) => set("legal_name", value)}
            />
            <TextField
              label={pack.tax_id_label}
              autoComplete="off"
              value={values.tax_id}
              onValueChange={(value) => set("tax_id", value)}
            />
          </FieldRow>
          <p className="nx-muted">Tax country: {pack.name}</p>
          <FieldRow>
            <TextField
              label="Email"
              type="email"
              autoComplete="email"
              value={values.email}
              onValueChange={(value) => set("email", value)}
            />
            <TextField
              label="Phone"
              type="tel"
              autoComplete="tel"
              value={values.phone}
              onValueChange={(value) => set("phone", value)}
            />
          </FieldRow>
          <TextField
            label="Website"
            autoComplete="url"
            value={values.website}
            onValueChange={(value) => set("website", value)}
          />
        </FormSection>
        <FormSection title="Address">
          <AddressFields value={values.address} onChange={(value) => set("address", value)} />
        </FormSection>
        <FormSection title="Currency">
          <CurrencySelect
            label="Default currency"
            id={fieldId("default_currency")}
            description="A new currency applies to new records only."
            value={values.currency}
            onValueChange={(value) => set("currency", value)}
          />
        </FormSection>
      </FormPage>
      {form.guard}
    </>
  )
}

export function BusinessSettings() {
  const organization = useRead(organizationQuery)
  return (
    <SettingsFrame>{organization && <BusinessForm organization={organization} />}</SettingsFrame>
  )
}
