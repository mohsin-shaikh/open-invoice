import type { DraftLine } from "../../db/repos/documents"
import type { ItemWithPrices } from "../../db/repos/items"
import { quantityUnits, unitsText } from "../../db/repos/stock"
import { withItem, type Touched } from "./defaults"
import { isShipping, ordered } from "./useDraft"

// One, in the millionths quantities are counted in.
const ONE = 1_000_000n

/** Null for what isn't a quantity, which is left as it is. Nothing typed counts as none. */
function plusOne(quantity: string | null | undefined) {
  const units = quantityUnits(quantity?.trim() || "0")
  return units === null ? null : unitsText(units + ONE)
}

const isBlank = (line: DraftLine) =>
  !line.item_id &&
  !line.billed &&
  !line.name?.trim() &&
  !line.description?.trim() &&
  !line.unit_price?.trim()

/** The lines after one more of an item is scanned, and how many its line then has. */
export function addScanned(
  lines: readonly DraftLine[],
  item: ItemWithPrices,
  price: (item: ItemWithPrices) => string,
  suggested: string | null,
  touched: Touched,
) {
  const items = lines.filter((line) => !isShipping(line))
  // A line that bills work says what was done, not how many were sold.
  const same = items.find(
    (line) => line.item_id === item.id && !line.billed && plusOne(line.quantity) !== null,
  )
  if (same) {
    const quantity = plusOne(same.quantity)!
    return { lines: lines.map((line) => (line === same ? { ...line, quantity } : line)), quantity }
  }
  const blank = items.find(isBlank)
  const previous = items.at(-1)
  const empty: DraftLine = blank ?? {
    id: crypto.randomUUID(),
    kind: "item",
    name: "",
    unit_price: null,
    tax_group_id: previous ? (previous.tax_group_id ?? null) : suggested,
  }
  const filled = { ...withItem(empty, item, undefined, price, suggested, touched), quantity: "1" }
  const next = blank
    ? lines.map((line) => (line === blank ? filled : line))
    : ordered([...lines, filled])
  return { lines: next, quantity: "1" }
}
