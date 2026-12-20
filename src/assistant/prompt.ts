// What the model reads: a fixed system line, the labels on the open page, a few examples, the command.
// Pure code, shared with the Node eval script.

import { isoDay } from "./plan.ts"

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string }

export type PageContext = {
  // The route, like "/invoices/new".
  path: string
  // "Label: action, action" for each component a step can use. No values, rows or notes:
  // those hold text people wrote, which could try to steer the model.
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
    // The prompt teaches two actions; the rest only confuse a small model.
    const useful = actions.filter((action) => action === "press" || action === "setValue")
    if (!useful.length) continue
    labels.push(`${label}: ${useful.join(", ")}`)
  }
  return { path: templatePath(path), labels }
}

// "/invoices/3f2…" → "/invoices/:id", so the prompt (and the eval's page file) doesn't carry ids.
export function templatePath(path: string) {
  return path.replace(/^\/(invoices|clients)\/(?!new$)[^/]+$/, "/$1/:id")
}

const pageNames: Record<string, string> = {
  "/": "Dashboard",
  "/invoices": "Invoices",
  "/invoices/new": "New invoice",
  "/invoices/:id": "Edit invoice",
  "/clients": "Clients",
  "/clients/new": "New client",
  "/clients/:id": "Edit client",
}

// Labels on pages a plan can reach in one command. A test checks they match the real pages.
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
    "Create invoice",
  ],
  "/clients/new": ["Name", "Email", "Address", "Add client"],
} as const

const system = `You run an invoice app for the person. Reply with ONE JSON object and nothing else.
To act: {"steps":[{"ref":"<label>","action":"<action>","args":[<value>]}]}
To answer without acting: {"say":"<one short sentence>"}
Rules:
- "ref" is a label from the lists below, written exactly. Actions: press, setValue.
- Go to a page by pressing Dashboard, Invoices or Clients.
- New invoice form: ${FORM_LABELS["/invoices/new"].join(", ")}. Item 2 fields appear after "Add line item".
- New client form: ${FORM_LABELS["/clients/new"].join(", ")}.
- On an invoice's own page, press "Save changes" after changing it.
- Tax rate is a fraction: 18% is 0.18. Currency is a code like USD, EUR or INR.
- A date some days from today is {"inDays":N}.
- Invoices have no paid or sent status. Say so if asked.
- Questions that aren't about invoices or clients get a "say".`

// Short worked examples. None of them is one of the eval's commands.
const examples: { page: PageContext; command: string; reply: string }[] = [
  {
    page: {
      path: "/invoices/new",
      labels: ["Client email: setValue", "Notes: setValue", "Create invoice: press"],
    },
    command: "client email is ap@globex.com, note: thanks for your business",
    reply:
      '{"steps":[{"ref":"Client email","action":"setValue","args":["ap@globex.com"]},{"ref":"Notes","action":"setValue","args":["thanks for your business"]}]}',
  },
  {
    page: { path: "/", labels: ["New invoice: press", "New client: press"] },
    command: "invoice Globex for 2 hours of support at 90, due in 7 days",
    reply:
      '{"steps":[{"ref":"New invoice","action":"press"},{"ref":"Client name","action":"setValue","args":["Globex"]},{"ref":"Item 1 description","action":"setValue","args":["support"]},{"ref":"Item 1 quantity","action":"setValue","args":[2]},{"ref":"Item 1 rate","action":"setValue","args":[90]},{"ref":"Due date","action":"setValue","args":[{"inDays":7}]},{"ref":"Create invoice","action":"press"}]}',
  },
  {
    page: { path: "/invoices", labels: ["New invoice: press", "Edit INV-0002: press"] },
    command: "email INV-0002 to the client",
    reply: '{"say":"I can\'t send email from the app yet."}',
  },
]

function describePage(page: PageContext) {
  const name = pageNames[page.path] ?? page.path
  return `Page: ${name}\nOn this page:\n${page.labels.map((label) => `- ${label}`).join("\n")}`
}

const userTurn = (page: PageContext, command: string) =>
  `${describePage(page)}\nCommand: ${command}`

export function buildMessages(command: string, page: PageContext, today: Date): ChatMessage[] {
  return [
    { role: "system", content: `${system}\nToday is ${isoDay(today)}.` },
    ...examples.flatMap(({ page, command, reply }): ChatMessage[] => [
      { role: "user", content: userTurn(page, command) },
      { role: "assistant", content: reply },
    ]),
    { role: "user", content: userTurn(page, command.trim()) },
  ]
}

// Every label a step may name without a repair turn: the page, the forms, the nav, and row buttons.
export function knownRef(ref: string, page: PageContext) {
  const wanted = ref.trim().toLowerCase()
  const labels = [
    ...page.labels.map((line) => line.slice(0, line.lastIndexOf(":"))),
    ...Object.values(FORM_LABELS).flat(),
    "Dashboard",
    "Invoices",
    "Clients",
    "New invoice",
    "New client",
    "Save changes",
    "Cancel",
  ].map((label) => label.toLowerCase())
  return (
    labels.includes(wanted) ||
    /^(edit|open|delete) inv-\d+$/.test(wanted) ||
    /^item \d+ (description|quantity|rate)$/.test(wanted) ||
    /^remove item \d+$/.test(wanted)
  )
}
