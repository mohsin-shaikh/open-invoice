export type Option = { value: string; label: string }

/** What is true of one country's books. */
export type CountryPack = {
  /** A two-letter code such as US. */
  code: string
  name: string
  currency: string
  paper_size: "letter" | "a4"
  states: Option[]
  state_label: string
  postal_label: string
  /** The business's tax ID. */
  tax_id_label: string
  prints_client_tax_id: boolean
  sales_tax_name: string
  /** In the order they are listed. */
  tax_levels: Option[]
  /** `line` is the line of the tax form the category is reported on. */
  expense_categories: { name: string; line: string }[]
}
