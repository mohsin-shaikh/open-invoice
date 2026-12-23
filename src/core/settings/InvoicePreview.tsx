import { useQuery } from "../../db/hooks"
import { previewDraft, type DocumentDetails } from "../../db/repos/documents"
import type { Organization } from "../../db/repos/settings"
import { listTaxGroups } from "../../db/repos/taxes"
import { addDays } from "../../db/repos/common"
import type { Query } from "../../db/store"
import { PaperSheet, type PaperClient, type PaperLook } from "../paper"
import { today } from "../read"

const client: PaperClient = {
  name: "Sample client",
  email: "accounts@sample.example",
  phone: null,
  tax_id: null,
  contact: null,
  billing_address: {
    line1: "100 Example Street",
    line2: null,
    city: "Austin",
    state: "TX",
    postal_code: "78701",
    country_code: "US",
  },
  shipping_address: null,
  exemptions: [],
}

const sampleQuery = (date: string, currency: string): Query<DocumentDetails> => ({
  key: `sampleInvoice:${date}:${currency}`,
  areas: ["settings", "taxes"],
  read: (db) => {
    const tax_group_id = listTaxGroups(db)[0]?.id ?? null
    return previewDraft(db, {
      type: "invoice",
      issue_date: date,
      due_date: addDays(date, 30),
      currency,
      lines: [
        { id: "1", name: "Design work", quantity: "8", unit_price: "120", tax_group_id },
        { id: "2", name: "Materials", quantity: "1", unit_price: "240", tax_group_id },
      ],
    })
  },
})

type InvoicePreviewProps = {
  business: Organization
  logo: string | null
  look: PaperLook
  notes: string
  terms: string
}

export function InvoicePreview({ business, logo, look, notes, terms }: InvoicePreviewProps) {
  const { data } = useQuery(sampleQuery(today(), business.default_currency))
  if (!data) return null
  return (
    <PaperSheet
      document={{ ...data, notes: notes || null, terms: terms || null }}
      business={business}
      client={client}
      logo={logo}
      look={look}
    />
  )
}
