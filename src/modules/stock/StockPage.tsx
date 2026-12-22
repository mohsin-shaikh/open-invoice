import { minorToDecimal } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { Link } from "react-router"
import { csvCell, download } from "../../core/invoices/csv"
import { formatCost, formatQuantity } from "../../core/items/stockFormat"
import { ListPage, type Column, type SavedFilter } from "../../core/ListPage"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { today, useRead } from "../../core/read"
import { StatusBadge } from "../../core/StatusBadge"
import { StockSections } from "../../core/StockSections"
import { organizationQuery } from "../../db/repos/settings"
import { stockQuery, type StockItem } from "../../db/repos/stock"

const tracked = stockQuery()

const belowZero = (row: StockItem) => row.on_hand.startsWith("-")

export function StockStatus({ item }: { item: StockItem }) {
  return (
    <>
      {belowZero(item) && <StatusBadge label="Below zero" tone="bad" />}{" "}
      {item.is_low && <StatusBadge label="To reorder" tone="warning" />}
    </>
  )
}

const columns = (currency: string): Column<StockItem>[] => [
  {
    id: "item",
    header: "Item",
    cell: (row) => (
      <>
        <Link to={href(`stock/${row.id}`)}>{row.name}</Link> <StockStatus item={row} />
      </>
    ),
    sortValue: (row) => row.name,
  },
  { id: "sku", header: "SKU", cell: (row) => row.sku, sortValue: (row) => row.sku },
  {
    id: "on-hand",
    header: "On hand",
    cell: (row) => `${formatQuantity(row.on_hand)} ${row.unit_label ?? ""}`.trim(),
    sortValue: (row) => Number(row.on_hand),
  },
  {
    id: "on-order",
    header: "On order",
    cell: (row) => row.on_order !== "0" && formatQuantity(row.on_order),
    sortValue: (row) => Number(row.on_order),
  },
  {
    id: "reorder",
    header: "Reorder level",
    cell: (row) => row.reorder_level && formatQuantity(row.reorder_level),
    sortValue: (row) => (row.reorder_level === null ? null : Number(row.reorder_level)),
  },
  {
    id: "cost",
    header: "Average cost",
    cell: (row) =>
      row.average_cost === null ? "Unknown" : formatCost(row.average_cost, currency),
    sortValue: (row) => (row.average_cost === null ? null : Number(row.average_cost)),
  },
  {
    id: "value",
    header: "Value",
    numeric: true,
    cell: (row) =>
      row.value === null ? "Unknown" : <Money amount={row.value} currency={currency} />,
    sortValue: (row) => row.value,
  },
]

const filters: SavedFilter<StockItem>[] = [
  { id: "all", label: "All" },
  { id: "low", label: "To reorder", matches: (row) => row.is_low },
  { id: "negative", label: "Below zero", matches: belowZero },
]

const rowId = (row: StockItem) => row.id
const rowLabel = (row: StockItem) => row.name
const searchText = (row: StockItem) => `${row.name} ${row.sku ?? ""} ${row.barcode ?? ""}`

const HEADER = [
  "Item",
  "SKU",
  "Barcode",
  "Unit",
  "On hand",
  "On order",
  "Reorder level",
  "Average cost",
  "Currency",
  "Value",
]

function stockCsv(rows: readonly StockItem[], currency: string) {
  const lines = rows.map((row) => [
    row.name,
    row.sku ?? "",
    row.barcode ?? "",
    row.unit_label ?? "",
    row.on_hand,
    row.on_order,
    row.reorder_level ?? "",
    row.average_cost ?? "Unknown",
    currency,
    row.value === null ? "Unknown" : minorToDecimal(row.value, currency),
  ])
  // The leading mark keeps Excel from mangling names that aren't plain ASCII.
  return "\uFEFF" + [HEADER, ...lines].map((line) => line.map(csvCell).join(",")).join("\r\n")
}

function TotalValue({ rows, currency }: { rows: readonly StockItem[]; currency: string }) {
  const unknown = rows.filter((row) => row.value === null).length
  const total = rows.reduce((sum, row) => sum + (row.value ?? 0), 0)
  return (
    <p className="nx-stock-total" aria-live="polite">
      {rows.length > 0 && (
        <>
          Total value shown: <Money amount={total} currency={currency} />
          {unknown > 0 &&
            `, leaving out ${unknown === 1 ? "1 item" : `${unknown} items`} with no known cost`}
        </>
      )}
    </p>
  )
}

const empty = {
  title: "No tracked items yet",
  description: "Tick “Keep track of stock” on a product, and it's counted here.",
  action: <Button render={<Link to={href("items/new")} />}>New item</Button>,
}

export function StockPage() {
  const rows = useRead(tracked)
  const organization = useRead(organizationQuery)
  if (!rows || !organization) return null
  const currency = organization.default_currency
  const low = rows.filter((row) => row.is_low)

  const exportShown = (shown: readonly StockItem[]) => {
    download(`stock-${today()}.csv`, stockCsv(shown, currency))
    toast(`Exported ${shown.length === 1 ? "1 item" : `${shown.length} items`}`)
  }

  return (
    <div className="nx-page nx-stock-list">
      <StockSections current="stock" />
      <ListPage
        title="Stock"
        primaryAction={
          rows.length > 0 && (
            <>
              {low.length > 0 && (
                <Button
                  render={
                    <Link to={href(`purchase-orders/new?items=${low.map(rowId).join(",")}`)} />
                  }
                >
                  Order what's low
                </Button>
              )}
              <Button data-variant="solid" render={<Link to={href("stock/count")} />}>
                Count stock
              </Button>
            </>
          )
        }
        shownActions={(shown) => (
          <>
            <TotalValue rows={shown} currency={currency} />
            <Button disabled={!shown.length} onClick={() => exportShown(shown)}>
              Export CSV
            </Button>
          </>
        )}
        rows={rows}
        rowId={rowId}
        rowLabel={rowLabel}
        columns={columns(currency)}
        filters={filters}
        searchText={searchText}
        empty={empty}
      />
      {rows.length > 0 && (
        <p className="nx-muted">
          Value is on hand times average cost. Ask your accountant which costing method your tax
          return needs.
        </p>
      )}
    </div>
  )
}
