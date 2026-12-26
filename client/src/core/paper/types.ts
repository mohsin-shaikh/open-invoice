import type { DocumentDetails, PartySnapshot } from "../../db/repos/documents.ts"

export type PaperLayout = "classic" | "modern"
export type PaperSize = "letter" | "a4"

export type PaperBusiness = {
  name: string
  legal_name?: string | null
  email?: string | null
  phone?: string | null
  website?: string | null
  tax_id?: string | null
  tax_country?: string | null
  address_line1?: string | null
  address_line2?: string | null
  city?: string | null
  state?: string | null
  postal_code?: string | null
  country_code?: string | null
}

export type PaperLook = {
  accent_color?: string | null
  layout?: PaperLayout | null
  paper_size?: PaperSize | null
}

export type PaperClient = PartySnapshot

/**
 * `business`, `client` and `look` are only read for a draft: an issued document uses its own
 * snapshots. `logo` is the image as a data URL; for an issued document, the one its snapshot names.
 */
export type PaperProps = {
  document: DocumentDetails
  logo?: string | null
  business?: PaperBusiness | null
  client?: PaperClient | null
  look?: PaperLook | null
  /** The number of the invoice a credit note was made from. */
  source?: string | null
  /** How a sales receipt was paid. */
  method?: string | null
  /** On the client's page: what of an invoice was paid or credited, as one amount in minor units. */
  settled?: number
}
