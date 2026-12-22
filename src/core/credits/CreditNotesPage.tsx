import { Button } from "@ui-sdk/react/button"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { documentsQuery, type DocumentListItem } from "../../db/repos/documents"
import { documentState } from "../documentStates"
import { useInvoiceActions } from "../invoices/actions"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../ListPage"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate, useRead } from "../read"
import { StatusBadge } from "../StatusBadge"
import { VoidCreditDialog } from "./VoidCreditDialog"

const creditNotesQuery = documentsQuery({ type: "credit_note" })

// Only a sales receipt's note can be without one.
const client = (row: DocumentListItem) => row.party_name ?? "No customer"

const remaining = (row: DocumentListItem) => (row.status === "issued" ? row.balance : null)

const columns: Column<DocumentListItem>[] = [
  {
    id: "number",
    header: "Number",
    cell: (row) => <Link to={href(`credit-notes/${row.id}`)}>{row.number ?? "Draft"}</Link>,
    sortValue: (row) => row.number,
  },
  {
    id: "client",
    header: "Client",
    cell: client,
    sortValue: client,
  },
  {
    id: "issued",
    header: "Issued",
    cell: (row) => row.issue_date && formatDate(row.issue_date),
    sortValue: (row) => row.issue_date,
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
  {
    id: "remaining",
    header: "Remaining",
    numeric: true,
    cell: (row) =>
      remaining(row) !== null && (
        <>
          {/* Phones have no column headers, and two amounts would look alike. */}
          <span className="nx-phone" aria-hidden="true">
            Remaining:{" "}
          </span>
          <Money amount={row.balance} currency={row.currency} />
        </>
      ),
    sortValue: remaining,
  },
]

const filters: SavedFilter<DocumentListItem>[] = [
  { id: "all", label: "All" },
  { id: "draft", label: "Draft", matches: (row) => row.state === "draft" },
  { id: "open", label: "Open", matches: (row) => row.state === "open" },
  { id: "applied", label: "Applied", matches: (row) => row.state === "applied" },
  { id: "void", label: "Void", matches: (row) => row.state === "void" },
]

const rowId = (row: DocumentListItem) => row.id
const label = (row: DocumentListItem) => row.number ?? `draft for ${row.party_name ?? "no customer"}`
const searchText = (row: DocumentListItem) =>
  `${row.number ?? "draft"} ${client(row)} ${documentState(row.state).label}`

const empty = {
  title: "No credit notes yet",
  description:
    "Credit notes are made from an invoice: open an issued one and choose Credit note.",
  action: <Button render={<Link to={href("invoices")} />}>Go to Invoices</Button>,
}

export function CreditNotesPage() {
  const navigate = useNavigate()
  const actions = useInvoiceActions()
  const rows = useRead(creditNotesQuery)
  const [voiding, setVoiding] = useState<string | null>(null)
  if (!rows) return null

  const rowActions = (row: DocumentListItem): RowAction[] => {
    const go = (id: string, label: string, path: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(path)),
    })
    const page = `credit-notes/${row.id}`
    const open = go("open", "Open", page)
    const print = go("print", "Print / Save PDF", `${page}/print`)
    if (row.status === "draft") {
      return [
        open,
        go("edit", "Edit", `${page}/edit`),
        go("issue", "Issue…", `${page}/edit?issue`),
        print,
        {
          id: "delete",
          label: "Delete",
          run: () => void actions.remove(row.id),
          confirm: "Deletes this draft",
        },
      ]
    }
    if (row.status === "void") return [open, print]
    return [open, print, { id: "void", label: "Void…", run: () => setVoiding(row.id) }]
  }

  return (
    <>
      <ListPage
        title="Credit notes"
        rows={rows}
        rowId={rowId}
        rowLabel={label}
        columns={columns}
        rowActions={rowActions}
        filters={filters}
        searchText={searchText}
        empty={empty}
      />
      <VoidCreditDialog id={voiding} linkToPage onClose={() => setVoiding(null)} />
    </>
  )
}
