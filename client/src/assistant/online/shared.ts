// What the areas' handlers share: where the plan has got to, reading their arguments, getting to a
// page, and checking that a module is on.

import type { ModuleId } from "../../db/repos/settings.ts"
import type { Cursor } from "../needle/tools.ts"
import type { PageContext } from "../page.ts"
import type { Live, PlanStep, Resolved, StepArg } from "../plan.ts"

// The on-device mapping's cursor, with what else an online plan has to remember.
export type OnlineCursor = Cursor & {
  today: Date
  // An invoice has been asked for, so another call for one makes another.
  askedInvoice: boolean
  // Line numbers removed so far, as they were numbered before the plan.
  removed: number[]
  // How many lines the open document has isn't known until the plan gets there.
  unknownLines: boolean
  // A client has been added or changed, so the open one may not be the one meant next.
  changedClient: boolean
}

export type Handler = (args: Record<string, unknown>, cursor: OnlineCursor) => PlanStep[]
export type Handlers = Record<string, Handler>

const documentForm = /^\/(quotes|credit-notes|sales-receipts|purchase-orders)\/(new|[^/]+\/edit)$/

export function beginCursor(cursor: Cursor, page: PageContext, today: Date): OnlineCursor {
  // Every kind of document has the invoice's editor, so the tools that fill it work on each.
  if (documentForm.test(page.path)) cursor.path = "/invoices/:id/edit"
  return Object.assign(cursor, {
    today,
    askedInvoice: false,
    removed: [],
    unknownLines: false,
    changedClient: false,
  })
}

export const press = (ref: string, args?: StepArg[]): PlanStep =>
  args ? { ref, action: "press", args, exact: true } : { ref, action: "press", exact: true }
export const set = (ref: string, value: StepArg): PlanStep => ({ ref, action: "setValue", args: [value] })

/** Chooses in a picker too long to be all on the page: it's searched first. */
export const pick = (ref: string, search: string, value = search): PlanStep[] => [
  { ref, action: "setOpen", args: [true] },
  { ref, action: "setQuery", args: [search] },
  set(ref, value),
  { ref, action: "setOpen", args: [false] },
]

/** A yes or no, or nothing when it wasn't said. */
export const flag = (value: unknown) =>
  value === true || value === "true" ? true : value === false || value === "false" ? false : undefined

/** A date that exists, as YYYY-MM-DD. */
export function isDay(value: string) {
  const date = new Date(`${value}T00:00:00Z`)
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value)
}

export const entry = (live: Live, label: string) => live.entries().find((found) => found.label === label)
export const has = (live: Live, label: string) => entry(live, label) !== undefined

// What the open page says of itself.
export const heading = () => document.querySelector("main h1")?.textContent?.trim() ?? ""
export const status = () => document.querySelector("main .nx-title > :not(h1)")?.textContent?.trim()
export const dialog = () => document.querySelector<HTMLElement>('[role="alertdialog"], [role="dialog"]')

/** A step that only says what to do when the plan gets to it. `label` is what the person sees. */
export const later = (
  label: string,
  resolve: (live: Live) => Promise<Resolved>,
  { destroys, checks }: { destroys?: boolean; checks?: boolean } = {},
): PlanStep => ({ ref: label, action: "open", resolve, ...(destroys ? { destroys } : {}), ...(checks ? { checks } : {}) })

const draftEditor = /^\/(invoices|quotes|credit-notes|sales-receipts|purchase-orders)\/(new|[^/]+\/edit)$/
/** The editor's way out, which reads "Cancel" while there's nothing to keep. */
const editorExit = () =>
  [...document.querySelectorAll<HTMLAnchorElement>(".nx-editor-page .nx-head-actions a")].find((link) =>
    /^(Done|Cancel)$/.test(link.textContent!.trim()),
  )

/** Once the draft is saved, "Done" leads to its own page; before that, to the list. */
function leadsToDocument(live: Live) {
  const link = editorExit()
  const kind = live.path().split("/")[1]
  return link?.textContent?.trim() === "Done" && new RegExp(`/${kind}/(?!new$)[^/?]+$`).test(link.getAttribute("href")!)
}

/** Presses "Done" once it leads to the document, and waits to be there. */
async function leave(live: Live) {
  await live.wait(() => leadsToDocument(live), 5_000)
  const saved = leadsToDocument(live)
  if (!(await live.act([{ ref: "Done", action: "press" }]))) return false
  await live.wait(() => !draftEditor.test(live.path()) && (!saved || heading() !== ""))
  return true
}

/**
 * The same "Done" step, for the online model: it waits for the save first, so the document is what's
 * open afterwards. The step reads as it did to whoever only looks at its words.
 */
export const leaveEditor = (step: PlanStep): PlanStep => ({
  ...step,
  async resolve(live) {
    if (!(await live.wait(() => Boolean(editorExit())))) return [{ ...step, resolve: undefined }]
    return (await leave(live)) ? [] : { problem: "I couldn't close the draft." }
  },
})

/** Waits for the editor a button leads to. */
export const toEditor = later("Draft", async (live) => {
  await live.wait(() => draftEditor.test(live.path()) && Boolean(editorExit()))
  return []
})

/** Ends a plan that leaves a draft in its editor by going to the draft's own page. */
export const showDraft = later("Done", async (live) => {
  if (!draftEditor.test(live.path()) || !editorExit()) return []
  // A new credit note isn't saved until it's touched. Asking to issue it saves it, and the question
  // is then put away unanswered.
  if (live.path() === "/credit-notes/new" && !leadsToDocument(live)) {
    document.getElementById("nx-issue-button")?.click()
    const away = () =>
      [...(dialog()?.querySelectorAll("button") ?? [])].find((button) => /^(Not yet|Close)$/.test(button.textContent!.trim()))
    if (await live.wait(() => Boolean(away()))) away()!.click()
    await live.wait(() => !dialog())
  }
  await live.wait(() => leadsToDocument(live), 5_000)
  // Unsaved, it stays open for the person.
  if (leadsToDocument(live)) await leave(live)
  return []
})

export const textArg = (args: Record<string, unknown>, key: string) => {
  const raw = args[key]
  const text = typeof raw === "string" || typeof raw === "number" ? String(raw).trim() : ""
  return text || undefined
}

export const numberArg = (args: Record<string, unknown>, key: string) => {
  const text = textArg(args, key)
  return text !== undefined && Number.isFinite(Number(text)) ? Number(text) : undefined
}

/** Runs a command by its name in the command menu, which works from every page. */
export const command = (label: string): PlanStep[] => [
  { ref: "Commands", action: "setOpen", args: [true] },
  { ref: "Search commands", action: "run", args: [label] },
]

const modules: Record<ModuleId, string> = {
  quotes: "Quotes",
  recurring: "Recurring",
  time: "Time",
  expenses: "Expenses",
  stock: "Stock",
}

// The command menu's "Go to" lists a module's page only while it's on, whatever the screen's width.
async function isOn(live: Live, module: ModuleId) {
  if (!(await live.act([{ ref: "Commands", action: "setOpen", args: [true] }]))) return false
  const items = () => live.entries().find((entry) => entry.label === "Search commands")?.items
  await live.wait(() => Boolean(items()?.length))
  const on = items()?.some((item) => item.value === `go:${module}`) ?? false
  // Open, the dialog goes by another name.
  await live.act([{ ref: "Command menu", action: "setOpen", args: [false] }])
  await live.wait(() => !items()?.length)
  return on
}

/** Why the plan can't go on when none of these modules is on, or nothing. */
export async function moduleOff(live: Live, ...needed: ModuleId[]) {
  for (const module of needed) if (await isOn(live, module)) return undefined
  const names = needed.map((module) => modules[module]).join(" or ")
  return {
    problem: `${names} is switched off. Switch it on in Settings → Modules, then ask again.`,
    said: true,
  }
}

/** The steps, once one of the modules is known to be on. */
export const whenOn = (label: string, needed: ModuleId[], steps: PlanStep[]): PlanStep =>
  later(label, async (live) => (await moduleOff(live, ...needed)) ?? steps)

/** A link of the page's own section tabs: the bridge offers nothing on those, so it's clicked. */
export const follow = (label: string, path: string): PlanStep =>
  later(label, async (live) => {
    const link = () => document.querySelector<HTMLAnchorElement>(`nav a[href="${path}"]`)
    if (!(await live.wait(() => Boolean(link())))) return { problem: `I couldn't find the way to ${label}.` }
    link()!.click()
    if (!(await live.wait(() => live.path() === path))) return { problem: `I couldn't open ${label}.` }
    return []
  })
