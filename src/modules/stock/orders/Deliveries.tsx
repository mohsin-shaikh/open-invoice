import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useRef } from "react"
import { useRead } from "../../../core/read"
import { StatusBadge } from "../../../core/StatusBadge"
import { useStore } from "../../../db/hooks"
import { organizationQuery } from "../../../db/repos/settings"
import { undoMovement, type StockMovement } from "../../../db/repos/stock"
import { unitPrice } from "../../../core/paper/content"

export const DELIVERIES_ID = "nx-deliveries-title"

const day = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" })

/** What has come in on an order, newest first, each undone on its own. */
export function Deliveries({ movements }: { movements: readonly StockMovement[] }) {
  const store = useStore()
  const currency = useRead(organizationQuery)?.default_currency
  const busy = useRef(new Set<string>())
  // An undo shows as the delivery's own "Undone", not as a row.
  const received = movements.filter((movement) => movement.reason === "receipt")

  const undo = async ({ id, quantity, item_name }: StockMovement) => {
    if (busy.current.has(id)) return
    busy.current.add(id)
    try {
      await store.write((db, actor) => undoMovement(db, id, actor))
      toast(`Undid the delivery of ${quantity} ${item_name}`)
      // The button goes with the delivery.
      document.getElementById(DELIVERIES_ID)?.focus()
    } catch (error) {
      console.error(error)
      toast("Couldn't undo that delivery")
      busy.current.delete(id)
    }
  }

  return (
    <section className="nx-deliveries" aria-labelledby={DELIVERIES_ID}>
      <h2 id={DELIVERIES_ID} tabIndex={-1}>
        Deliveries
      </h2>
      {!received.length ? (
        <p className="nx-muted">Nothing received yet.</p>
      ) : (
        // The roles are explicit because the phone layout changes each element's display.
        <table className="nx-table" role="table" aria-label="Deliveries">
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader" scope="col">
                Item
              </th>
              <th role="columnheader" scope="col">
                Date
              </th>
              <th role="columnheader" scope="col">
                Cost of one
              </th>
              <th role="columnheader" scope="col" className="nx-num">
                Quantity
              </th>
              <th role="columnheader" scope="col">
                <span className="nx-sr">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {received.map((movement) => {
              const date = day.format(new Date(movement.created_at))
              const { quantity, item_name, unit_cost } = movement
              return (
                <tr key={movement.id} role="row">
                  <td role="cell">
                    {item_name}
                    {movement.note && <div className="nx-muted">{movement.note}</div>}
                  </td>
                  <td role="cell" data-label="Date">
                    {date}
                  </td>
                  <td role="cell" data-label="Cost of one">
                    {unit_cost !== null && currency ? unitPrice(unit_cost, currency) : "–"}
                  </td>
                  <td role="cell" className="nx-num">
                    {quantity}
                  </td>
                  <td role="cell">
                    {movement.reversed ? (
                      <StatusBadge label="Undone" />
                    ) : (
                      <Button
                        aria-label={`Undo delivery of ${quantity} ${item_name} on ${date}`}
                        data-agent-confirm={`Takes ${quantity} ${item_name} back out of stock`}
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
    </section>
  )
}
