import { Button } from "@ui-sdk/react/button"
import { Link, useParams } from "react-router"
import { EmptyState } from "../../core/EmptyState"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { RecordPage } from "../../core/RecordPage"
import { StatusBadge } from "../../core/StatusBadge"
import { expensesQuery } from "../../db/repos/expenses"
import { projectQuery, type ProjectListItem } from "../../db/repos/projects"
import { modulesQuery } from "../../db/repos/settings"
import { formatDuration, timeQuery } from "../../db/repos/time"
import { useTimeActions } from "./actions"
import { EntryList } from "./EntryList"
import { useArchiveProject } from "./projectActions"

function Project({ project }: { project: ProjectListItem }) {
  const { id, name, party_id, currency, minutes, archived_at, hourly_rate } = project
  const entries = useRead(timeQuery({ projectId: id }))
  const expenses = useRead(expensesQuery({ projectId: id }))
  const modules = useRead(modulesQuery)
  const actions = useTimeActions()
  const archive = useArchiveProject()
  if (!entries || !expenses || !modules) return null

  const worth = (value: number, amount: number) => (
    <>
      {formatDuration(value)} · <Money amount={amount} currency={currency} />
    </>
  )
  const facts: [string, React.ReactNode][] = [
    ["Client", <Link key="client" to={href(`clients/${party_id}`)}>{project.party_name}</Link>],
    ["Rate", hourly_rate === null ? "None" : `${hourly_rate} ${currency} an hour`],
    ["Unbilled time", worth(minutes.unbilled, project.unbilled_amount)],
    ["Billed time", worth(minutes.billed, project.billed_amount)],
    ["Not billable", formatDuration(minutes.not_billable)],
  ]

  return (
    <RecordPage
      title={name}
      status={archived_at && <StatusBadge label="Archived" />}
      actions={
        <>
          {!archived_at && (
            <Button onClick={() => void actions.start({ project_id: id })}>Start timer</Button>
          )}
          {minutes.unbilled > 0 && (
            <Button render={<Link to={href(`bill?client=${party_id}`)} />}>
              Bill unbilled time
            </Button>
          )}
          <Button render={<Link to={href(`time/projects/${id}/edit`)} />}>Edit</Button>
          {/* One button for both, so it keeps the focus when it changes. */}
          <Button onClick={() => archive(project)}>{archived_at ? "Restore" : "Archive"}</Button>
        </>
      }
      asideLabel="Project details"
      aside={
        <>
          <dl className="nx-facts">
            {facts.map(([term, value]) => (
              <div key={term}>
                <dt>{term}</dt>
                <dd>{value}</dd>
              </div>
            ))}
            {modules.includes("expenses") && (
              <div>
                <dt>Expenses</dt>
                <dd>
                  {expenses.length}
                  {!archived_at && (
                    <>
                      {" · "}
                      <Link to={href(`expenses/new?project=${id}`)}>Add expense</Link>
                    </>
                  )}
                </dd>
              </div>
            )}
          </dl>
          {project.notes && <p className="nx-project-notes">{project.notes}</p>}
        </>
      }
    >
      {archived_at && (
        <p className="nx-muted">
          Archived, so it takes no new time. What it has can still be billed.
        </p>
      )}
      {hourly_rate === null && (
        <p>
          This project has no rate, so its time can't be priced yet.{" "}
          <Link to={href(`time/projects/${id}/edit`)}>Add a rate</Link>
        </p>
      )}
      <EntryList
        all={entries}
        entries={entries}
        showProject={false}
        empty={
          <EmptyState
            title="No time yet"
            description="Start a timer, or add time on the Entries page."
            action={
              !archived_at && (
                <Button render={<Link to={href(`time?project=${id}`)} />}>Add time</Button>
              )
            }
          />
        }
      />
    </RecordPage>
  )
}

export function ProjectPage() {
  const { id = "" } = useParams()
  const project = useRead(projectQuery(id))
  if (project === undefined) return null
  if (!project) {
    return <RecordNotFound title="Project not found" list="Projects" path="time/projects" />
  }
  return <Project key={id} project={project} />
}
