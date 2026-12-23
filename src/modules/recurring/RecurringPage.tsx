import { Button } from "@ui-sdk/react/button"
import { Link, useNavigate } from "react-router"
import { ListPage, type Column, type RowAction, type SavedFilter } from "../../core/ListPage"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { formatDate, useRead } from "../../core/read"
import { StatusBadge } from "../../core/StatusBadge"
import { schedulesQuery, type ScheduleListItem } from "../../db/repos/schedules"
import { failureOf, useDueState } from "./dueDrafts"
import { howOften, scheduleName, scheduleState } from "./schedule"
import { useScheduleActions } from "./useScheduleActions"

const allSchedules = schedulesQuery()

const filters: SavedFilter<ScheduleListItem>[] = [
  { id: "all", label: "All", matches: (row) => row.state !== "archived" },
  { id: "active", label: "Active", matches: (row) => row.state === "active" },
  { id: "paused", label: "Paused", matches: (row) => row.state === "paused" },
  { id: "ended", label: "Ended", matches: (row) => row.state === "ended" },
  { id: "archived", label: "Archived", matches: (row) => row.state === "archived" },
]

const rowId = (row: ScheduleListItem) => row.id
const searchText = (row: ScheduleListItem) =>
  `${scheduleName(row)} ${row.party_name} ${scheduleState(row.state).label}`

const newButton = (
  <Button render={<Link to={href("recurring/new")} />}>New recurring invoice</Button>
)

const empty = {
  title: "No recurring invoices yet",
  description:
    "Set one up for work you bill again and again. A draft is made on each date, for you to check and issue.",
  action: newButton,
}

export function RecurringPage() {
  const navigate = useNavigate()
  const rows = useRead(allSchedules)
  const actions = useScheduleActions()
  const { failed, state } = useDueState()
  if (!rows) return null

  const columns: Column<ScheduleListItem>[] = [
    {
      id: "name",
      header: "Name",
      cell: (row) => <Link to={href(`recurring/${row.id}`)}>{scheduleName(row)}</Link>,
      sortValue: scheduleName,
    },
    {
      id: "client",
      header: "Client",
      cell: (row) => row.party_name,
      sortValue: (row) => row.party_name,
    },
    { id: "often", header: "How often", cell: howOften },
    {
      id: "next",
      header: "Next date",
      cell: (row) => row.state === "active" && formatDate(row.next_date),
      sortValue: (row) => (row.state === "active" ? row.next_date : null),
    },
    {
      id: "amount",
      header: "Amount",
      numeric: true,
      cell: (row) => row.total !== null && <Money amount={row.total} currency={row.currency} />,
      sortValue: (row) => row.total,
    },
    {
      id: "state",
      header: "State",
      cell: (row) => {
        const reason = failureOf(failed, row)
        if (!reason) return <StatusBadge {...scheduleState(row.state)} />
        return (
          <span className="nx-failure">
            <StatusBadge label="Draft not created" tone="bad" />
            <span>{reason}</span>
            <Button
              aria-label={`Try ${scheduleName(row)} again`}
              onClick={(event) => {
                // This goes away if it works, so the focus moves to the row's link first.
                event.currentTarget.closest("tr")?.querySelector("a")?.focus()
                state.retry()
              }}
            >
              Try again
            </Button>
          </span>
        )
      },
      sortValue: (row) => scheduleState(row.state).label,
    },
  ]

  const rowActions = (row: ScheduleListItem): RowAction[] => {
    const go = (id: string, label: string, path: string): RowAction => ({
      id,
      label,
      run: () => void navigate(href(path)),
    })
    const open = go("open", "Open", `recurring/${row.id}`)
    const edit = go("edit", "Edit", `recurring/${row.id}/edit`)
    if (row.state === "archived") {
      return [open, edit, { id: "restore", label: "Restore", run: () => actions.restore(row) }]
    }
    return [
      open,
      edit,
      ...(row.state === "active"
        ? [{ id: "pause", label: "Pause", run: () => actions.pause(row) }]
        : []),
      ...(row.state === "paused"
        ? [{ id: "resume", label: "Resume", run: () => actions.resume(row) }]
        : []),
      { id: "archive", label: "Archive", run: () => actions.archive(row) },
    ]
  }

  return (
    <ListPage
      title="Recurring"
      primaryAction={newButton}
      rows={rows}
      rowId={rowId}
      rowLabel={scheduleName}
      columns={columns}
      rowActions={rowActions}
      filters={filters}
      searchText={searchText}
      empty={empty}
    />
  )
}
