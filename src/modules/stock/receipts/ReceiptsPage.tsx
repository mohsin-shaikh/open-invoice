import { Button } from "@ui-sdk/react/button"
import { useMemo, useState } from "react"
import { Link, useNavigate } from "react-router"
import { documentsQuery, type DocumentListItem } from "../../../db/repos/documents"
import { paymentsQuery } from "../../../db/repos/payments"
import { documentState } from "../../../core/documentStates"
import { useInvoiceActions } from "../../../core/invoices/actions"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../../../core/ListPage"
import { Money } from "../../../core/Money"
import { href } from "../../../core/modules"
import { formatDate, useRead } from "../../../core/read"
import { StatusBadge } from "../../../core/StatusBadge"
import { VoidReceiptDialog } from "./VoidReceiptDialog"

const receiptsQuery = documentsQuery({ type: "sales_receipt" })
const allPayments = paymentsQuery()

type Receipt = DocumentListItem & { method: string | null }

const customer = (row: DocumentListItem) => row.party_name ?? "No customer"

const columns: Column<Receipt>[] = [
  {
    id: "number",
    header: "Number",
    cell: (row) => <Link to={href(`sales-receipts/${row.id}`)}>{row.number ?? "Draft"}</Link>,
    sortValue: (row) => row.number,
  },
  {
    id: "date",
    header: "Date",
    cell: (row) => row.issue_date && formatDate(row.issue_date),
    sortValue: (row) => row.issue_date,
  },
  { id: "customer", header: "Customer", cell: customer, sortValue: customer },
  { id: "method", header: "Method", cell: (row) => row.method, sortValue: (row) => row.method },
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

const filters: SavedFilter<Receipt>[] = [
  { id: "all", label: "All" },
  { id: "draft", label: "Draft", matches: (row) => row.state === "draft" },
  { id: "paid", label: "Paid", matches: (row) => row.state === "paid" },
  {
    id: "refunded",
    label: "Refunded",
    matches: (row) => row.state === "refunded" || row.state === "partly_refunded",
  },
]

const rowId = (row: Receipt) => row.id
const label = (row: Receipt) => row.number ?? `draft for ${row.party_name ?? "no customer"}`
const searchText = (row: Receipt) =>
  `${row.number ?? "draft"} ${customer(row)} ${row.method ?? ""} ${documentState(row.state).label}`

const newButton = <Button render={<Link to={href("sales-receipts/new")} />}>New sales receipt</Button>

const empty = {
  title: "No sales receipts yet",
  description: "Sales paid for on the spot are listed here.",
  action: newButton,
}

export function ReceiptsPage() {
  const navigate = useNavigate()
  const actions = useInvoiceActions()
  const receipts = useRead(receiptsQuery)
  const payments = useRead(allPayments)
  const [voiding, setVoiding] = useState<string | null>(null)
  const rows = useMemo(() => {
    if (!receipts || !payments) return undefined
    const methods = new Map(
      payments.flatMap((payment) =>
        payment.receipt_id && payment.kind === "payment"
          ? [[payment.receipt_id, payment.method]]
          : [],
      ),
    )
    return receipts.map((row) => ({ ...row, method: methods.get(row.id) ?? null }))
  }, [receipts, payments])
  if (!rows) return null

  const rowActions = (row: Receipt): RowAction[] => {
    const go = (id: string, label: string, path: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(path)),
    })
    const page = `sales-receipts/${row.id}`
    const open = go("open", "Open", page)
    const print = go("print", "Print / Save PDF", `${page}/print`)
    const copy = {
      id: "copy",
      label: "Copy",
      run: () => void actions.copy(row.id, "sales_receipt"),
    }
    if (row.status === "draft") {
      return [
        open,
        go("edit", "Edit", `${page}/edit`),
        go("pay", "Take payment…", `${page}/edit?issue`),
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
    if (row.status === "void") return [open, print, copy]
    return [
      open,
      ...(row.state !== "refunded" && row.total > 0
        ? [go("return", "Return…", `credit-notes/new?receipt=${row.id}`)]
        : []),
      print,
      copy,
      { id: "void", label: "Void…", run: () => setVoiding(row.id) },
    ]
  }

  return (
    <>
      <ListPage
        title="Sales receipts"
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
      <VoidReceiptDialog id={voiding} onClose={() => setVoiding(null)} />
    </>
  )
}
