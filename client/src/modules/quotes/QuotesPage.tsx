import { Button } from "@ui-sdk/react/button"
import { Link, useNavigate } from "react-router"
import { documentsQuery, type DocumentListItem } from "../../db/repos/documents"
import { documentState } from "../../core/documentStates"
import { useInvoiceActions } from "../../core/invoices/actions"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../../core/ListPage"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { formatDate, useRead } from "../../core/read"
import { StatusBadge } from "../../core/StatusBadge"

const quotesQuery = documentsQuery({ type: "quote" })

const columns: Column<DocumentListItem>[] = [
  {
    id: "number",
    header: "Number",
    cell: (row) => <Link to={href(`quotes/${row.id}`)}>{row.number ?? "Draft"}</Link>,
    sortValue: (row) => row.number,
  },
  {
    id: "client",
    header: "Client",
    cell: (row) => row.party_name,
    sortValue: (row) => row.party_name,
  },
  {
    id: "issued",
    header: "Issued",
    cell: (row) => row.issue_date && formatDate(row.issue_date),
    sortValue: (row) => row.issue_date,
  },
  {
    id: "expires",
    header: "Valid until",
    cell: (row) => row.expires_on && formatDate(row.expires_on),
    sortValue: (row) => row.expires_on,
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

const STATES = ["draft", "sent", "accepted", "invoiced", "expired", "declined", "void"] as const

const filters: SavedFilter<DocumentListItem>[] = [
  { id: "all", label: "All" },
  ...STATES.map((state) => ({
    id: state,
    label: documentState(state).label,
    matches: (row: DocumentListItem) => row.state === state,
  })),
]

const rowId = (row: DocumentListItem) => row.id
const label = (row: DocumentListItem) => row.number ?? `draft for ${row.party_name ?? "no client"}`
const searchText = (row: DocumentListItem) =>
  `${row.number ?? "draft"} ${row.party_name ?? ""} ${documentState(row.state).label}`

const newButton = <Button render={<Link to={href("quotes/new")} />}>New quote</Button>

const empty = {
  title: "No quotes yet",
  description: "Quotes you make will be listed here.",
  action: newButton,
}

export function QuotesPage() {
  const navigate = useNavigate()
  const actions = useInvoiceActions()
  const rows = useRead(quotesQuery)
  if (!rows) return null

  const rowActions = (row: DocumentListItem): RowAction[] => {
    const go = (id: string, label: string, path: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(path)),
    })
    const page = `quotes/${row.id}`
    const open = go("open", "Open", page)
    const print = go("print", "Print / Save PDF", `${page}/print`)
    const copy = { id: "copy", label: "Copy", run: () => void actions.copy(row.id, "quote") }
    if (row.status !== "draft") return [open, print, copy]
    return [
      open,
      go("edit", "Edit", `${page}/edit`),
      go("issue", "Issue…", `${page}/edit?issue`),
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
    <ListPage
      title="Quotes"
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
  )
}
