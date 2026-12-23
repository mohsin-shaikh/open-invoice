import { Button } from "@ui-sdk/react/button"
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@ui-sdk/react/segmented-control"
import { Link, useSearchParams } from "react-router"
import { EmptyState } from "../../core/EmptyState"
import { SelectField } from "../../core/fields"
import { href } from "../../core/modules"
import { today, useRead } from "../../core/read"
import { useHeadingFocus } from "../../core/useHeadingFocus"
import { addDays } from "../../db/repos/common"
import { formatDuration, timeQuery } from "../../db/repos/time"
import { EntryList } from "./EntryList"
import { QuickAdd } from "./QuickAdd"
import { allProjects, totalMinutes } from "./shared"
import { TimeSections } from "./TimeSections"

const allTime = timeQuery()

const PERIODS = [
  ["all", "All"],
  ["week", "This week"],
  ["last-week", "Last week"],
  ["month", "This month"],
] as const

type Period = (typeof PERIODS)[number][0]

/** Weeks run Monday to Sunday. */
function datesOf(period: Period, now: string): [from: string, to: string] {
  const monday = addDays(now, -((new Date(`${now}T00:00:00Z`).getUTCDay() + 6) % 7))
  if (period === "week") return [monday, addDays(monday, 6)]
  if (period === "last-week") return [addDays(monday, -7), addDays(monday, -1)]
  if (period === "month") return [`${now.slice(0, 8)}01`, `${now.slice(0, 8)}31`]
  return ["", "9999-12-31"]
}

export function TimePage() {
  const heading = useHeadingFocus()
  const all = useRead(allTime)
  const projects = useRead(allProjects)
  // In the address, so Back returns to them.
  const [params, setParams] = useSearchParams()
  if (!all || !projects) return null

  const period = PERIODS.find(([id]) => id === params.get("period"))?.[0] ?? "all"
  const project = projects.find((p) => p.id === params.get("project"))
  const filter = (key: "period" | "project", value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (value && value !== "all") next.set(key, value)
        else next.delete(key)
        return next
      },
      { replace: true },
    )

  const ofProject = project ? all.filter((entry) => entry.project_id === project.id) : all
  const between = ([from, to]: [string, string]) =>
    ofProject.filter((entry) => entry.entry_date >= from && entry.entry_date <= to)
  const shown = between(datesOf(period, today()))
  const open = projects.filter((p) => !p.archived_at)

  return (
    <div className="nx-page">
      <TimeSections current="time" />
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          Time
        </h1>
        <p>
          This week: <strong>{formatDuration(totalMinutes(between(datesOf("week", today()))))}</strong>
        </p>
      </div>
      {open.length > 0 ? (
        <QuickAdd
          key={project?.id}
          project={project && !project.archived_at ? project.id : open.length === 1 ? open[0].id : null}
        />
      ) : (
        <EmptyState
          title={projects.length ? "Every project is archived" : "No projects yet"}
          description="Time is kept on a project for a client. Make one to start."
          action={
            <Button render={<Link to={href("time/projects/new")} />}>New project</Button>
          }
        />
      )}
      {all.length > 0 && (
        <>
          <div className="nx-tools">
            <SegmentedControl
              className="nx-time-period"
              aria-label="Period"
              value={period}
              onValueChange={(value) => value && filter("period", value)}
            >
              <SegmentedControlIndicator />
              {PERIODS.map(([id, label]) => (
                <SegmentedControlItem key={id} value={id}>
                  {label}
                </SegmentedControlItem>
              ))}
            </SegmentedControl>
            <SelectField
              className="nx-time-filter"
              label="Show project"
              hideLabel
              value={project?.id ?? ""}
              options={[
                { value: "", label: "All projects" },
                ...projects.map((p) => ({ value: p.id, label: `${p.name} – ${p.party_name}` })),
              ]}
              onValueChange={(id) => filter("project", id)}
            />
          </div>
          <EntryList
            all={all}
            entries={shown}
            filterKey={`${period} ${project?.id}`}
            empty={<EmptyState title="No time here" description="Nothing matches these filters." />}
          />
        </>
      )}
    </div>
  )
}
