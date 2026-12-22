import type { ReactNode } from "react"

export type EmptyStateProps = {
  title: string
  description?: string
  action?: ReactNode
  heading?: "h1" | "h2"
}

export function EmptyState({ title, description, action, heading: Heading = "h2" }: EmptyStateProps) {
  return (
    <div className="nx-empty">
      <Heading>{title}</Heading>
      {description && <p>{description}</p>}
      {action}
    </div>
  )
}
