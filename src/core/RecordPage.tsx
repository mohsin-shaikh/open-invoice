import type { ReactNode } from "react"

export type RecordPageProps = {
  title: string
  status?: ReactNode
  actions?: ReactNode
  aside?: ReactNode
  asideLabel?: string
  children: ReactNode
}

export function RecordPage({
  title,
  status,
  actions,
  aside,
  asideLabel = "Details",
  children,
}: RecordPageProps) {
  return (
    <div className="nx-page">
      <div className="nx-head">
        <div className="nx-title">
          <h1>{title}</h1>
          {status}
        </div>
        {actions && <div className="nx-head-actions">{actions}</div>}
      </div>
      <div className="nx-record" data-aside={aside ? "" : undefined}>
        <div className="nx-document">{children}</div>
        {aside && (
          <aside className="nx-aside" aria-label={asideLabel}>
            {aside}
          </aside>
        )}
      </div>
    </div>
  )
}
