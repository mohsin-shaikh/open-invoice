import type { PartyDetails, PartyInput } from "../../db/repos/parties"
import type { ProblemInput } from "../../db/repos/common"
import {
  fromAddressValue,
  isBlankAddress,
  toAddressValue,
  type AddressValue,
} from "../fields"
import type { Role } from "./roles"

/** `key` tells rows apart while editing; `id` is the stored row's, if it has one. */
export type ContactRow = {
  key: string
  id?: string
  name: string
  email: string
  phone: string
  role: string
}

export type ExemptionRow = {
  key: string
  id?: string
  state: string
  certificate_number: string
  expires_on: string
}

export type ClientValues = {
  is_client: boolean
  is_supplier: boolean
  contractor: boolean
  name: string
  email: string
  phone: string
  tax_id: string
  currency: string
  terms: string
  tax: string
  notes: string
  contacts: ContactRow[]
  primary: string
  billingId?: string
  billing: AddressValue
  shippingId?: string
  sameAsBilling: boolean
  shipping: AddressValue
  exemptions: ExemptionRow[]
}

export const newContact = (): ContactRow => ({
  key: crypto.randomUUID(),
  name: "",
  email: "",
  phone: "",
  role: "",
})

export const newExemption = (): ExemptionRow => ({
  key: crypto.randomUUID(),
  state: "",
  certificate_number: "",
  expires_on: "",
})

export function clientValues(
  party: PartyDetails | undefined,
  role: Role,
  country: string,
): ClientValues {
  const billing = party?.addresses.find((address) => address.kind === "billing")
  const shipping = party?.addresses.find((address) => address.kind === "shipping")
  return {
    is_client: party?.is_client ?? role === "client",
    is_supplier: party?.is_supplier ?? role === "supplier",
    contractor: party?.is_contractor_1099 ?? false,
    name: party?.name ?? "",
    email: party?.email ?? "",
    phone: party?.phone ?? "",
    tax_id: party?.tax_id ?? "",
    currency: party?.currency ?? "",
    terms: party?.terms_days?.toString() ?? "",
    tax: party?.default_tax_group_id ?? "",
    notes: party?.notes ?? "",
    contacts: (party?.contacts ?? []).map((contact) => ({
      key: contact.id,
      id: contact.id,
      name: contact.name,
      email: contact.email ?? "",
      phone: contact.phone ?? "",
      role: contact.role ?? "",
    })),
    primary: party?.contacts.find((contact) => contact.is_primary)?.id ?? "",
    billingId: billing?.id,
    billing: toAddressValue(billing, country),
    shippingId: shipping?.id,
    sameAsBilling: !shipping,
    shipping: toAddressValue(shipping, country),
    exemptions: (party?.exemptions ?? []).map((exemption) => ({
      key: exemption.id,
      id: exemption.id,
      state: exemption.state,
      certificate_number: exemption.certificate_number ?? "",
      expires_on: exemption.expires_on ?? "",
    })),
  }
}

export const primaryKey = ({ contacts, primary }: ClientValues) =>
  contacts.some((contact) => contact.key === primary) ? primary : (contacts[0]?.key ?? "")

export function clientProblems(values: ClientValues) {
  const problems: ProblemInput[] = []
  const required = (field: string, value: string) => {
    if (!value.trim()) problems.push({ field, message: "is required" })
  }
  required("name", values.name)
  if (values.is_client && !/^\d{0,4}$/.test(values.terms.trim())) {
    problems.push({ field: "terms_days", message: "must be a whole number of days" })
  }
  values.contacts.forEach((contact, i) => required(`contacts[${i}].name`, contact.name))
  if (values.is_client) {
    values.exemptions.forEach((exemption, i) => required(`exemptions[${i}].state`, exemption.state))
  }
  return problems
}

export function clientInput(values: ClientValues, id?: string): PartyInput {
  const text = (value: string) => value.trim() || null
  const addresses: NonNullable<PartyInput["addresses"]> = []
  if (!isBlankAddress(values.billing)) {
    const address = fromAddressValue(values.billing)
    addresses.push({ id: values.billingId, kind: "billing", ...address })
  }
  // No shipping address means the client is shipped to at the billing one.
  if (!values.sameAsBilling && !isBlankAddress(values.shipping)) {
    const address = fromAddressValue(values.shipping)
    addresses.push({ id: values.shippingId, kind: "shipping", ...address })
  }
  const primary = primaryKey(values)
  return {
    id,
    name: values.name.trim(),
    is_client: values.is_client,
    is_supplier: values.is_supplier,
    // What only one role uses is left as stored while the party doesn't have that role.
    ...(values.is_supplier && { is_contractor_1099: values.contractor }),
    ...(values.is_client && {
      terms_days: values.terms.trim() ? Number(values.terms) : null,
      default_tax_group_id: values.tax || null,
      exemptions: values.exemptions.map((exemption) => ({
        id: exemption.id,
        state: exemption.state,
        certificate_number: text(exemption.certificate_number),
        expires_on: exemption.expires_on || null,
      })),
    }),
    email: text(values.email),
    phone: text(values.phone),
    tax_id: text(values.tax_id),
    currency: values.currency || null,
    notes: text(values.notes),
    contacts: values.contacts.map(({ key, id, name, email, phone, role }) => ({
      id,
      name: name.trim(),
      email: text(email),
      phone: text(phone),
      role: text(role),
      is_primary: key === primary,
    })),
    addresses,
  }
}
