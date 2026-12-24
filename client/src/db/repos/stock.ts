// Stock: movements, what's on hand and what it cost. Documents move it when issued and voided, so
// this imports neither them nor payments.
import { divideRounded, minorDigits, MoneyError, parseDecimal, pow10, type DocumentType } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { insert, rows, transaction } from "../query.ts"
import type { Area, Query } from "../store.ts"
import { check, find, organizationId, text, type ProblemInput } from "./common.ts"
import { getOrganization, getSetting } from "./settings.ts"

export type MovementReason = "sale" | "void" | "receipt" | "return" | "count" | "adjustment"

/** The SQL for an item that keeps stock. */
export const TRACKED = "type = 'product' AND tracks_stock = 1"

const ONE = 1_000_000n
// Nine whole digits, as the table allows.
const LIMIT = ONE * 1_000_000_000n

function parsed(value: string) {
  try {
    return parseDecimal(value, "value")
  } catch (error) {
    if (!(error instanceof MoneyError)) throw error
    return null
  }
}

/** A quantity, negative too, in millionths. Null if it isn't one, or doesn't fit. */
export function quantityUnits(value: string): bigint | null {
  const trimmed = value.trim()
  const negative = trimmed.startsWith("-")
  const decimal = parsed(negative ? trimmed.slice(1) : trimmed)
  if (!decimal) return null
  const scaled = decimal.units * ONE
  const divisor = pow10(decimal.scale)
  const units = scaled / divisor
  if (scaled % divisor || units >= LIMIT) return null
  return negative ? -units : units
}

/** A cost in millionths, rounded half up. Null if it isn't one. */
export function costUnits(value: string): bigint | null {
  const decimal = parsed(value)
  if (!decimal) return null
  const units = divideRounded(decimal.units * ONE, pow10(decimal.scale))
  return units < LIMIT ? units : null
}

/** Millionths as the one way a quantity or cost is written: "-1.5", "0". */
export function unitsText(units: bigint) {
  const size = units < 0n ? -units : units
  const fraction = String(size % ONE).padStart(6, "0").replace(/0+$/, "")
  return `${units < 0n ? "-" : ""}${size / ONE}${fraction && `.${fraction}`}`
}

type Stored = {
  id: string
  item_id: string
  quantity: string
  reason: MovementReason
  document_line_id: string | null
  unit_cost: string | null
  note: string | null
  reverses_movement_id: string | null
  sort_order: number
  created_at: string
}

type State = { onHand: bigint; average: bigint | null; next: number; reasons: Map<string, MovementReason> }

/**
 * The moving average. Goods coming in are averaged with what's on hand, goods going out leave it
 * alone, except a delivery taken back, which takes its value out too.
 */
function step(state: State, quantity: bigint, cost: bigint | null, delivery: boolean) {
  const { onHand, average } = state
  const left = onHand + quantity
  if (quantity > 0n) {
    const coming = cost ?? average
    if (coming !== null) {
      state.average =
        onHand <= 0n || average === null ? coming : divideRounded(onHand * average + quantity * coming, left)
    }
  } else if (delivery && cost !== null && average !== null && left > 0n) {
    const value = onHand * average + quantity * cost
    state.average = value > 0n ? divideRounded(value, left) : 0n
  }
  state.onHand = left
}

function move(state: State, movement: Stored) {
  const delivery = state.reasons.get(movement.reverses_movement_id ?? "") === "receipt"
  const cost = movement.unit_cost === null ? null : costUnits(movement.unit_cost)
  step(state, quantityUnits(movement.quantity)!, cost, delivery)
  state.reasons.set(movement.id, movement.reason)
  state.next = movement.sort_order + 1
}

/**
 * Where each item stands, from its movements, loaded at once: all of them, or those recorded up to
 * the end of the day `until`, local time. `each` sees them in order.
 */
function fold(
  db: Database,
  itemIds: string[],
  each?: (movement: Stored, state: State) => void,
  until?: string
) {
  const ids = JSON.stringify(itemIds)
  const states = new Map<string, State>()
  for (const { id, cost } of rows<{ id: string; cost: string | null }>(
    db,
    "SELECT id, cost FROM items WHERE id IN (SELECT value FROM json_each(?))",
    [ids]
  )) {
    const average = cost === null ? null : costUnits(cost)
    states.set(id, { onHand: 0n, average, next: 0, reasons: new Map() })
  }
  // Read as arrays: an object for each row costs twice as much, and the stock list reads them all.
  const statement = db.prepare(
    `SELECT id, item_id, quantity, reason, unit_cost, reverses_movement_id, sort_order
       ${each ? ", document_line_id, note, created_at" : ""}
     FROM stock_movements WHERE item_id IN (SELECT value FROM json_each(?))
       ${until === undefined ? "" : "AND date(created_at, 'localtime') <= ?"}
     ORDER BY item_id, sort_order, created_at, id`
  )
  try {
    statement.bind(until === undefined ? [ids] : [ids, until])
    while (statement.step()) {
      const [id, item_id, quantity, reason, unit_cost, reverses_movement_id, sort_order, document_line_id, note, created_at] =
        statement.get()
      const movement = {
        id, item_id, quantity, reason, unit_cost, reverses_movement_id, sort_order, document_line_id, note, created_at,
      } as Stored
      const state = states.get(movement.item_id)!
      move(state, movement)
      each?.(movement, state)
    }
  } finally {
    statement.free()
  }
  return states
}

export type NewMovement = {
  item_id: string
  /** In millionths. */
  quantity: bigint
  reason: MovementReason
  /** What goods coming in cost. Left out, they come in at the average. */
  cost?: bigint | null
  document_line_id?: string | null
  note?: string | null
  /** The movement taken back, for a `void`. */
  reverses?: Pick<Stored, "id" | "unit_cost">
}

/** Adds movements to these items, each with its cost at the time. */
export function movements(db: Database, itemIds: string[], actor: string) {
  const states = fold(db, itemIds)
  const organization_id = organizationId(db)
  const add = ({ item_id, quantity, reason, cost, document_line_id, note, reverses }: NewMovement) => {
    const state = states.get(item_id)!
    const at = quantity > 0n ? (cost ?? state.average) : state.average
    const movement = {
      item_id,
      quantity: unitsText(quantity),
      reason,
      document_line_id: document_line_id ?? null,
      // A `void` keeps the cost it takes back, exactly.
      unit_cost: reverses ? reverses.unit_cost : at === null ? null : unitsText(at),
      note: note ?? null,
      reverses_movement_id: reverses?.id ?? null,
      sort_order: state.next,
    }
    const id = insert(db, "stock_movements", { organization_id, ...movement }, actor)
    move(state, { ...movement, id, created_at: "" })
    return id
  }
  return { states, add }
}

type StockLine = { id: string; item_id: string; quantity: string | null }

/** A document's lines that move stock. */
const stockLines = (db: Database, documentId: string) =>
  rows<StockLine>(
    db,
    `SELECT l.id, l.item_id, l.quantity FROM document_lines l JOIN items i ON i.id = l.item_id
     WHERE l.document_id = ? AND l.kind = 'item' AND ${TRACKED} ORDER BY l.sort_order, l.id`,
    [documentId]
  )
    .map((line) => ({ ...line, units: quantityUnits(line.quantity ?? "0")! }))
    .filter((line) => line.units !== 0n)

/** Takes an issued invoice's or sales receipt's tracked lines out. */
export function sellStock(db: Database, documentId: string, actor: string) {
  const lines = stockLines(db, documentId)
  const { add } = movements(db, lines.map((line) => line.item_id), actor)
  for (const { id, item_id, units } of lines) {
    add({ item_id, quantity: -units, reason: "sale", document_line_id: id })
  }
}

/** Puts an issued credit note's tracked lines back, at what the goods were sold at. */
export function returnStock(db: Database, documentId: string, sourceId: string | null, actor: string) {
  const lines = stockLines(db, documentId)
  const sold = new Map(
    rows<{ item_id: string; unit_cost: string }>(
      db,
      `SELECT m.item_id, m.unit_cost FROM document_lines l
       JOIN stock_movements m ON m.document_line_id = l.id
       WHERE l.document_id = ? AND m.reason = 'sale' AND m.unit_cost IS NOT NULL`,
      [sourceId]
    ).map(({ item_id, unit_cost }) => [item_id, costUnits(unit_cost)])
  )
  const { add } = movements(db, lines.map((line) => line.item_id), actor)
  for (const { id, item_id, units } of lines) {
    add({ item_id, quantity: units, reason: "return", cost: sold.get(item_id), document_line_id: id })
  }
}

const reversal = (movement: Stored): NewMovement => ({
  item_id: movement.item_id,
  quantity: -quantityUnits(movement.quantity)!,
  reason: "void",
  cost: movement.unit_cost === null ? null : costUnits(movement.unit_cost),
  document_line_id: movement.document_line_id,
  reverses: movement,
})

/** Takes back whatever movements a document has, when it's voided. */
export function reverseStock(db: Database, documentId: string, actor: string) {
  const own = rows<Stored>(
    db,
    `SELECT m.* FROM document_lines l JOIN stock_movements m ON m.document_line_id = l.id
     WHERE l.document_id = ? AND m.reason <> 'void'
       AND NOT EXISTS (SELECT 1 FROM stock_movements v WHERE v.reverses_movement_id = m.id)
     ORDER BY m.sort_order, m.id`,
    [documentId]
  )
  const { add } = movements(db, own.map((movement) => movement.item_id), actor)
  for (const movement of own) add(reversal(movement))
}

const trackedNames = (db: Database, itemIds: (string | null)[]) =>
  new Map(
    rows<{ id: string; name: string }>(
      db,
      `SELECT id, name FROM items WHERE ${TRACKED} AND id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(itemIds)]
    ).map(({ id, name }) => [id, name])
  )

/**
 * What stops a document's tracked quantities being issued, and, while Stock is on, a warning where a
 * sale wants more than is on hand.
 */
export function stockProblems(
  db: Database,
  type: DocumentType,
  lines: { kind: string; item_id?: unknown; quantity: string | null }[]
) {
  const problems: ProblemInput[] = []
  if (type === "quote") return problems
  const names = trackedNames(db, lines.map((line) => (line.item_id as string | null) ?? null))
  const sells = type === "invoice" || type === "sales_receipt"
  const states = sells && getSetting(db, "modules").includes("stock") ? fold(db, [...names.keys()]) : null
  const wanted = new Map<string, bigint>()
  const warned = new Set<string>()
  lines.forEach((line, i) => {
    const item = String(line.item_id)
    if (line.kind !== "item" || !names.has(item) || !line.quantity) return
    const field = `lines[${i}].quantity`
    const units = quantityUnits(line.quantity)
    if (units === null) {
      problems.push({ field, message: "can have at most 9 whole digits and 6 decimals" })
      return
    }
    if (!states || warned.has(item)) return
    const total = (wanted.get(item) ?? 0n) + units
    wanted.set(item, total)
    const { onHand } = states.get(item)!
    if (units === 0n || total <= onHand) return
    warned.add(item)
    const message = `is more than the ${unitsText(onHand)} of ${names.get(item)} on hand`
    problems.push({ field, message, level: "warning" })
  })
  return problems
}

export type StockItem = {
  id: string
  name: string
  sku: string | null
  barcode: string | null
  unit_label: string | null
  archived_at: string | null
  on_hand: string
  /** Still to come on issued purchase orders. */
  on_order: string
  reorder_level: string | null
  is_low: boolean
  average_cost: string | null
  /** In the business currency's smallest unit. */
  value: number | null
}

function onOrder(db: Database, itemId?: string) {
  const totals = new Map<string, bigint>()
  for (const { item_id, ordered, received } of rows<{ item_id: string; ordered: string; received: string }>(
    db,
    `SELECT l.item_id, CAST(r.ordered_micro AS TEXT) AS ordered, CAST(r.received_micro AS TEXT) AS received
     FROM documents d
     CROSS JOIN received_lines r ON r.document_id = d.id
     CROSS JOIN document_lines l ON l.id = r.document_line_id
     WHERE d.type = 'purchase_order' AND d.status = 'issued' ${itemId === undefined ? "" : "AND l.item_id = ?"}`,
    itemId === undefined ? [] : [itemId]
  )) {
    const left = BigInt(ordered) - BigInt(received)
    if (left > 0n) totals.set(item_id, (totals.get(item_id) ?? 0n) + left)
  }
  return totals
}

// On hand is at or below the level; both are exact.
function isLow(onHand: bigint, level: string | null) {
  const decimal = level === null ? null : parsed(level)
  return decimal !== null && onHand * pow10(decimal.scale) <= decimal.units * ONE
}

// On hand × average in the currency's smallest unit, rounded once. Below zero on hand, nothing.
const valueOf = ({ onHand, average }: State, digits: bigint) =>
  onHand <= 0n ? 0 : average === null ? null : Number(divideRounded(onHand * average * digits, ONE * ONE))

/** A movement and what it changed the item's value by. These add up to the value. */
export type StockChange = {
  id: string
  item_id: string
  quantity: string
  reason: MovementReason
  document_line_id: string | null
  created_at: string
  value: number
}

type Listing = {
  includeArchived?: boolean
  id?: string
  until?: string
  changed?: (change: StockChange) => void
}

function listStock(db: Database, { includeArchived, id, until, changed }: Listing): StockItem[] {
  type Found = Pick<StockItem, "id" | "name" | "sku" | "barcode" | "unit_label" | "archived_at" | "reorder_level">
  const items = rows<Found>(
    db,
    `SELECT id, name, sku, barcode, unit_label, archived_at, reorder_level FROM items
     WHERE ${TRACKED} ${includeArchived ? "" : "AND archived_at IS NULL"} ${id === undefined ? "" : "AND id = ?"}
     ORDER BY name COLLATE NOCASE, id`,
    id === undefined ? [] : [id]
  )
  const digits = pow10(minorDigits(getOrganization(db).default_currency))
  const values = new Map<string, number>()
  const follow = (movement: Stored, state: State) => {
    const { item_id, quantity, reason, document_line_id, created_at } = movement
    const value = valueOf(state, digits) ?? 0
    const change = value - (values.get(item_id) ?? 0)
    values.set(item_id, value)
    changed!({ id: movement.id, item_id, quantity, reason, document_line_id, created_at, value: change })
  }
  const states = fold(db, items.map((item) => item.id), changed && follow, until)
  const coming = onOrder(db, id)
  return items.map((item) => {
    const state = states.get(item.id)!
    const { onHand, average } = state
    return {
      ...item,
      on_hand: unitsText(onHand),
      on_order: unitsText(coming.get(item.id) ?? 0n),
      is_low: isLow(onHand, item.reorder_level),
      average_cost: average === null ? null : unitsText(average),
      value: valueOf(state, digits),
    }
  })
}

/** Tracked items, archived ones too, as they stood at the end of a day. `on_order` is today's. */
export const stockAsOf = (db: Database, on: string, changed: (change: StockChange) => void) =>
  listStock(db, { includeArchived: true, until: on, changed })

export type StockMovement = {
  id: string
  item_id: string
  item_name: string
  reason: MovementReason
  quantity: string
  /** What the item had on hand once it was added. */
  on_hand: string
  unit_cost: string | null
  note: string | null
  document: { id: string; type: DocumentType; number: string | null } | null
  /** Taken back by a later `void`. */
  reversed: boolean
  can_undo: boolean
  created_at: string
}

export type MovementFilter = { item_id: string } | { document_id: string }

const UNDOABLE: MovementReason[] = ["count", "adjustment", "receipt"]

/** Newest first. */
function listMovements(db: Database, filter: MovementFilter): StockMovement[] {
  const byDocument = "document_id" in filter
  const itemIds = byDocument
    ? rows<{ item_id: string }>(
        db,
        `SELECT DISTINCT m.item_id FROM document_lines l
         JOIN stock_movements m ON m.document_line_id = l.id WHERE l.document_id = ?`,
        [filter.document_id]
      ).map((found) => found.item_id)
    : [filter.item_id]
  const all: [Stored, bigint][] = []
  fold(db, itemIds, (movement, { onHand }) => all.push([movement, onHand]))
  const reversed = new Set(all.map(([movement]) => movement.reverses_movement_id))
  const names = new Map(
    rows<{ id: string; name: string }>(
      db,
      "SELECT id, name FROM items WHERE id IN (SELECT value FROM json_each(?))",
      [JSON.stringify(itemIds)]
    ).map(({ id, name }) => [id, name])
  )
  const documents = new Map(
    rows<NonNullable<StockMovement["document"]> & { line: string }>(
      db,
      `SELECT l.id AS line, d.id, d.type, d.number FROM document_lines l
       JOIN documents d ON d.id = l.document_id WHERE l.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(all.map(([movement]) => movement.document_line_id))]
    ).map(({ line, ...document }) => [line, document])
  )
  const listed = all
    .reverse()
    .filter(([movement]) => !byDocument || documents.get(movement.document_line_id ?? "")?.id === filter.document_id)
  // Several items' histories, merged.
  if (byDocument) {
    listed.sort(([a], [b]) => b.created_at.localeCompare(a.created_at) || b.sort_order - a.sort_order)
  }
  return listed.map(([movement, onHand]) => {
    const { id, item_id, reason, quantity, unit_cost, note, document_line_id, created_at } = movement
    return {
      id,
      item_id,
      item_name: names.get(item_id)!,
      reason,
      quantity,
      on_hand: unitsText(onHand),
      unit_cost,
      note,
      document: documents.get(document_line_id ?? "") ?? null,
      reversed: reversed.has(id),
      can_undo: UNDOABLE.includes(reason) && !reversed.has(id),
      created_at,
    }
  })
}

export type CountInput = {
  item_id: string
  counted: string
  /** What was on hand when the page showed it. */
  expected: string
  unit_cost?: string | null
  note?: string | null
}

export type AdjustInput = {
  item_id: string
  quantity: string
  note: string
  unit_cost?: string | null
}

const LONG = "must be a number with at most 9 whole digits and 6 decimals"

// A typed cost, or null if there's none.
function typedCost(value: string | null | undefined, field: string, problems: ProblemInput[]) {
  const typed = text(value)
  if (typed === null) return null
  const units = costUnits(typed)
  if (units === null) problems.push({ field, message: "must be a number such as 12.50" })
  return units
}

/** One movement for each item, of what was counted less what was expected. All or none. */
export function countStock(db: Database, counts: CountInput[], actor = "local"): string[] {
  return transaction(db, () => {
    const problems: ProblemInput[] = []
    if (!counts.length) problems.push({ field: "counts", message: "is empty" })
    const tracked = trackedNames(db, counts.map((count) => count.item_id))
    const { states, add } = movements(db, [...tracked.keys()], actor)
    const wanted = counts.map((count, i) => {
      const refuse = (field: string, message: string) =>
        problems.push({ field: `counts[${i}].${field}`, message })
      const state = states.get(count.item_id)
      if (!state) refuse("item_id", "isn't a tracked item")
      else if (counts.findIndex((other) => other.item_id === count.item_id) !== i) {
        refuse("item_id", "is listed twice")
      }
      const counted = quantityUnits(count.counted)
      if (counted === null) refuse("counted", LONG)
      else if (counted < 0n) refuse("counted", "can't be negative")
      // What was expected is a sum, so it can be longer than one quantity.
      if (state && count.expected.trim() !== unitsText(state.onHand) && quantityUnits(count.expected) !== state.onHand) {
        refuse("expected", `has changed: on hand is now ${unitsText(state.onHand)}`)
      }
      const quantity = state && counted !== null ? counted - state.onHand : 0n
      if (quantity >= LIMIT || quantity <= -LIMIT) refuse("counted", "is too far from what's on hand")
      const cost = typedCost(count.unit_cost, `counts[${i}].unit_cost`, problems)
      return { item_id: count.item_id, quantity, reason: "count" as const, cost, note: text(count.note) }
    })
    check(problems)
    return wanted.map(add)
  })
}

export function adjustStock(db: Database, input: AdjustInput, actor = "local"): string {
  return transaction(db, () => {
    const problems: ProblemInput[] = []
    const refuse = (field: string, message: string) => problems.push({ field, message })
    if (!trackedNames(db, [input.item_id]).size) refuse("item_id", "isn't a tracked item")
    const quantity = quantityUnits(input.quantity)
    if (quantity === null) refuse("quantity", LONG)
    else if (quantity === 0n) refuse("quantity", "can't be zero")
    const note = text(input.note)
    if (!note) refuse("note", "is required")
    const cost = typedCost(input.unit_cost, "unit_cost", problems)
    check(problems)
    const { add } = movements(db, [input.item_id], actor)
    return add({ item_id: input.item_id, quantity: quantity!, reason: "adjustment", cost, note })
  })
}

/** Takes back a count, an adjustment or a delivery, and returns the `void` movement's id. */
export function undoMovement(db: Database, id: string, actor = "local"): string {
  return transaction(db, () => {
    const movement = find(db, "stock_movements", id) as Stored | undefined
    if (!movement) throw new Error(`No stock movement ${id}`)
    const refuse = (message: string) => check([{ field: "id", message }])
    if (movement.reason === "void") refuse("is an undo, which can't be undone")
    else if (!UNDOABLE.includes(movement.reason)) {
      refuse(`is a ${movement.reason}, which is undone by voiding its document`)
    }
    if (rows(db, "SELECT 1 FROM stock_movements WHERE reverses_movement_id = ?", [id]).length) {
      refuse("is already undone")
    }
    return movements(db, [movement.item_id], actor).add(reversal(movement))
  })
}

// Settings for the currency the value is in.
const STOCK_AREAS: Area[] = ["stock", "items", "documents", "settings"]

export const stockQuery = ({ includeArchived }: { includeArchived?: boolean } = {}): Query<StockItem[]> => ({
  key: `stock:${Boolean(includeArchived)}`,
  areas: STOCK_AREAS,
  read: (db) => listStock(db, { includeArchived }),
})

/** Null for an item that isn't tracked. An archived one is found. */
export const stockItemQuery = (id: string): Query<StockItem | null> => ({
  key: `stockItem:${id}`,
  areas: STOCK_AREAS,
  read: (db) => listStock(db, { includeArchived: true, id })[0] ?? null,
})

export const movementsQuery = (filter: MovementFilter): Query<StockMovement[]> => ({
  key: `movements:${JSON.stringify(filter)}`,
  areas: ["stock", "items", "documents"],
  read: (db) => listMovements(db, filter),
})
