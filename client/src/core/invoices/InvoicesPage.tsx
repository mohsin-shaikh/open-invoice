import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { useState } from "react"
import { Link, useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import { documentsQuery, getDocument, type DocumentListItem } from "../../db/repos/documents"
import { documentState } from "../documentStates"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../ListPage"
import { Money } from "../Money"
import { href } from "../modules"
import { formatDate, today, useRead } from "../read"
import { StatusBadge } from "../StatusBadge"
import { ReminderDialog } from "../reminders"
import { markPaidConfirm, useInvoiceActions } from "./actions"
import { download, invoicesCsv } from "./csv"
import { VoidDialog } from "./VoidDialog"

const invoicesQuery = documentsQuery({ type: "invoice" })

const owes = (row: DocumentListItem) => row.status === "issued" && row.balance > 0

const invoiceColumns: Column<DocumentListItem>[] = [
  {
    id: "number",
    header: "Number",
    cell: (row) => <Link to={href(`invoices/${row.id}`)}>{row.number ?? "Draft"}</Link>,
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
    id: "due",
    header: "Due",
    cell: (row) => row.due_date && formatDate(row.due_date),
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
  {
    id: "balance",
    header: "Balance",
    numeric: true,
    cell: (row) => (
      <>
        {/* Phones have no column headers, and two amounts would look alike. */}
        <span className="nx-phone" aria-hidden="true">
          Balance:{" "}
        </span>
        <Money amount={row.status === "void" ? 0 : row.balance} currency={row.currency} />
      </>
    ),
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
  { id: "paid", label: "Paid", matches: (row) => row.state === "paid" || row.state === "credited" },
]

const rowId = (row: { id: string }) => row.id
const invoiceLabel = (row: DocumentListItem) =>
  row.number ?? `draft for ${row.party_name ?? "no client"}`
const invoiceText = (row: DocumentListItem) =>
  `${row.number ?? "draft"} ${row.party_name ?? ""} ${documentState(row.state).label}`

const newInvoiceButton = <Button render={<Link to={href("invoices/new")} />}>New invoice</Button>

const headerActions = (
  <>
    <Button render={<Link to={href("credit-notes")} />}>Credit notes</Button>
    {newInvoiceButton}
  </>
)

const invoicesEmpty = {
  title: "No invoices yet",
  description: "Invoices you make will be listed here.",
  action: newInvoiceButton,
}

export function InvoicesPage() {
  const store = useStore()
  const navigate = useNavigate()
  const actions = useInvoiceActions()
  const rows = useRead(invoicesQuery)
  const [voiding, setVoiding] = useState<string | null>(null)
  const [reminding, setReminding] = useState<string | null>(null)
  if (!rows) return null

  const exportShown = async (shown: readonly DocumentListItem[]) => {
    try {
      const invoices = await store.query({
        key: "export",
        areas: [],
        read: (db) => shown.map((row) => getDocument(db, row.id)!),
      })
      download(`invoices-${today()}.csv`, invoicesCsv(invoices))
      toast(`Exported ${shown.length === 1 ? "1 invoice" : `${shown.length} invoices`}`)
    } catch (error) {
      console.error(error)
      toast("Couldn't export the invoices")
    }
  }

  const rowActions = (row: DocumentListItem): RowAction[] => {
    const go = (id: string, label: string, path: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(path)),
    })
    const page = `invoices/${row.id}`
    const open = go("open", "Open", page)
    const print = go("print", "Print / Save PDF", `${page}/print`)
    const copy = { id: "copy", label: "Copy", run: () => void actions.copy(row.id) }
    if (row.status === "draft") {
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
    if (row.status === "void") return [open, print, copy]
    return [
      open,
      ...(owes(row)
        ? [
            go("pay", "Record payment", `${page}?pay`),
            {
              id: "paid",
              label: "Mark paid",
              run: () => void actions.markPaid(row.id),
              confirm: markPaidConfirm(row.number!, row.balance, row.currency),
            },
            { id: "remind", label: "Remind…", run: () => setReminding(row.id) },
          ]
        : []),
      print,
      copy,
      { id: "void", label: "Void…", run: () => setVoiding(row.id) },
    ]
  }

  return (
    <>
      <ListPage
        title="Invoices"
        primaryAction={headerActions}
        shownActions={(shown) => (
          <Button disabled={!shown.length} onClick={() => void exportShown(shown)}>
            Export CSV
          </Button>
        )}
        rows={rows}
        rowId={rowId}
        rowLabel={invoiceLabel}
        columns={invoiceColumns}
        rowActions={rowActions}
        filters={invoiceFilters}
        searchText={invoiceText}
        empty={invoicesEmpty}
      />
      <VoidDialog id={voiding} linkToPayments onClose={() => setVoiding(null)} />
      <ReminderDialog invoiceId={reminding} onClose={() => setReminding(null)} />
    </>
  )
}
