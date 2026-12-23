export type StatusTone = "neutral" | "good" | "warning" | "bad"

export function StatusBadge({ label, tone = "neutral" }: { label: string; tone?: StatusTone }) {
  return (
    <span className="nx-badge" data-tone={tone}>
      {label}
    </span>
  )
}
