import { Link } from "react-router"
import { modulesQuery } from "../../db/repos/settings"
import { movementsQuery, type StockMovement } from "../../db/repos/stock"
import { formatChange } from "../items/stockFormat"
import { href } from "../modules"
import { useRead } from "../read"
import "../payments/payments.css"

const what = ({ reason, quantity }: StockMovement) => {
  if (reason === "sale") return "Sold"
  if (reason === "return") return "Returned"
  return quantity.startsWith("-") ? "Taken back out" : "Put back"
}

/** What a document did to stock, while Stock is on. */
export function StockMoved({ documentId }: { documentId: string }) {
  const movements = useRead(movementsQuery({ document_id: documentId }))
  const modules = useRead(modulesQuery)
  if (!movements?.length || !modules?.includes("stock")) return null
  return (
    <section aria-labelledby="nx-stock-moved">
      <h2 id="nx-stock-moved">Stock moved</h2>
      <ul className="nx-money-list">
        {movements.map((movement) => (
          <li key={movement.id}>
            <Link to={href(`stock/${movement.item_id}`)}>{movement.item_name}</Link>
            <span>
              {formatChange(movement.quantity)} <span className="nx-muted">{what(movement)}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  )
}
