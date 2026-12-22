// Purchase orders: what's ordered from a supplier, and taking it in.
import { divideRounded, minorDigits, pow10 } from "@open-invoice/shared"
import type { Database } from "sql.js"
import { rows, transaction } from "../query.ts"
import type { Query } from "../store.ts"
import { check, find, text, type ProblemInput } from "./common.ts"
import type { DocumentDraft, DraftLine } from "./documents.ts"
import { getItem } from "./items.ts"
import { getParty } from "./parties.ts"
import { getOrganization } from "./settings.ts"
import { costUnits, movements, quantityUnits, TRACKED, unitsText } from "./stock.ts"

export type ReceiveInput = {
  order_id: string
  /** `unit_cost` is in the business's currency; null comes in at the average. */
  lines: { line_id: string; quantity: string; unit_cost: string | null }[]
  note?: string | null
}

export type OrderLine = {
  line_id: string
  item_id: string
  name: string
  unit_label: string | null
  ordered: string
  received: string
  left: string
  /** What receiving starts from: the line's net over its quantity. Null in another currency. */
  unit_cost: string | null
  /** False once its item stops being tracked, when no more can be received. */
  tracked: boolean
}

/** A new purchase order, with these items and no quantities yet. Not saved. */
export function newPurchaseOrder(
  db: Database,
  { party_id = null, item_ids = [], today }: { party_id?: string | null; item_ids?: string[]; today: string }
): DocumentDraft {
  const party = party_id ? getParty(db, party_id) : null
  const business = getOrganization(db).default_currency
  const currency = party?.currency || business
  const lines: DraftLine[] = item_ids.flatMap((id) => {
    const item = getItem(db, id)
    if (!item) return []
    const { name, description, unit_label, cost } = item
    const unit_price = currency === business ? cost : null
    const line = { id: crypto.randomUUID(), kind: "item" as const, item_id: id, name, description, unit_label }
    return [{ ...line, quantity: null, unit_price, tax_group_id: null }]
  })
  const empty = { id: crypto.randomUUID(), kind: "item" as const, name: "", quantity: "1", unit_price: null }
  return {
    type: "purchase_order",
    party_id: party?.id ?? null,
    currency,
    issue_date: today,
    lines: lines.length ? lines : [{ ...empty, tax_group_id: null }],
  }
}

function listOrderLines(db: Database, order_id: string): OrderLine[] {
  const order = find(db, "documents", order_id)
  if (order?.type !== "purchase_order") return []
  const currency = String(order.currency)
  const priced = order.status !== "draft" && currency === getOrganization(db).default_currency
  type Found = Pick<OrderLine, "line_id" | "item_id" | "name" | "unit_label"> & {
    ordered: string
    received: string
    net_amount: number
    tracked: number
  }
  return rows<Found>(
    db,
    `SELECT l.id AS line_id, l.item_id, l.name, l.unit_label, CAST(r.ordered_micro AS TEXT) AS ordered,
       CAST(r.received_micro AS TEXT) AS received, l.net_amount,
       EXISTS (SELECT 1 FROM items WHERE id = l.item_id AND ${TRACKED}) AS tracked
     FROM received_lines r JOIN document_lines l ON l.id = r.document_line_id
     WHERE r.document_id = ? ORDER BY l.sort_order, l.id`,
    [order_id]
  ).map(({ net_amount, ...line }) => {
    const ordered = BigInt(line.ordered)
    const received = BigInt(line.received)
    // Millionths of the currency, over millionths of the unit.
    const cost =
      priced && ordered > 0n
        ? divideRounded(BigInt(net_amount) * pow10(12), ordered * pow10(minorDigits(currency)))
        : null
    return {
      ...line,
      ordered: unitsText(ordered),
      received: unitsText(received),
      left: unitsText(ordered > received ? ordered - received : 0n),
      unit_cost: cost === null ? null : unitsText(cost),
      tracked: Boolean(line.tracked),
    }
  })
}

/** Takes in any part of an issued order's tracked lines, more than ordered too. Returns the movements. */
export function receiveOrder(db: Database, input: ReceiveInput, actor = "local"): string[] {
  return transaction(db, () => {
    const problems: ProblemInput[] = []
    const refuse = (field: string, message: string) => problems.push({ field, message })
    const order = find(db, "documents", input.order_id)
    if (order?.type !== "purchase_order") refuse("order_id", "isn't a purchase order")
    else if (order.status !== "issued") refuse("order_id", `is ${order.status}`)
    if (!input.lines.length) refuse("lines", "is empty")
    const listed = new Map(listOrderLines(db, input.order_id).map((line) => [line.line_id, line]))
    const wanted = input.lines.map(({ line_id, quantity, unit_cost }, i) => {
      const line = listed.get(line_id)
      if (!line?.tracked) refuse(`lines[${i}].line_id`, "isn't a tracked line of this order")
      else if (input.lines.findIndex((other) => other.line_id === line_id) !== i) {
        refuse(`lines[${i}].line_id`, "is listed twice")
      }
      const units = quantityUnits(quantity)
      if (units === null) {
        refuse(`lines[${i}].quantity`, "must be a number with at most 9 whole digits and 6 decimals")
      } else if (units <= 0n) refuse(`lines[${i}].quantity`, "must be more than zero")
      const typed = text(unit_cost)
      const cost = typed === null ? null : costUnits(typed)
      if (typed !== null && cost === null) refuse(`lines[${i}].unit_cost`, "must be a number such as 12.50")
      return { line_id, item_id: line?.item_id ?? "", quantity: units!, cost }
    })
    check(problems)
    const { add } = movements(db, wanted.map((line) => line.item_id), actor)
    const note = text(input.note)
    return wanted.map(({ line_id, ...movement }) =>
      add({ ...movement, reason: "receipt", document_line_id: line_id, note })
    )
  })
}

export const orderLinesQuery = (order_id: string): Query<OrderLine[]> => ({
  key: `orderLines:${order_id}`,
  areas: ["documents", "stock", "items", "settings"],
  read: (db) => listOrderLines(db, order_id),
})
