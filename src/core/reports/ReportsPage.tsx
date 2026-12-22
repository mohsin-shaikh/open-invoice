import { Link, useSearchParams } from "react-router"
import { modulesQuery, type ModuleId } from "../../db/repos/settings"
import { href } from "../modules"
import { useRead } from "../read"
import { useHeadingFocus } from "../useHeadingFocus"
import { carried, REPORTS, type ReportId } from "./state"

type Entry = { report: ReportId; description: string; module?: ModuleId }

const GROUPS: { question: string; entries: Entry[] }[] = [
  {
    question: "Are you making money?",
    entries: [
      { report: "profit", description: "Income, costs and expenses, and what's left." },
      { report: "clients", description: "What you sold to each client, less credits." },
      { report: "items", description: "How much of each item you sold, and for what." },
    ],
  },
  {
    question: "Who owes you?",
    entries: [{ report: "aging", description: "Unpaid invoices by client and how late they are." }],
  },
  {
    question: "Where did the time go?",
    entries: [
      { report: "time", description: "Hours by project, and what isn't billed yet.", module: "time" },
    ],
  },
  {
    question: "What's on the shelf?",
    entries: [
      { report: "stock", description: "What your stock was worth on a date.", module: "stock" },
    ],
  },
  {
    question: "What does your accountant need?",
    entries: [
      { report: "tax", description: "Tax charged, by rate and by state." },
      { report: "year", description: "Schedule C figures and what you paid contractors." },
      { report: "export", description: "Your records and reports for a period, in one ZIP." },
    ],
  },
]

export function ReportsPage() {
  const [params] = useSearchParams()
  const modules = useRead(modulesQuery)
  const heading = useHeadingFocus()
  const search = carried(params)
  return (
    <div className="nx-page">
      <div className="nx-head">
        <h1 ref={heading} tabIndex={-1}>
          Reports
        </h1>
      </div>
      {modules &&
        GROUPS.map(({ question, entries }) => {
          const shown = entries.filter((entry) => !entry.module || modules.includes(entry.module))
          if (!shown.length) return null
          return (
            <section key={question} className="nx-section" aria-label={question}>
              <h2>{question}</h2>
              <ul className="nx-report-list">
                {shown.map(({ report, description }) => (
                  <li key={report}>
                    <Link to={href(REPORTS[report].path) + search}>{REPORTS[report].title}</Link>
                    <span className="nx-muted">{description}</span>
                  </li>
                ))}
              </ul>
            </section>
          )
        })}
    </div>
  )
}
