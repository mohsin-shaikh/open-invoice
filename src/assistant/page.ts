// The open page as the assistant sees it: its route and the labels of what a step can use.
// Pure code, shared with the Node eval script.

export type PageContext = {
  // The route, like "/invoices/new".
  path: string
  // "Label: action, action" for each component a step can use. No values, rows or notes:
  // the steps only need labels, and people's text has no business near a model.
  labels: string[]
}

type SnapshotEntry = { label?: unknown; actions?: unknown; offPage?: unknown; component?: unknown }

// Components that aren't part of any task.
const ignored = new Set(["Theme", "Show table", "Main", "Notifications", "Download a copy", "Close file"])

export function pageFromSnapshot(path: string, snapshot: readonly unknown[]): PageContext {
  const labels: string[] = []
  const seen = new Set<string>()
  for (const raw of snapshot) {
    const entry = raw as SnapshotEntry
    const label = typeof entry.label === "string" ? entry.label : ""
    const actions = Array.isArray(entry.actions) ? (entry.actions as string[]) : []
    if (!label || entry.offPage || actions.length === 0) continue
    if (ignored.has(label) || label.startsWith("Database file")) continue
    if (seen.has(label)) continue
    seen.add(label)
    // Steps only press and set values.
    const useful = actions.filter((action) => action === "press" || action === "setValue")
    if (!useful.length) continue
    labels.push(`${label}: ${useful.join(", ")}`)
  }
  return { path: templatePath(path), labels }
}

/** The pages the assistant's tools are for. The ones outside are on their way out. */
export const isNewApp = (path: string) => path === "/next" || path.startsWith("/next/")

// "/next/invoices/3f2…/edit" → "/next/invoices/:id/edit", so the eval's page file has no ids.
export function templatePath(path: string) {
  return path.replace(/\/$/, "").replace(/^\/next\/(invoices|clients)\/(?!new$)[^/]+/, "/next/$1/:id")
}

// Labels on the forms that Needle's tools fill in (needle/tools.ts). A test checks they match the
// real pages, so a renamed label can't silently break the tools.
export const FORM_LABELS = {
  "/next/invoices/new": [
    "Client",
    "Currency",
    "Due date",
    "Remove line 1",
    "Name",
    "Quantity",
    "Unit price",
    "Tax",
    "Add line",
    "Discount",
    "Percent or amount",
    "Notes",
  ],
  "/next/invoices/:id/edit": ["Done", "Client", "Discount", "Notes"],
  "/next/clients/new": ["Client name", "Client email", "Billing address line 1", "Save"],
} as const
