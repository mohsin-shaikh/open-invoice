import type { ReactNode } from "react"

type ReportTableProps = {
  label: string
  /** The last column stays in view while the others scroll. */
  pinned?: boolean
  children: ReactNode
}

/** A table that scrolls by itself on a narrow screen, and by keyboard. */
export function ReportTable({ label, pinned, children }: ReportTableProps) {
  return (
    <div className="nx-table-wrap nx-report-scroll" role="region" aria-label={label} tabIndex={0}>
      <table className="nx-report-table" data-pinned={pinned || undefined}>
        <caption className="nx-sr">{label}</caption>
        {children}
      </table>
    </div>
  )
}

export function Notes({ notes }: { notes: (string | false)[] }) {
  const shown = notes.filter((note) => note !== false)
  if (!shown.length) return null
  return (
    <ul className="nx-report-notes nx-muted">
      {shown.map((note) => (
        <li key={note}>{note}</li>
      ))}
    </ul>
  )
}
