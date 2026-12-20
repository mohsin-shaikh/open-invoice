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
const ignored = new Set(["Theme", "Show table", "Main", "Notifications"])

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

// "/invoices/3f2…" → "/invoices/:id", so the eval's page file doesn't carry ids.
export function templatePath(path: string) {
  return path.replace(/^\/(invoices|clients)\/(?!new$)[^/]+$/, "/$1/:id")
}

// Labels on the forms that Needle's tools fill in (needle/tools.ts). A test checks they match the
// real pages, so a renamed label can't silently break the tools.
export const FORM_LABELS = {
  "/invoices/new": [
    "Invoice number",
    "Currency",
    "Issue date",
    "Due date",
    "Saved client",
    "Client name",
    "Client email",
    "Client address",
    "Item 1 description",
    "Item 1 quantity",
    "Item 1 rate",
    "Add line item",
    "Discount",
    "Tax rate",
    "Notes",
    "Status",
    "Create invoice",
  ],
  "/clients/new": ["Name", "Email", "Address", "Add client"],
} as const
