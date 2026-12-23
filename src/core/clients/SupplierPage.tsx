import { Button } from "@ui-sdk/react/button"
import { Link, useParams } from "react-router"
import { documentsQuery } from "../../db/repos/documents"
import { expensesQuery } from "../../db/repos/expenses"
import { partyQuery, type PartyDetails } from "../../db/repos/parties"
import { modulesQuery } from "../../db/repos/settings"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate, useRead } from "../read"
import { RecordNotFound } from "../RecordNotFound"
import { RecordPage } from "../RecordPage"
import { StatusBadge } from "../StatusBadge"
import { Addresses, Contacts, DocumentList, Facts } from "./partySections"
import { useArchive } from "./useArchive"
import "../payments/payments.css"

const everyExpense = expensesQuery()

function PurchaseOrders({ partyId }: { partyId: string }) {
  const orders = useRead(documentsQuery({ type: "purchase_order", partyId }))
  return (
    <section aria-labelledby="supplier-orders" className="nx-client-wide">
      <h2 id="supplier-orders">Purchase orders</h2>
      {orders && <DocumentList documents={orders} path="purchase-orders" noun="purchase order" />}
    </section>
  )
}

function Expenses({ partyId }: { partyId: string }) {
  const all = useRead(everyExpense)
  const expenses = all?.filter((expense) => expense.supplier_id === partyId)
  return (
    <section aria-labelledby="supplier-expenses" className="nx-client-wide">
      <h2 id="supplier-expenses">Expenses</h2>
      {expenses?.length === 0 && <p className="nx-muted">No expenses.</p>}
      {Boolean(expenses?.length) && (
        <ul className="nx-money-list">
          {expenses!.map((expense) => (
            <li key={expense.id}>
              <span>
                <Link to={href(`expenses/${expense.id}`)}>
                  {expense.description ?? expense.category_name}
                </Link>
                <span className="nx-muted"> {formatDate(expense.expense_date)}</span>
              </span>
              <Money amount={expense.amount} currency={expense.currency} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Supplier({ party }: { party: PartyDetails }) {
  const modules = useRead(modulesQuery)
  const { archived, toggle } = useArchive(party)
  const stocking = modules?.includes("stock")

  return (
    <RecordPage
      title={party.name}
      status={archived && <StatusBadge label="Archived" />}
      actions={
        <>
          {stocking && !archived && (
            <Button render={<Link to={href(`purchase-orders/new?supplier=${party.id}`)} />}>
              New purchase order
            </Button>
          )}
          <Button key="edit" render={<Link to={href(`suppliers/${party.id}/edit`)} />}>
            Edit
          </Button>
          {/* One button for both, so it keeps the focus when it changes. */}
          <Button key="archive" onClick={() => void toggle()}>
            {archived ? "Restore" : "Archive"}
          </Button>
        </>
      }
    >
      <div className="nx-client">
        <section aria-labelledby="client-details">
          <h2 id="client-details">Details</h2>
          <Facts
            items={[
              ["Email", party.email],
              ["Phone", party.phone],
              ["Tax ID", party.tax_id],
              ["Currency", party.currency],
              ["1099 contractor", party.is_contractor_1099 && "Yes"],
              ["Notes", party.notes && <span className="nx-notes">{party.notes}</span>],
              [
                "Also a client",
                party.is_client && <Link to={href(`clients/${party.id}`)}>See client page</Link>,
              ],
            ]}
          />
        </section>
        <Contacts party={party} />
        <Addresses addresses={party.addresses} />
        {stocking && <PurchaseOrders partyId={party.id} />}
        {modules?.includes("expenses") && <Expenses partyId={party.id} />}
      </div>
    </RecordPage>
  )
}

export function SupplierPage() {
  const { id = "" } = useParams()
  const party = useRead(partyQuery(id))
  if (party === undefined) return null
  if (!party?.is_supplier) {
    return <RecordNotFound title="Supplier not found" list="Suppliers" path="suppliers" />
  }
  return <Supplier key={party.id} party={party} />
}
