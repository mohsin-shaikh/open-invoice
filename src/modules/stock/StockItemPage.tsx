import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useEffect, useRef, useState } from "react"
import { Link, useParams } from "react-router"
import { kindOf } from "../../core/invoices/kinds"
import { formatChange, formatCost, formatQuantity } from "../../core/items/stockFormat"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { RecordPage } from "../../core/RecordPage"
import { StatusBadge } from "../../core/StatusBadge"
import { useStore } from "../../db/hooks"
import { organizationQuery } from "../../db/repos/settings"
import {
  movementsQuery,
  stockItemQuery,
  undoMovement,
  type MovementReason,
  type StockMovement,
} from "../../db/repos/stock"
import { Pager, PAGE_SIZE } from "./Pager"
import { AdjustDialog, CountDialog } from "./StockDialogs"
import { StockStatus } from "./StockPage"

const REASONS: Record<Exclude<MovementReason, "void">, string> = {
  sale: "Sold",
  return: "Returned",
  receipt: "Received",
  count: "Counted",
  adjustment: "Adjusted",
}

// An order can't be voided while anything received stands, so its `void` is always an undo.
function reasonText({ reason, document, quantity }: StockMovement) {
  if (reason !== "void") return REASONS[reason]
  if (!document || document.type === "purchase_order") return "Undo"
  return quantity.startsWith("-") ? "Taken out by voiding" : "Put back by voiding"
}

const times = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" })

function Movements({ movements, currency }: { movements: StockMovement[]; currency: string }) {
  const store = useStore()
  const [page, setPage] = useState(1)
  const current = Math.min(page, Math.max(1, Math.ceil(movements.length / PAGE_SIZE)))
  if (current !== page) setPage(current)
  const shown = movements.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE)
  const busy = useRef(false)
  const undone = useRef<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  // The Undo button goes with the undo, so its row takes the focus.
  useEffect(() => {
    const id = undone.current
    if (!id || !movements.some((movement) => movement.id === id && movement.reversed)) return
    undone.current = null
    const row = document.querySelector<HTMLElement>(`[data-movement="${id}"]`)
    ;(row ?? heading.current)?.focus()
  }, [movements])

  const undo = async (movement: StockMovement) => {
    if (busy.current) return
    busy.current = true
    undone.current = movement.id
    try {
      await store.write((db, actor) => undoMovement(db, movement.id, actor))
      toast(`Undid ${formatChange(movement.quantity)} of ${movement.item_name}`)
    } catch (error) {
      undone.current = null
      console.error(error)
      toast("Couldn't undo that")
    } finally {
      busy.current = false
    }
  }

  return (
    <section aria-label="Movements" className="nx-movements">
      <h2 ref={heading} tabIndex={-1}>
        Movements
      </h2>
      {movements.length === 0 ? (
        <p className="nx-muted">Nothing has moved yet.</p>
      ) : (
        <table className="nx-table" role="table" aria-label="Movements">
          <thead role="rowgroup">
            <tr role="row">
              {["What", "When", "Change", "On hand after", "Cost of one", "Note"].map((label) => (
                <th
                  key={label}
                  role="columnheader"
                  scope="col"
                  className={label === "Change" ? "nx-num" : undefined}
                >
                  {label}
                </th>
              ))}
              <th role="columnheader" scope="col">
                <span className="nx-sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {shown.map((movement) => {
              const what = reasonText(movement)
              const when = times.format(new Date(movement.created_at))
              const { document: source } = movement
              return (
                <tr key={movement.id} role="row" data-movement={movement.id} tabIndex={-1}>
                  <td role="cell">
                    {what}
                    {source && (
                      <>
                        {" "}
                        <Link to={href(`${kindOf(source.type).path}/${source.id}`)}>
                          {source.number ?? "Draft"}
                        </Link>
                      </>
                    )}{" "}
                    {movement.reversed && <StatusBadge label="Taken back" />}
                  </td>
                  <td role="cell" data-label="When">
                    {when}
                  </td>
                  <td role="cell" className="nx-num">
                    {formatChange(movement.quantity)}
                  </td>
                  <td role="cell" data-label="On hand after">
                    {formatQuantity(movement.on_hand)}
                  </td>
                  <td role="cell" data-label="Cost of one">
                    {movement.unit_cost === null
                      ? "Unknown"
                      : formatCost(movement.unit_cost, currency)}
                  </td>
                  <td role="cell" data-label="Note" data-empty={movement.note ? undefined : ""}>
                    {movement.note ?? "–"}
                  </td>
                  <td role="cell" className="nx-row-actions">
                    {movement.can_undo && (
                      <Button
                        aria-label={`Undo ${what.toLowerCase()} ${formatChange(movement.quantity)}, ${when}`}
                        data-agent-confirm="Takes back this stock movement"
                        onClick={() => void undo(movement)}
                      >
                        Undo
                      </Button>
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <Pager label="Movement pages" total={movements.length} page={current} onPageChange={setPage} />
    </section>
  )
}

function StockItemView({ id }: { id: string }) {
  const item = useRead(stockItemQuery(id))
  const movements = useRead(movementsQuery({ item_id: id }))
  const organization = useRead(organizationQuery)
  if (item === undefined || !movements || !organization) return null
  if (!item) return <RecordNotFound title="Item not in stock" list="Stock" path="stock" />
  const currency = organization.default_currency
  const unit = item.unit_label ?? ""
  const figures = [
    ["On hand", `${formatQuantity(item.on_hand)} ${unit}`],
    ["On order", `${formatQuantity(item.on_order)} ${unit}`],
    ["Reorder level", item.reorder_level ? formatQuantity(item.reorder_level) : "None"],
    [
      "Average cost",
      item.average_cost === null ? "Unknown" : formatCost(item.average_cost, currency),
    ],
    [
      "Value",
      item.value === null ? "Unknown" : <Money amount={item.value} currency={currency} />,
    ],
    ...(item.sku ? [["SKU", item.sku]] : []),
    ...(item.barcode ? [["Barcode", item.barcode]] : []),
  ] as const

  return (
    <RecordPage
      title={item.name}
      status={
        <>
          <StockStatus item={item} />
          {item.archived_at && <StatusBadge label="Archived" />}
        </>
      }
      actions={
        <>
          <Button render={<Link to={href("stock")} />}>All stock</Button>
          <Button render={<Link to={href(`items/${item.id}/edit`)} />}>Edit item</Button>
          <AdjustDialog item={item} />
          <CountDialog item={item} />
        </>
      }
    >
      <dl className="nx-figures">
        {figures.map(([label, value]) => (
          <div key={label as string}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <Movements movements={movements} currency={currency} />
    </RecordPage>
  )
}

export function StockItemPage() {
  const { id = "" } = useParams()
  return <StockItemView key={id} id={id} />
}
