import { Button } from "@ui-sdk/react/button"
import { Link, useParams } from "react-router"
import { documentState } from "../../core/documentStates"
import { usePaper, usePreview } from "../../core/invoices/paperHooks"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { PaperSheet } from "../../core/paper"
import { formatDate, today, useRead } from "../../core/read"
import { RecordNotFound } from "../../core/RecordNotFound"
import { RecordPage } from "../../core/RecordPage"
import { StatusBadge } from "../../core/StatusBadge"
import type { DocumentDetails, DocumentDraft } from "../../db/repos/documents"
import { partyQuery } from "../../db/repos/parties"
import {
  getSchedule,
  occurrences,
  scheduleDraft,
  scheduleQuery,
  type ScheduleDetails,
} from "../../db/repos/schedules"
import type { Query } from "../../db/store"
import { failureOf, useDueState } from "./dueDrafts"
import { howOften, scheduleName, scheduleState } from "./schedule"
import { useScheduleActions } from "./useScheduleActions"

const nextInvoice = (id: string): Query<DocumentDraft | null> => ({
  key: `schedule-next:${id}`,
  areas: ["schedules", "parties", "settings"],
  daily: true,
  read: (db) => {
    const found = getSchedule(db, id)
    if (!found) return null
    try {
      return scheduleDraft(db, found, found.next_date ?? found.last_date ?? found.start_date)
    } catch (error) {
      // A schedule that can't make its draft still needs its page, which says why.
      console.error(error)
      return null
    }
  },
})

function Paper({ document }: { document: DocumentDetails }) {
  const { ready: _, ...paper } = usePaper(document)
  return <PaperSheet {...paper} />
}

function Invoice({ draft }: { draft: DocumentDraft }) {
  const preview = usePreview(draft)
  return preview ? <Paper document={preview} /> : null
}

const EXPLAINED = {
  active: "A draft is made on each date. Pausing or archiving stops that.",
  paused: "Paused, so no drafts are made. Resuming skips the dates that passed.",
  ended: "Its last date has passed. Change the end date to carry on.",
  archived: "Archived, so no drafts are made. Restoring skips the dates that passed.",
}

/** The dates to come, as resuming today would leave them if it's stopped. */
function datesToCome(schedule: ScheduleDetails) {
  const { next_date, state } = schedule
  if (!next_date) return []
  const stopped = state !== "active"
  const from = stopped && next_date < today() ? today() : next_date
  return occurrences(schedule, { from, count: 3 })
}

function Schedule({ schedule }: { schedule: ScheduleDetails }) {
  const { id, state, total, currency, invoices, terms_days, end_date, po_number } = schedule
  const actions = useScheduleActions()
  const due = useDueState()
  const draft = useRead(nextInvoice(id))
  const party = useRead(partyQuery(schedule.party_id))
  const reason = failureOf(due.failed, schedule)
  const dates = datesToCome(schedule)
  // Both decide what the page says, so it waits for them.
  if (draft === undefined || party === undefined) return null

  const facts: [string, React.ReactNode][] = [
    ["Client", <Link key="client" to={href(`clients/${schedule.party_id}`)}>{schedule.party_name}</Link>],
    ["How often", howOften(schedule)],
    ["Starts", formatDate(schedule.start_date)],
    ["Ends", end_date ? formatDate(end_date) : "Never"],
    ["Payment terms", terms_days === null ? "The client's" : `${terms_days} days`],
    ["PO number", po_number],
    ["Amount", total !== null && <Money key="total" amount={total} currency={currency} />],
  ]

  return (
    <RecordPage
      title={scheduleName(schedule)}
      status={<StatusBadge {...scheduleState(state)} />}
      actions={
        <>
          <Button render={<Link to={href(`recurring/${id}/edit`)} />}>Edit</Button>
          {(state === "active" || state === "paused") && (
            // One button for both, so it keeps the focus when it changes.
            <Button
              key="pause"
              onClick={() =>
                state === "active" ? actions.pause(schedule) : actions.resume(schedule)
              }
            >
              {state === "active" ? "Pause" : "Resume"}
            </Button>
          )}
          <Button
            key="archive"
            onClick={() =>
              state === "archived" ? actions.restore(schedule) : actions.archive(schedule)
            }
          >
            {state === "archived" ? "Restore" : "Archive"}
          </Button>
        </>
      }
      asideLabel="Schedule, dates and invoices"
      aside={
        <>
          <dl className="nx-facts">
            {facts
              .filter(([, value]) => value)
              .map(([term, value]) => (
                <div key={term}>
                  <dt>{term}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
          </dl>
          {dates.length > 0 && (
            <section className="nx-schedule-list" aria-labelledby="schedule-dates">
              <h2 id="schedule-dates">Next dates</h2>
              {state !== "active" && (
                <p className="nx-muted">
                  If {state === "paused" ? "resumed" : "restored"} today.
                </p>
              )}
              <ul>
                {dates.map((date) => (
                  <li key={date}>{formatDate(date)}</li>
                ))}
              </ul>
            </section>
          )}
          <section className="nx-schedule-list" aria-labelledby="schedule-invoices">
            <h2 id="schedule-invoices">Invoices made</h2>
            {invoices.length ? (
              <ul className="nx-money-list">
                {invoices.map((invoice) => (
                  <li key={invoice.id}>
                    <span>
                      <Link to={href(`invoices/${invoice.id}`)}>
                        {invoice.number ?? `Draft for ${formatDate(invoice.issue_date)}`}
                      </Link>{" "}
                      <StatusBadge {...documentState(invoice.state)} />
                    </span>
                    <Money amount={invoice.total} currency={invoice.currency} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="nx-muted">None yet.</p>
            )}
          </section>
        </>
      }
    >
      <p className="nx-muted nx-schedule-note">
        {party?.archived_at && state === "active"
          ? "Its client is archived, so no drafts are made until they're unarchived. Then it catches up."
          : EXPLAINED[state]}
      </p>
      {reason && (
        <section className="nx-schedule-failure" aria-labelledby="schedule-failure">
          <h2 id="schedule-failure">Its draft couldn't be created</h2>
          <p>{reason}</p>
          <Button
            onClick={(event) => {
              // This goes away if it works, so the focus moves to the heading first.
              event.currentTarget.closest(".nx-page")?.querySelector("h1")?.focus()
              due.state.retry()
            }}
          >
            Try again
          </Button>
        </section>
      )}
      {draft && <Invoice draft={draft} />}
    </RecordPage>
  )
}

export function SchedulePage() {
  const { id = "" } = useParams()
  const schedule = useRead(scheduleQuery(id))
  if (schedule === undefined) return null
  if (!schedule) {
    return <RecordNotFound title="Recurring invoice not found" list="Recurring" path="recurring" />
  }
  return <Schedule key={id} schedule={schedule} />
}
