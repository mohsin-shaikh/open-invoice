import { documentsQuery, type DocumentListItem } from "../../db/repos/documents"
import { itemsQuery, type ItemWithPrices } from "../../db/repos/items"
import { partiesQuery, type Party } from "../../db/repos/parties"
import { useQuery } from "../../db/hooks"
import type { Query } from "../../db/store"
import { documentState } from "../documentStates"
import { ListPage, type Column, type SavedFilter } from "../ListPage"
import { Money } from "../Money"
import { StatusBadge } from "../StatusBadge"

/** Undefined while first loading; a failed read goes to the error boundary. */
function useRead<T>(query: Query<T>) {
  const { data, error } = useQuery(query)
  if (error) throw error
  return data
}

const invoicesQuery = documentsQuery({ type: "invoice" })
const clientsQuery = partiesQuery({ role: "client" })
const allItemsQuery = itemsQuery()

const dates = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" })
const date = (value: string | null) => (value ? dates.format(new Date(`${value}T00:00:00Z`)) : "–")

const invoiceColumns: Column<DocumentListItem>[] = [
  {
    id: "number",
    header: "Number",
    cell: (row) => row.number ?? "Draft",
    sortValue: (row) => row.number,
  },
  {
    id: "client",
    header: "Client",
    cell: (row) => row.party_name ?? "–",
    sortValue: (row) => row.party_name,
  },
  { id: "due", header: "Due", cell: (row) => date(row.due_date), sortValue: (row) => row.due_date },
  {
    id: "status",
    header: "Status",
    cell: (row) => <StatusBadge {...documentState(row.state)} />,
    sortValue: (row) => documentState(row.state).label,
  },
  {
    id: "balance",
    header: "Balance",
    numeric: true,
    cell: (row) => <Money amount={row.balance} currency={row.currency} />,
    sortValue: (row) => row.balance,
  },
]

const invoiceFilters: SavedFilter<DocumentListItem>[] = [
  { id: "all", label: "All" },
  { id: "draft", label: "Draft", matches: (row) => row.state === "draft" },
  {
    id: "unpaid",
    label: "Unpaid",
    matches: (row) => ["sent", "partly_paid", "overdue"].includes(row.state),
  },
  { id: "overdue", label: "Overdue", matches: (row) => row.state === "overdue" },
  { id: "paid", label: "Paid", matches: (row) => row.state === "paid" },
]

const rowId = (row: { id: string }) => row.id
const invoiceLabel = (row: DocumentListItem) =>
  row.number ?? `draft for ${row.party_name ?? "no client"}`
const invoiceText = (row: DocumentListItem) => `${row.number ?? "draft"} ${row.party_name ?? ""}`
const invoicesEmpty = {
  title: "No invoices yet",
  description: "Invoices you make will be listed here.",
}

export function InvoicesPage() {
  const rows = useRead(invoicesQuery)
  if (!rows) return null
  return (
    <ListPage
      title="Invoices"
      rows={rows}
      rowId={rowId}
      rowLabel={invoiceLabel}
      columns={invoiceColumns}
      filters={invoiceFilters}
      searchText={invoiceText}
      empty={invoicesEmpty}
    />
  )
}

const clientColumns: Column<Party>[] = [
  { id: "name", header: "Name", cell: (row) => row.name, sortValue: (row) => row.name },
  { id: "email", header: "Email", cell: (row) => row.email ?? "–", sortValue: (row) => row.email },
  { id: "phone", header: "Phone", cell: (row) => row.phone ?? "–" },
]

const clientLabel = (row: Party) => row.name
const clientText = (row: Party) => `${row.name} ${row.email ?? ""} ${row.phone ?? ""}`
const clientsEmpty = { title: "No clients yet", description: "Clients you add will be listed here." }

export function ClientsPage() {
  const rows = useRead(clientsQuery)
  if (!rows) return null
  return (
    <ListPage
      title="Clients"
      rows={rows}
      rowId={rowId}
      rowLabel={clientLabel}
      columns={clientColumns}
      searchText={clientText}
      empty={clientsEmpty}
    />
  )
}

// A unit price can have more decimals than the currency, and is formatted from its string.
const price = (value: string, currency: string) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 10,
  }).format(value as `${number}`)

const itemColumns: Column<ItemWithPrices>[] = [
  { id: "name", header: "Name", cell: (row) => row.name, sortValue: (row) => row.name },
  {
    id: "type",
    header: "Type",
    cell: (row) => (row.type === "service" ? "Service" : "Product"),
    sortValue: (row) => row.type,
  },
  { id: "unit", header: "Unit", cell: (row) => row.unit_label ?? "–" },
  {
    id: "price",
    header: "Price",
    numeric: true,
    cell: (row) =>
      row.prices.map((p) => price(p.unit_price, p.currency)).join(", ") || "–",
    sortValue: (row) => (row.prices[0] ? Number(row.prices[0].unit_price) : null),
  },
]

const itemLabel = (row: ItemWithPrices) => row.name
const itemText = (row: ItemWithPrices) => `${row.name} ${row.sku ?? ""}`
const itemsEmpty = { title: "No items yet", description: "Items you add will be listed here." }

export function ItemsPage() {
  const rows = useRead(allItemsQuery)
  if (!rows) return null
  return (
    <ListPage
      title="Items"
      rows={rows}
      rowId={rowId}
      rowLabel={itemLabel}
      columns={itemColumns}
      searchText={itemText}
      empty={itemsEmpty}
    />
  )
}
