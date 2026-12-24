import { Link } from "react-router"
import { timeQuery, type TimeColumns, type TimeReport } from "../../db/repos/reports"
import { modulesQuery } from "../../db/repos/settings"
import { EmptyState } from "../EmptyState"
import { href } from "../modules"
import { useRead } from "../read"
import { ModuleOffPage } from "../screens/pages"
import { Figure } from "./Figure"
import { ReportFrame } from "./ReportFrame"
import { Notes, ReportTable } from "./ReportTable"
import { specFor, useReportState, type ReportState } from "./state"
import { plainAmount } from "./values"

const COLUMNS: [keyof TimeColumns, string][] = [
  ["minutes", "All time"],
  ["billable", "Billable"],
  ["billed", "Billed"],
  ["unbilled", "Unbilled"],
]

function Minutes({ row, who }: { row: TimeColumns; who: string }) {
  return COLUMNS.map(([key, label]) => (
    <td key={key} className="nx-num">
      <Figure
        sum={row[key]}
        label={`${label}, ${who}`}
        unit="minutes"
        empty={row[key].amount === 0}
      />
    </td>
  ))
}

function Projects({ report }: { report: TimeReport }) {
  const unrated = report.projects.reduce((sum, project) => sum + project.unrated, 0)
  if (!report.projects.length) {
    return (
      <EmptyState
        title="No time in this period"
        description="Time entered on projects shows here."
      />
    )
  }
  return (
    <>
      <ReportTable label="Time by project">
        <thead>
          <tr>
            <th scope="col">Project</th>
            {[...COLUMNS.map(([, label]) => label), "Unbilled worth"].map((label) => (
              <th key={label} scope="col" className="nx-num">
                {label}
              </th>
            ))}
            <th scope="col">
              <span className="nx-sr">Billing</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {report.projects.map((project) => (
            <tr key={project.project_id}>
              <th scope="row">
                <Link to={href(`time/projects/${project.project_id}`)}>{project.name}</Link>
                <span className="nx-sub nx-muted">{project.party_name}</span>
              </th>
              <Minutes row={project} who={project.name} />
              <td className="nx-num">
                <Figure
                  sum={project.worth}
                  label={`Unbilled worth, ${project.name}`}
                  currency={project.currency}
                  empty={project.unbilled.amount === 0}
                />
              </td>
              <td>
                {project.worth.amount > 0 && (
                  <Link
                    to={href(`bill?client=${project.party_id}`)}
                    aria-label={`Bill ${project.party_name} for ${project.name}`}
                  >
                    Bill
                  </Link>
                )}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr data-row="total">
            <th scope="row">Total</th>
            <Minutes row={report.total} who="all projects" />
            <td className="nx-num">
              {report.total.worth.map((worth) => (
                <span key={worth.currency} className="nx-sub">
                  <Figure
                    sum={worth}
                    label={`Unbilled worth, all projects in ${worth.currency}`}
                    currency={worth.currency}
                  />
                </span>
              ))}
            </td>
            <td />
          </tr>
        </tfoot>
      </ReportTable>
      <Notes
        notes={[
          "Running timers aren't counted.",
          unrated > 0 &&
            `${unrated} unbilled ${unrated === 1 ? "entry has no rate, so it's" : "entries have no rate, so they're"} worth nothing.`,
        ]}
      />
    </>
  )
}

function csvRows(report: TimeReport) {
  const minutes = (row: TimeColumns) => COLUMNS.map(([key]) => String(row[key].amount))
  return [
    [
      "Project",
      "Client",
      ...COLUMNS.map(([, label]) => `${label} (minutes)`),
      "Unbilled worth",
      "Currency",
    ],
    ...report.projects.map((project) => [
      project.name,
      project.party_name,
      ...minutes(project),
      plainAmount("money", project.worth.amount, project.currency),
      project.currency,
    ]),
    ["Total", "", ...minutes(report.total), "", ""],
    ...report.total.worth.map(({ currency, amount }) => [
      "Total unbilled worth",
      "",
      "",
      "",
      "",
      "",
      plainAmount("money", amount, currency),
      currency,
    ]),
  ]
}

function Page({ state }: { state: ReportState }) {
  const report = useRead(timeQuery(specFor("time", state)))
  return (
    <ReportFrame report="time" state={state} csv={report ? () => csvRows(report) : null}>
      {report && <Projects report={report} />}
    </ReportFrame>
  )
}

export function TimeReportPage() {
  const modules = useRead(modulesQuery)
  const state = useReportState()
  if (!modules) return null
  if (!modules.includes("time")) return <ModuleOffPage name="Time" />
  return state && <Page state={state} />
}
