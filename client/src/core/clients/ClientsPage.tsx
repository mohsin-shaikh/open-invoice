import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { Link, useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import { archiveParty, partiesQuery, type Party } from "../../db/repos/parties"
import { modulesQuery } from "../../db/repos/settings"
import { undoToast } from "../fields"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../ListPage"
import { href } from "../modules"
import { useRead } from "../read"
import { StockSections } from "../StockSections"
import { ROLES, type Role } from "./roles"

const queries = {
  client: partiesQuery({ role: "client", includeArchived: true }),
  supplier: partiesQuery({ role: "supplier", includeArchived: true }),
}

const columnsFor = (path: string): Column<Party>[] => [
  {
    id: "name",
    header: "Name",
    cell: (row) => <Link to={href(`${path}/${row.id}`)}>{row.name}</Link>,
    sortValue: (row) => row.name,
  },
  { id: "email", header: "Email", cell: (row) => row.email, sortValue: (row) => row.email },
  { id: "phone", header: "Phone", cell: (row) => row.phone },
]

const columns = { client: columnsFor("clients"), supplier: columnsFor("suppliers") }

const filters: SavedFilter<Party>[] = [
  { id: "active", label: "Active", matches: (row) => !row.archived_at },
  { id: "archived", label: "Archived", matches: (row) => Boolean(row.archived_at) },
]

const rowId = (row: Party) => row.id
const rowLabel = (row: Party) => row.name
const searchText = (row: Party) => `${row.name} ${row.email ?? ""} ${row.phone ?? ""}`

const descriptions = {
  client: "Add the people and businesses you send invoices to.",
  supplier: "Add the people and businesses you buy from.",
}

function Parties({ role }: { role: Role }) {
  const { noun, list, path } = ROLES[role]
  const store = useStore()
  const navigate = useNavigate()
  const rows = useRead(queries[role])
  const stocking = useRead(modulesQuery)?.includes("stock")
  if (!rows) return null

  const newButton = <Button render={<Link to={href(`${path}/new`)} />}>New {noun}</Button>
  const empty = {
    title: `No ${noun}s yet`,
    description: descriptions[role],
    action: newButton,
  }

  const archive = (row: Party, archived: boolean) =>
    store.write((db, actor) => archiveParty(db, row.id, actor, archived))

  const actions = (row: Party): RowAction[] => {
    const open = { id: "open", label: "Open", run: () => void navigate(href(`${path}/${row.id}`)) }
    const edit = {
      id: "edit",
      label: "Edit",
      run: () => void navigate(href(`${path}/${row.id}/edit`)),
    }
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
    if (row.archived_at) {
      return [open, edit, { id: "restore", label: "Restore", run: () => void change(false) }]
    }
    const make = (id: string, label: string, to: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(`${to}${row.id}`)),
    })
    return [
      open,
      edit,
      ...(role === "client" ? [make("invoice", "New invoice", "invoices/new?client=")] : []),
      ...(role === "supplier" && stocking
        ? [make("order", "New purchase order", "purchase-orders/new?supplier=")]
        : []),
      { id: "archive", label: "Archive", run: () => void change(true) },
    ]
  }

  return (
    <ListPage
      title={list}
      primaryAction={newButton}
      rows={rows}
      rowId={rowId}
      rowLabel={rowLabel}
      columns={columns[role]}
      rowActions={actions}
      filters={filters}
      searchText={searchText}
      empty={empty}
    />
  )
}

export const ClientsPage = () => <Parties key="client" role="client" />

export const SuppliersPage = () => (
  <div className="nx-page">
    <StockSections current="suppliers" />
    <Parties key="supplier" role="supplier" />
  </div>
)
