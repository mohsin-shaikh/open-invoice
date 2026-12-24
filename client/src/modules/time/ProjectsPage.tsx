import { Button } from "@ui-sdk/react/button"
import { Link, useNavigate } from "react-router"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../../core/ListPage"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import type { ProjectListItem } from "../../db/repos/projects"
import { formatDuration } from "../../db/repos/time"
import { useTimeActions } from "./actions"
import { useArchiveProject } from "./projectActions"
import { allProjects } from "./shared"
import { TimeSections } from "./TimeSections"

const figures = (minutes: number, amount: number, currency: string) =>
  minutes > 0 && (
    <>
      {formatDuration(minutes)} · <Money amount={amount} currency={currency} />
    </>
  )

const columns: Column<ProjectListItem>[] = [
  {
    id: "name",
    header: "Name",
    cell: (row) => <Link to={href(`time/projects/${row.id}`)}>{row.name}</Link>,
    sortValue: (row) => row.name,
  },
  { id: "client", header: "Client", cell: (row) => row.party_name, sortValue: (row) => row.party_name },
  {
    id: "rate",
    header: "Rate",
    cell: (row) => row.hourly_rate !== null && `${row.hourly_rate} ${row.currency}`,
  },
  {
    id: "unbilled",
    header: "Unbilled",
    cell: (row) => figures(row.minutes.unbilled, row.unbilled_amount, row.currency),
    sortValue: (row) => row.minutes.unbilled,
  },
  {
    id: "billed",
    header: "Billed",
    cell: (row) => figures(row.minutes.billed, row.billed_amount, row.currency),
    sortValue: (row) => row.minutes.billed,
  },
]

const filters: SavedFilter<ProjectListItem>[] = [
  { id: "active", label: "Active", matches: (row) => !row.archived_at },
  { id: "archived", label: "Archived", matches: (row) => Boolean(row.archived_at) },
]

const rowId = (row: ProjectListItem) => row.id
const rowLabel = (row: ProjectListItem) => row.name
const searchText = (row: ProjectListItem) => `${row.name} ${row.party_name}`

const newButton = <Button render={<Link to={href("time/projects/new")} />}>New project</Button>

const empty = {
  title: "No projects yet",
  description: "A project is work for one client, with an hourly rate. Time is kept on it.",
  action: newButton,
}

export function ProjectsPage() {
  const rows = useRead(allProjects)
  const navigate = useNavigate()
  const actions = useTimeActions()
  const archive = useArchiveProject()
  if (!rows) return null

  const rowActions = (row: ProjectListItem): RowAction[] => [
    { id: "open", label: "Open", run: () => void navigate(href(`time/projects/${row.id}`)) },
    { id: "edit", label: "Edit", run: () => void navigate(href(`time/projects/${row.id}/edit`)) },
    ...(row.archived_at
      ? []
      : [{ id: "start", label: "Start timer", run: () => void actions.start({ project_id: row.id }) }]),
    { id: "archive", label: row.archived_at ? "Restore" : "Archive", run: () => archive(row) },
  ]

  return (
    <div className="nx-page">
      <TimeSections current="time/projects" />
      <ListPage
        title="Projects"
        primaryAction={newButton}
        rows={rows}
        rowId={rowId}
        rowLabel={rowLabel}
        columns={columns}
        rowActions={rowActions}
        filters={filters}
        searchText={searchText}
        empty={empty}
      />
    </div>
  )
}
