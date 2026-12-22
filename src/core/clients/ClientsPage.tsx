import { Button } from "@ui-sdk/react/button"
import { toast } from "@ui-sdk/react/toast"
import { Link, useNavigate } from "react-router"
import { useStore } from "../../db/hooks"
import { archiveParty, partiesQuery, type Party } from "../../db/repos/parties"
import { undoToast } from "../fields"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../ListPage"
import { href } from "../modules"
import { useRead } from "../read"

const clientsQuery = partiesQuery({ role: "client", includeArchived: true })

const columns: Column<Party>[] = [
  {
    id: "name",
    header: "Name",
    cell: (row) => <Link to={href(`clients/${row.id}`)}>{row.name}</Link>,
    sortValue: (row) => row.name,
  },
  { id: "email", header: "Email", cell: (row) => row.email, sortValue: (row) => row.email },
  { id: "phone", header: "Phone", cell: (row) => row.phone },
]

const filters: SavedFilter<Party>[] = [
  { id: "active", label: "Active", matches: (row) => !row.archived_at },
  { id: "archived", label: "Archived", matches: (row) => Boolean(row.archived_at) },
]

const rowId = (row: Party) => row.id
const rowLabel = (row: Party) => row.name
const searchText = (row: Party) => `${row.name} ${row.email ?? ""} ${row.phone ?? ""}`

const newClient = <Button render={<Link to={href("clients/new")} />}>New client</Button>

const empty = {
  title: "No clients yet",
  description: "Add the people and businesses you send invoices to.",
  action: newClient,
}

export function ClientsPage() {
  const store = useStore()
  const navigate = useNavigate()
  const rows = useRead(clientsQuery)
  if (!rows) return null

  const archive = (row: Party, archived: boolean) =>
    store.write((db, actor) => archiveParty(db, row.id, actor, archived))

  const actions = (row: Party): RowAction[] => {
    const open = { id: "open", label: "Open", run: () => void navigate(href(`clients/${row.id}`)) }
    const edit = {
      id: "edit",
      label: "Edit",
      run: () => void navigate(href(`clients/${row.id}/edit`)),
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
    return [
      open,
      edit,
      {
        id: "invoice",
        label: "New invoice",
        run: () => void navigate(href(`invoices/new?client=${row.id}`)),
      },
      { id: "archive", label: "Archive", run: () => void change(true) },
    ]
  }

  return (
    <ListPage
      title="Clients"
      primaryAction={newClient}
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
