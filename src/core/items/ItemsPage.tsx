import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { Link, useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import { archiveItem, itemsQuery, type ItemWithPrices } from "../../db/repos/items"
import { undoToast } from "../fields"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../ListPage"
import { href } from "../modules"
import { useRead } from "../read"

const allItemsQuery = itemsQuery({ includeArchived: true })

// A unit price can have more decimals than the currency, and is formatted from its string.
const price = (value: string, currency: string) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency,
    maximumFractionDigits: 10,
  }).format(value as `${number}`)

const columns: Column<ItemWithPrices>[] = [
  {
    id: "name",
    header: "Name",
    cell: (row) => <Link to={href(`items/${row.id}/edit`)}>{row.name}</Link>,
    sortValue: (row) => row.name,
  },
  {
    id: "type",
    header: "Type",
    cell: (row) => (row.type === "service" ? "Service" : "Product"),
    sortValue: (row) => row.type,
  },
  { id: "unit", header: "Unit", cell: (row) => row.unit_label },
  {
    id: "price",
    header: "Price",
    numeric: true,
    cell: (row) => row.prices.map((p) => price(p.unit_price, p.currency)).join(", "),
    sortValue: (row) => (row.prices[0] ? Number(row.prices[0].unit_price) : null),
  },
]

const filters: SavedFilter<ItemWithPrices>[] = [
  { id: "active", label: "Active", matches: (row) => !row.archived_at },
  { id: "archived", label: "Archived", matches: (row) => Boolean(row.archived_at) },
]

const rowId = (row: ItemWithPrices) => row.id
const rowLabel = (row: ItemWithPrices) => row.name
const searchText = (row: ItemWithPrices) => `${row.name} ${row.sku ?? ""} ${row.barcode ?? ""}`

const newItem = <Button render={<Link to={href("items/new")} />}>New item</Button>

const empty = {
  title: "No items yet",
  description: "Add the services and products you charge for, with their prices.",
  action: newItem,
}

export function ItemsPage() {
  const store = useStore()
  const navigate = useNavigate()
  const rows = useRead(allItemsQuery)
  if (!rows) return null

  const archive = (row: ItemWithPrices, archived: boolean) =>
    store.write((db, actor) => archiveItem(db, row.id, actor, archived))

  const actions = (row: ItemWithPrices): RowAction[] => {
    const change = (archived: boolean) =>
      archive(row, archived).then(
        () => {
          if (archived) undoToast(`Archived ${row.name}`, () => archive(row, false))
          else toast(`Restored ${row.name}`)
        },
        (error: unknown) => {
          console.error(error)
          toast(`Couldn't ${archived ? "archive" : "restore"} ${row.name}`)
        },
      )
    return [
      { id: "edit", label: "Edit", run: () => void navigate(href(`items/${row.id}/edit`)) },
      row.archived_at
        ? { id: "restore", label: "Restore", run: () => void change(false) }
        : { id: "archive", label: "Archive", run: () => void change(true) },
    ]
  }

  return (
    <ListPage
      title="Items"
      primaryAction={newItem}
      rows={rows}
      rowId={rowId}
      rowLabel={rowLabel}
      columns={columns}
      rowActions={actions}
      filters={filters}
      searchText={searchText}
      empty={empty}
    />
  )
}
