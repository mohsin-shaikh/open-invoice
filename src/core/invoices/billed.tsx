import {
  Collapsible,
  CollapsiblePanel,
  CollapsibleTrigger,
} from "@ui-sdk/react/collapsible"
import { Link } from "react-router"
import { billedWorkQuery, type WorkIds } from "../../db/repos/billing"
import type { DocumentDetails } from "../../db/repos/documents"
import { expensesQuery } from "../../db/repos/expenses"
import { partyQuery } from "../../db/repos/parties"
import { modulesQuery } from "../../db/repos/settings"
import { formatDuration, timeQuery } from "../../db/repos/time"
import { href } from "../modules"
import { Money } from "../Money"
import { formatDate, useRead } from "../read"
import { countsText } from "./billedText"

export function BilledNote({ work }: { work: WorkIds }) {
  const counts = useRead(billedWorkQuery(work))
  return counts ? <>Bills {countsText(counts) || "work that's gone"}</> : null
}

/** In place of the client and currency choices, which the billed work settles. */
export function BilledFacts({ partyId, currency }: { partyId: string; currency: string }) {
  const party = useRead(partyQuery(partyId))
  if (!party) return null
  return (
    <>
      <dl className="nx-issue-facts">
        <div>
          <dt>Client</dt>
          <dd>{party.name}</dd>
        </div>
        <div>
          <dt>Currency</dt>
          <dd>{currency}</dd>
        </div>
      </dl>
      <p className="nx-muted">
        Set by the work this invoice bills. Remove those lines to change them.
      </p>
    </>
  )
}

function Work({ document }: { document: DocumentDetails }) {
  const partyId = document.party_id!
  const time = useRead(timeQuery({ partyId }))
  const expenses = useRead(expensesQuery({ partyId }))
  const modules = useRead(modulesQuery)
  if (!time || !expenses || !modules) return null
  const numbered = document.lines.filter((line) => line.kind !== "shipping")

  return (
    <section className="nx-billed" aria-labelledby="nx-billed-title">
      <h2 id="nx-billed-title">Billed work</h2>
      {document.lines.map((line) => {
        if (!line.billed) return null
        const ids = new Set([...line.billed.time, ...line.billed.expenses])
        const entries = time
          .filter((entry) => ids.has(entry.id))
          .sort((a, b) => a.entry_date.localeCompare(b.entry_date))
        const spent = expenses
          .filter((expense) => ids.has(expense.id))
          .sort((a, b) => a.expense_date.localeCompare(b.expense_date))
        const counts = {
          time: entries.length,
          minutes: entries.reduce((sum, entry) => sum + entry.minutes, 0),
          expenses: spent.length,
        }
        const name = `Line ${numbered.indexOf(line) + 1}`
        return (
          <Collapsible key={line.id}>
            <CollapsibleTrigger>
              <span>
                {name} · {line.name}
                <span className="nx-muted nx-billed-counts">{countsText(counts)}</span>
              </span>
            </CollapsibleTrigger>
            <CollapsiblePanel>
              <ul>
                {entries.map((entry) => {
                  const date = formatDate(entry.entry_date)
                  return (
                    <li key={entry.id}>
                      {modules.includes("time") ? (
                        <Link to={href(`time/projects/${entry.project_id}`)}>{date}</Link>
                      ) : (
                        date
                      )}{" "}
                      · {formatDuration(entry.minutes)}
                      {entry.description && ` · ${entry.description}`}
                    </li>
                  )
                })}
                {spent.map((expense) => {
                  const date = formatDate(expense.expense_date)
                  return (
                    <li key={expense.id}>
                      {modules.includes("expenses") ? (
                        <Link to={href(`expenses/${expense.id}`)}>{date}</Link>
                      ) : (
                        date
                      )}{" "}
                      · <Money amount={expense.amount} currency={expense.currency} /> ·{" "}
                      {expense.description || expense.category_name}
                    </li>
                  )
                })}
              </ul>
            </CollapsiblePanel>
          </Collapsible>
        )
      })}
    </section>
  )
}

/** The time and expenses behind each line of an invoice. */
export function BilledWork({ document }: { document: DocumentDetails }) {
  return document.lines.some((line) => line.billed) ? <Work document={document} /> : null
}
