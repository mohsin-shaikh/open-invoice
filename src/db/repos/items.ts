import { minorDigits, MoneyError, parseDecimal } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { row, rows } from "../query.ts"
import type { Query } from "../store.ts"
import {
  check,
  find,
  groupBy,
  record,
  setArchived,
  syncChildren,
  upsert,
  type ProblemInput,
} from "./common.ts"

export type ItemPrice = { currency: string; unit_price: string }

export type Item = {
  id: string
  type: "service" | "product"
  name: string
  description: string | null
  sku: string | null
  barcode: string | null
  unit_label: string | null
  cost: string | null
  is_taxable: boolean
  tracks_stock: boolean
  reorder_level: string | null
  archived_at: string | null
}

export type ItemWithPrices = Item & { prices: ItemPrice[] }

/** Anything left out stays as it is. `prices`, if given, replaces the stored ones. */
export type ItemInput = Partial<Omit<Item, "archived_at">> & { prices?: ItemPrice[] }

export type ItemFilter = { includeArchived?: boolean }

const FLAGS = ["is_taxable", "tracks_stock"]

const prices = (db: Database, where: string, params: string[] = []) =>
  rows<ItemPrice & { item_id: string }>(
    db,
    `SELECT item_id, currency, unit_price FROM item_prices ${where} ORDER BY currency`,
    params
  )

export function listItems(db: Database, { includeArchived }: ItemFilter = {}): ItemWithPrices[] {
  const byItem = groupBy(prices(db, ""), (price) => price.item_id)
  return rows(
    db,
    `SELECT * FROM items ${includeArchived ? "" : "WHERE archived_at IS NULL"}
     ORDER BY name COLLATE NOCASE, id`
  ).map((found) => ({
    ...record<Item>(found, FLAGS),
    prices: (byItem.get(String(found.id)) ?? []).map(({ currency, unit_price }) => ({
      currency,
      unit_price,
    })),
  }))
}

export function getItem(db: Database, id: string): ItemWithPrices | null {
  const found = find(db, "items", id)
  if (!found) return null
  return {
    ...record<Item>(found, FLAGS),
    prices: prices(db, "WHERE item_id = ?", [id]).map(({ currency, unit_price }) => ({
      currency,
      unit_price,
    })),
  }
}

/** The item a scanned or typed code names: its barcode, else its SKU ignoring case. */
export function findByCode(db: Database, code: string): ItemWithPrices | null {
  const wanted = code.trim()
  if (!wanted) return null
  const found = row<{ id: string }>(
    db,
    `SELECT id FROM items
     WHERE archived_at IS NULL AND (barcode = ?1 OR lower(sku) = lower(?1))
     ORDER BY barcode IS NOT ?1, name COLLATE NOCASE, id LIMIT 1`,
    [wanted]
  )
  return found ? getItem(db, found.id) : null
}

export function saveItem(db: Database, input: ItemInput, actor = "local") {
  const { prices: wanted, ...fields } = input
  const current = input.id ? find(db, "items", input.id) : undefined
  const problems: ProblemInput[] = []
  const number = (field: string, value: string | null | undefined) => {
    if (value == null) return
    try {
      parseDecimal(value, field)
    } catch (error) {
      if (!(error instanceof MoneyError)) throw error
      problems.push({ field, message: error.message.slice(field.length + 1) })
    }
  }
  if (!String(fields.name ?? current?.name ?? "").trim()) {
    problems.push({ field: "name", message: "is required" })
  }
  if (!(fields.type ?? current?.type)) problems.push({ field: "type", message: "is required" })
  number("cost", fields.cost)
  number("reorder_level", fields.reorder_level)
  wanted?.forEach((price, i) => {
    number(`prices[${i}].unit_price`, price.unit_price)
    try {
      minorDigits(price.currency)
    } catch {
      problems.push({ field: `prices[${i}].currency`, message: "isn't a currency code" })
    }
    if (wanted.findIndex((other) => other.currency === price.currency) !== i) {
      problems.push({ field: `prices[${i}].currency`, message: "has a price already" })
    }
  })
  check(problems)

  const id = upsert(db, "items", input.id, fields, actor)
  if (wanted) {
    const children = { table: "item_prices", parent: "item_id", parentId: id, actor }
    syncChildren(db, { ...children, key: "currency", values: wanted })
  }
  return id
}

export const archiveItem = (db: Database, id: string, actor = "local", archived = true) =>
  setArchived(db, "items", id, archived, actor)

export const itemsQuery = (filter: ItemFilter = {}): Query<ItemWithPrices[]> => ({
  key: `items:${Boolean(filter.includeArchived)}`,
  areas: ["items"],
  read: (db) => listItems(db, filter),
})

export const itemQuery = (id: string): Query<ItemWithPrices | null> => ({
  key: `item:${id}`,
  areas: ["items"],
  read: (db) => getItem(db, id),
})
