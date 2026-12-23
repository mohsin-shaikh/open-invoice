import type { ReactNode } from "react"
import { useHeadingFocus } from "./useHeadingFocus"

export type EmptyStateProps = {
  title: string
  description?: string
  action?: ReactNode
  heading?: "h1" | "h2"
}

export function EmptyState({ title, description, action, heading = "h2" }: EmptyStateProps) {
  const ref = useHeadingFocus()
  return (
    <div className="nx-empty">
      {heading === "h1" ? (
        <h1 ref={ref} tabIndex={-1}>
          {title}
        </h1>
      ) : (
        <h2>{title}</h2>
      )}
      {description && <p>{description}</p>}
      {action}
    </div>
  )
}
