import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu"
import {
  Pagination,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationList,
  PaginationNext,
  PaginationPrevious,
} from "@ui-sdk/react/pagination"
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Link, useSearchParams } from "react-router"
import { MoreIcon } from "../../core/icons"
import { Money } from "../../core/Money"
import { href } from "../../core/modules"
import { useRead } from "../../core/read"
import { formatDuration, type TimeListItem } from "../../db/repos/time"
import { useTimeActions } from "./actions"
import { EntryDialog } from "./EntryDialog"
import { allProjects, invoiceName, isRunning, totalMinutes } from "./shared"

const PAGE = 50

const dayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
})
const dayName = (date: string) => dayFormat.format(new Date(`${date}T00:00:00Z`))

type EntryListProps = {
  /** Every entry there is, so that one a link asks to edit is found whatever is shown. */
  all: readonly TimeListItem[]
  /** Newest first. */
  entries: readonly TimeListItem[]
  showProject?: boolean
  empty: ReactNode
  /** Changes when the filters do, to start again at the first page. */
  filterKey?: string
}

export function EntryList({ all, entries, showProject = true, empty, filterKey }: EntryListProps) {
  const [params, setParams] = useSearchParams()
  const actions = useTimeActions()
  const projects = useRead(allProjects)
  const [paging, setPaging] = useState({ page: 1, filterKey })
  const pages = Math.max(1, Math.ceil(entries.length / PAGE))
  const page = paging.filterKey === filterKey ? Math.min(paging.page, pages) : 1
  const from = (page - 1) * PAGE
  const shown = entries.slice(from, from + PAGE)

  const editing = params.get("edit")
  const edit = (id: string | null) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        if (id) next.set("edit", id)
        else next.delete("edit")
        return next
      },
      { replace: true },
    )

  const list = useRef<HTMLDivElement>(null)
  const removed = useRef<{ id: string; index: number } | null>(null)
  // Deleting removes the menu that had the focus.
  useEffect(() => {
    const last = removed.current
    if (!last || shown.some((entry) => entry.id === last.id)) return
    removed.current = null
    if (document.activeElement && document.activeElement !== document.body) return
    const buttons = list.current?.querySelectorAll<HTMLElement>("[data-entry] button")
    const next = buttons?.[Math.min(last.index, buttons.length - 1)]
    if (next) next.focus()
    else document.querySelector<HTMLElement>("h1")?.focus()
  })

  const days = [...new Set(shown.map((entry) => entry.entry_date))]
  const archived = new Set(projects?.filter((p) => p.archived_at).map((p) => p.id))

  const row = (entry: TimeListItem, index: number) => {
    const running = isRunning(entry)
    const label = `${running ? "the running timer" : formatDuration(entry.minutes)} on ${entry.project_name}, ${dayName(entry.entry_date)}`
    return (
      <li key={entry.id} data-entry={entry.id} className="nx-entry">
        <div className="nx-entry-text">
          {showProject && (
            <span>
              <Link to={href(`time/projects/${entry.project_id}`)}>{entry.project_name}</Link>{" "}
              <span className="nx-muted">{entry.party_name}</span>
            </span>
          )}
          {entry.description && <span>{entry.description}</span>}
          <span className="nx-entry-notes nx-muted">
            {!entry.is_billable && <span>Not billable</span>}
            {entry.document_id && (
              <span>
                On <Link to={href(`invoices/${entry.document_id}`)}>{invoiceName(entry)}</Link>
              </span>
            )}
            {entry.minutes > 24 * 60 && <span className="nx-time-problem">Over 24 hours</span>}
          </span>
        </div>
        <div className="nx-entry-figures">
          <strong>{running ? "Running" : formatDuration(entry.minutes)}</strong>
          {!running && entry.is_billable && entry.amount !== null && (
            <Money amount={entry.amount} currency={entry.currency} />
          )}
        </div>
        <Menu
          onAction={(action) => {
            if (action === "edit") edit(entry.id)
            else if (action === "stop") void actions.stop()
            else if (action === "start") {
              void actions.start({
                project_id: entry.project_id,
                description: entry.description,
                is_billable: entry.is_billable,
              })
            } else {
              removed.current = { id: entry.id, index }
              void actions.remove(entry.id, `Deleted ${label}`)
            }
          }}
        >
          <MenuTrigger aria-label={`Actions for ${label}`}>
            <MoreIcon />
          </MenuTrigger>
          <MenuContent>
            <MenuItem value="edit">Edit</MenuItem>
            {running && <MenuItem value="stop">Stop timer</MenuItem>}
            {!running && !archived.has(entry.project_id) && (
              <MenuItem value="start">Start timer again</MenuItem>
            )}
            {!entry.document_id && <MenuItem value="delete">Delete</MenuItem>}
          </MenuContent>
        </Menu>
      </li>
    )
  }

  return (
    <div ref={list} className="nx-days">
      {!entries.length && empty}
      {days.map((day) => (
        <section key={day} className="nx-day" aria-labelledby={`day-${day}`}>
          <div className="nx-day-head">
            <h2 id={`day-${day}`}>{dayName(day)}</h2>
            <span>
              <span className="nx-sr">Total </span>
              {formatDuration(totalMinutes(entries.filter((e) => e.entry_date === day)))}
            </span>
          </div>
          <ul>{shown.map((entry, index) => entry.entry_date === day && row(entry, index))}</ul>
        </section>
      ))}
      {pages > 1 && (
        <div className="nx-pager">
          <p className="nx-count nx-muted" aria-live="polite">
            {`${from + 1}–${Math.min(from + PAGE, entries.length)} of ${entries.length.toLocaleString("en-US")}`}
          </p>
          <Pagination
            aria-label="Time entry pages"
            total={entries.length}
            pageSize={PAGE}
            page={page}
            onPageChange={(next) => setPaging({ page: next, filterKey })}
          >
            <PaginationList>
              {({ items }) => (
                <>
                  <PaginationItem>
                    <PaginationPrevious>
                      <span className="nx-sr">Previous</span>
                    </PaginationPrevious>
                  </PaginationItem>
                  {items.map((item) => (
                    <PaginationItem key={item}>
                      {typeof item === "number" ? (
                        <PaginationLink page={item} />
                      ) : (
                        <PaginationEllipsis />
                      )}
                    </PaginationItem>
                  ))}
                  <PaginationItem>
                    <PaginationNext>
                      <span className="nx-sr">Next</span>
                    </PaginationNext>
                  </PaginationItem>
                </>
              )}
            </PaginationList>
          </Pagination>
        </div>
      )}
      <EntryDialog entry={all.find((e) => e.id === editing) ?? null} onClose={() => edit(null)} />
    </div>
  )
}
