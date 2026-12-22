import type { Database } from "sql.js"
import { newInvoice, type DocumentDraft } from "../../db/repos/documents"
import { getItem, type ItemWithPrices } from "../../db/repos/items"

/** The fields the person has set themselves, which a new client or date leaves alone. */
export type Touched = Set<string>

export function clientDefaults(db: Database, party_id: string | null, today: string) {
  const draft = newInvoice(db, { party_id, today })
  return {
    currency: draft.currency!,
    due_date: draft.due_date!,
    is_exempt: draft.is_exempt!,
    tax: draft.lines[0].tax_group_id ?? null,
  }
}

export type ClientDefaults = ReturnType<typeof clientDefaults>

export const priceIn = (item: ItemWithPrices, currency: string) =>
  item.prices.find((price) => price.currency === currency)?.unit_price ?? ""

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
  return {
    ...draft,
    currency,
    lines: draft.lines.map((line) => {
      if (!line.item_id || touched.has(`price:${line.id}`)) return line
      const item = getItem(db, line.item_id)
      if (!item || (line.unit_price ?? "") !== priceIn(item, draft.currency!)) return line
      return { ...line, unit_price: priceIn(item, currency) }
    }),
  }
}

/** Fills a line from its item, keeping whatever was typed in place of the last item's details. */
export function withItem(
  line: DocumentDraft["lines"][number],
  item: ItemWithPrices | null,
  previous: ItemWithPrices | undefined,
  currency: string,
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
    unit_price: fill(
      line.unit_price,
      previous && priceIn(previous, currency),
      priceIn(item, currency),
    ),
    tax_group_id: taxed
      ? line.tax_group_id
      : item.is_taxable
        ? (line.tax_group_id ?? suggested)
        : null,
  }
}
