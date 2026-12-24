import { Button } from "@ui-sdk/react/button"
import { Link, useNavigate } from "react-router"
import { documentState } from "../../../core/documentStates"
import { useInvoiceActions } from "../../../core/invoices/actions"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../../../core/ListPage"
import { Money } from "../../../core/Money"
import { href } from "../../../core/modules"
import { formatDate, useRead } from "../../../core/read"
import { StatusBadge } from "../../../core/StatusBadge"
import { StockSections } from "../../../core/StockSections"
import { documentsQuery, type DocumentListItem } from "../../../db/repos/documents"
import { isLate } from "./late"

const ordersQuery = documentsQuery({ type: "purchase_order" })

const columns: Column<DocumentListItem>[] = [
  {
    id: "number",
    header: "Number",
    cell: (row) => <Link to={href(`purchase-orders/${row.id}`)}>{row.number ?? "Draft"}</Link>,
    sortValue: (row) => row.number,
  },
  {
    id: "supplier",
    header: "Supplier",
    cell: (row) => row.party_name,
    sortValue: (row) => row.party_name,
  },
  {
    id: "ordered",
    header: "Ordered",
    cell: (row) => row.status !== "draft" && row.issue_date && formatDate(row.issue_date),
    sortValue: (row) => (row.status === "draft" ? null : row.issue_date),
  },
  {
    id: "due",
    header: "Deliver by",
    cell: (row) =>
      row.due_date && (
        <>
          {formatDate(row.due_date)} {isLate(row) && <StatusBadge label="Late" tone="bad" />}
        </>
      ),
    sortValue: (row) => row.due_date,
  },
  {
    id: "status",
    header: "Status",
    cell: (row) => <StatusBadge {...documentState(row.state)} />,
    sortValue: (row) => documentState(row.state).label,
  },
  {
    id: "total",
    header: "Total",
    numeric: true,
    cell: (row) => <Money amount={row.total} currency={row.currency} />,
    sortValue: (row) => row.total,
  },
]

const inStates =
  (...states: string[]) =>
  (row: DocumentListItem) =>
    states.includes(row.state)

const filters: SavedFilter<DocumentListItem>[] = [
  { id: "all", label: "All" },
  { id: "draft", label: "Draft", matches: inStates("draft") },
  { id: "ordered", label: "Ordered", matches: inStates("ordered", "partly_received") },
  { id: "received", label: "Received", matches: inStates("received") },
  { id: "closed", label: "Closed or void", matches: inStates("closed", "void") },
]

const rowId = (row: DocumentListItem) => row.id
const label = (row: DocumentListItem) => row.number ?? `draft for ${row.party_name ?? "no supplier"}`
const searchText = (row: DocumentListItem) =>
  `${row.number ?? "draft"} ${row.party_name ?? ""} ${documentState(row.state).label} ${isLate(row) ? "late" : ""}`

const newButton = (
  <Button render={<Link to={href("purchase-orders/new")} />}>New purchase order</Button>
)

const empty = {
  title: "No purchase orders yet",
  description: "Order from a supplier, then record what arrives.",
  action: newButton,
}

export function OrdersPage() {
  const navigate = useNavigate()
  const actions = useInvoiceActions()
  const rows = useRead(ordersQuery)
  if (!rows) return null

  const rowActions = (row: DocumentListItem): RowAction[] => {
    const go = (id: string, label: string, path: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(path)),
    })
    const page = `purchase-orders/${row.id}`
    const open = go("open", "Open", page)
    const print = go("print", "Print / Save PDF", `${page}/print`)
    const copy = { id: "copy", label: "Copy", run: () => void actions.copy(row.id, "purchase_order") }
    if (row.status !== "draft") return [open, print, copy]
    return [
      open,
      go("edit", "Edit", `${page}/edit`),
      go("issue", "Order…", `${page}/edit?issue`),
      print,
      copy,
      {
        id: "delete",
        label: "Delete",
        run: () => void actions.remove(row.id),
        confirm: "Deletes this draft",
      },
    ]
  }

  return (
    <div className="nx-page">
      <StockSections current="purchase-orders" />
      <ListPage
        title="Purchase orders"
        primaryAction={newButton}
        rows={rows}
        rowId={rowId}
        rowLabel={label}
        columns={columns}
        rowActions={rowActions}
        filters={filters}
        searchText={searchText}
        empty={empty}
      />
    </div>
  )
}
