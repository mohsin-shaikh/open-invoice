import type { DocumentType } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { newInvoice, type DocumentDraft } from "../../db/repos/documents"
import { getItem, type ItemWithPrices } from "../../db/repos/items"
import { newPurchaseOrder } from "../../db/repos/purchases"
import { newReceipt } from "../../db/repos/sales"
import { getOrganization } from "../../db/repos/settings"

/** The fields the person has set themselves, which a new client or date leaves alone. */
export type Touched = Set<string>

// A sales receipt's tax is where the shop is, and a purchase order starts with none.
function fresh(db: Database, type: DocumentType, party_id: string | null, today: string) {
  if (type === "sales_receipt") return newReceipt(db, { party_id, today })
  if (type === "purchase_order") return newPurchaseOrder(db, { party_id, today })
  return newInvoice(db, { party_id, today })
}

/** What a client, or a purchase order's supplier, gives a new document of this type. */
export function clientDefaults(
  db: Database,
  type: DocumentType,
  party_id: string | null,
  today: string,
) {
  const draft = fresh(db, type, party_id, today)
  return {
    currency: draft.currency!,
    due_date: draft.due_date ?? "",
    is_exempt: draft.is_exempt ?? false,
    tax: draft.lines[0].tax_group_id ?? null,
  }
}

export type ClientDefaults = ReturnType<typeof clientDefaults>

export type Price = (item: ItemWithPrices, currency: string) => string

const sellingPrice: Price = (item, currency) =>
  item.prices.find((price) => price.currency === currency)?.unit_price ?? ""

/**
 * What a line of this type of document charges for an item. A purchase order pays its cost, which
 * is only known in the business's currency.
 */
export function priceOf(db: Database, type: DocumentType): Price {
  if (type !== "purchase_order") return sellingPrice
  const business = getOrganization(db).default_currency
  return (item, currency) => (currency === business ? (item.cost ?? "") : "")
}

/** `next` for a field that still holds the old default, or nothing, and wasn't set by hand. */
export const follow = <T>(touched: Touched, key: string, current: T, was: T, next: T) =>
  !touched.has(key) && (current === was || current == null || current === "") ? next : current

/** Takes the new defaults for whatever still holds the old ones and wasn't set by hand. */
export function withDefaults(
  db: Database,
  draft: DocumentDraft,
  before: ClientDefaults,
  after: ClientDefaults,
  touched: Touched,
): DocumentDraft {
  const currency = follow(touched, "currency", draft.currency!, before.currency, after.currency)
  const priced = repriced(db, draft, currency, touched)
  return {
    ...priced,
    is_exempt: follow(touched, "is_exempt", draft.is_exempt!, before.is_exempt, after.is_exempt),
    lines: priced.lines.map((line) => {
      const taxable = !line.item_id || getItem(db, line.item_id)?.is_taxable !== false
      if (!taxable) return line
      const tax_group_id = follow(
        touched,
        `tax:${line.id}`,
        line.tax_group_id ?? null,
        before.tax,
        after.tax,
      )
      return { ...line, tax_group_id }
    }),
  }
}

/** In another currency, prices that came from an item are the item's price in that one. */
export function repriced(
  db: Database,
  draft: DocumentDraft,
  currency: string,
  touched: Touched,
): DocumentDraft {
  if (currency === draft.currency) return draft
  const price = priceOf(db, draft.type)
  return {
    ...draft,
    currency,
    lines: draft.lines.map((line) => {
      if (!line.item_id || touched.has(`price:${line.id}`)) return line
      const item = getItem(db, line.item_id)
      if (!item || (line.unit_price ?? "") !== price(item, draft.currency!)) return line
      return { ...line, unit_price: price(item, currency) }
    }),
  }
}

/** Fills a line from its item, keeping whatever was typed in place of the last item's details. */
export function withItem(
  line: DocumentDraft["lines"][number],
  item: ItemWithPrices | null,
  previous: ItemWithPrices | undefined,
  price: (item: ItemWithPrices) => string,
  suggested: string | null,
  touched: Touched,
) {
  if (!item) return { ...line, item_id: null }
  const fill = (current: string | null | undefined, was: string | null | undefined, next: string) =>
    !current || current === (was ?? "") ? next : current
  const taxed = touched.has(`tax:${line.id}`)
  return {
    ...line,
    item_id: item.id,
    name: fill(line.name, previous?.name, item.name),
    description: fill(line.description, previous?.description, item.description ?? ""),
    unit_label: fill(line.unit_label, previous?.unit_label, item.unit_label ?? ""),
    unit_price: fill(line.unit_price, previous && price(previous), price(item)),
    tax_group_id: taxed
      ? line.tax_group_id
      : item.is_taxable
        ? (line.tax_group_id ?? suggested)
        : null,
  }
}
