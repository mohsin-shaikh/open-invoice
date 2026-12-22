import type { StatusTone } from "./StatusBadge"

/** Every value of the `document_states` view. */
export const documentStates = {
  draft: { label: "Draft", tone: "neutral" },
  void: { label: "Void", tone: "neutral" },
  sent: { label: "Sent", tone: "neutral" },
  partly_paid: { label: "Partly paid", tone: "warning" },
  paid: { label: "Paid", tone: "good" },
  overdue: { label: "Overdue", tone: "bad" },
  credited: { label: "Credited", tone: "good" },
  accepted: { label: "Accepted", tone: "good" },
  declined: { label: "Declined", tone: "bad" },
  expired: { label: "Expired", tone: "warning" },
  invoiced: { label: "Invoiced", tone: "good" },
  open: { label: "Open", tone: "neutral" },
  applied: { label: "Applied", tone: "good" },
  refunded: { label: "Refunded", tone: "warning" },
  ordered: { label: "Ordered", tone: "neutral" },
  partly_received: { label: "Partly received", tone: "warning" },
  received: { label: "Received", tone: "good" },
  closed: { label: "Closed", tone: "neutral" },
} satisfies Record<string, { label: string; tone: StatusTone }>

/** Every state of a schedule. */
export const scheduleStates = {
  active: { label: "Active", tone: "good" },
  paused: { label: "Paused", tone: "warning" },
  ended: { label: "Ended", tone: "neutral" },
  archived: { label: "Archived", tone: "neutral" },
} satisfies Record<string, { label: string; tone: StatusTone }>

export type DocumentState = keyof typeof documentStates

export function documentState(state: string): { label: string; tone: StatusTone } {
  return documentStates[state as DocumentState] ?? { label: state, tone: "neutral" }
}
