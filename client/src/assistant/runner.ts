// One command, start to finish: the model plans, our code checks the plan and runs it on the agent
// bridge. The model never touches the page, so the bridge's own allow() and approval dialog still
// guard deletes and discards.

import {
  findTax,
  isSay,
  normalisePlan,
  segments,
  type Live,
  type LiveEntry,
  type Plan,
  type PlanStep,
  type ReadResult,
} from "./plan.ts"
import { pageFromSnapshot, type PageContext } from "./page.ts"
import type { HostedCause } from "./hosted.ts"

export type ActResult = {
  ok?: boolean
  error?: { step: number; message: string }
  steps?: unknown[]
}

export type Bridge = {
  act(input: { steps: PlanStep[] }, options?: { signal?: AbortSignal }): Promise<ActResult>
  snapshot(): readonly unknown[]
}

export type RunEvent =
  | { kind: "thinking"; by?: "online" | "device" }
  | { kind: "plan"; plan: Plan }
  | { kind: "running"; steps: PlanStep[] }

// Which model planned a command; "none" is a command that only asks for a page.
export type PlannedWith = {
  model: "online" | "device" | "none"
  provider?: string
  // Why the on-device model took over from the online one.
  fallback?: HostedCause
}

// Turns a command and the open page into a checked plan (choose.ts picks who does).
export type Planner = (
  command: string,
  page: PageContext,
  options: { today: Date; signal?: AbortSignal; onEvent: (event: RunEvent) => void; lastClient?: string },
) => Promise<{
  read: ReadResult
  replies: string[]
  generateMs: number[]
  calls?: { name: string; arguments: Record<string, unknown> }[]
  by?: PlannedWith
}>

export type RunResult = {
  status: "done" | "said" | "failed"
  // What the person sees: the model's answer, or what went wrong.
  message: string
  plan?: Plan
  done: PlanStep[]
  // Why the model's reply couldn't be used, when it couldn't.
  reason?: string
  // Every raw model reply, for debugging and the eval.
  replies: string[]
  generateMs: number[]
  by?: PlannedWith
}

type Options = {
  bridge: Bridge
  planner: Planner
  today?: Date
  path?: () => string
  signal?: AbortSignal
  onEvent?: (event: RunEvent) => void
  // The client the conversation was last about, for "update the email to …".
  lastClient?: string
}

const currentPath = () => window.location.pathname

function readPage(bridge: Bridge, path: () => string): PageContext {
  return pageFromSnapshot(path(), bridge.snapshot())
}

// Whether a step's ref names something on the page now (the bridge matches whole words too).
function onPage(ref: string, page: PageContext) {
  // "Line 2 > Name" needs its line to be there, as well as a field with the label.
  const [label, section] = ref.split(" > ").reverse()
  const line = /^Line \d+$/.exec(section ?? "")?.[0]
  if (line && !page.labels.some((entry) => entry.startsWith(`Remove ${line.toLowerCase()}:`))) return false
  return named(label, page)
}

function named(ref: string, page: PageContext) {
  const words = ref.toLowerCase().split(/\s+/)
  return page.labels.some((line) => {
    const label = line.slice(0, line.lastIndexOf(":")).toLowerCase()
    const labelWords = label.split(/\s+/)
    return label === ref.toLowerCase() || words.every((word) => labelWords.includes(word))
  })
}

// After a press, waits until the next step's component is on the page (a new route rendering,
// or an "Add line item" row appearing). Gives up after `timeout` and lets act report the problem.
export async function waitForStep(
  bridge: Bridge,
  path: () => string,
  next: PlanStep | undefined,
  timeout = 5_000,
) {
  // A resolved step waits for what it needs itself.
  if (!next || next.resolve) return
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (onPage(next.ref, readPage(bridge, path))) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

// The most steps that run, however many the resolved ones turn into.
const MOST_STEPS = 60

function live(bridge: Bridge, path: () => string, signal?: AbortSignal): Live {
  return {
    path,
    entries: () =>
      (bridge.snapshot() as (LiveEntry & { offPage?: unknown })[]).filter((entry) => !entry.offPage),
    act: async (steps) => Boolean((await bridge.act({ steps }, { signal })).ok),
    async wait(test, timeout = 3_000) {
      const started = Date.now()
      while (!test()) {
        signal?.throwIfAborted()
        if (Date.now() - started >= timeout) return false
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      return true
    },
  }
}

// What the bridge takes: the rest of a step is for the runner.
const bare = ({ ref, action, args }: PlanStep): PlanStep => (args ? { ref, action, args } : { ref, action })

// The bridge matches words, so "Copy" would also name "Download a copy". An exact step is pressed by
// the ref of the one control whose label is all of it.
function pinned(step: PlanStep, bridge: Bridge): PlanStep {
  if (!step.exact) return bare(step)
  type Control = Entry & { component?: unknown; buttons?: string[] }
  const all = (bridge.snapshot() as Control[]).filter((entry) => entry.label === step.ref && !entry.offPage)
  // A dialog often goes by its button's name. It's the one meant when the button is said again.
  const asks = all.filter((entry) => entry.buttons?.includes(String(step.args?.[0])))
  const [found, another] = asks.length ? asks : all.filter((entry) => !String(entry.component).includes("dialog"))
  return !another && typeof found?.ref === "string" ? { ...bare(step), ref: found.ref } : bare(step)
}

// Steps that only move around or narrow a list, so stopping after them has changed nothing.
const onlyLooks = (step: PlanStep) =>
  /^(Commands|Search |Filter )/.test(step.ref) ||
  step.action === "open" ||
  (/^Actions for /.test(step.ref) && step.args?.[0] === "Open")

// What an online plan has done to the books, for saying so when it stops. Filling a form changes
// nothing; a save, a record action or an issue does. A document's editor saves as it's typed in, so
// there filling counts too.
const EDITOR = /^\/(invoices|quotes|credit-notes|sales-receipts|purchase-orders)\/(new|[^/]+\/edit)$/
// Presses that only open a form or a question, or leave a page.
const OPENERS =
  /(…$|^(New |Add (line|contact|exemption|rate|shipping)$|Edit$|Cancel$|Close$|Export CSV$|Print \/ Save PDF$|Credit note$|Make recurring$|Apply$|(Apply|Refund) .+ from |Refund$|Reverse payment of ))/

/** Whether a press saves something by itself. */
function saves(step: PlanStep, path: string) {
  if (step.action !== "press" || onlyLooks(step)) return false
  if (EDITOR.test(path)) return !/^(Cancel|Close)$/.test(step.ref)
  const [arg] = step.args ?? []
  if (arg !== undefined) {
    // "Void…" and the like only ask.
    if (/^Actions for /.test(step.ref)) return !/^Edit$|…$/.test(String(arg))
    // A menu's choice of credit opens the dialog, and a dialog's way out closes it.
    return !/^(Close|Cancel|Keep it)$| from /.test(String(arg))
  }
  // On a client's page it's the way to the form.
  if (step.ref === "Record payment" && /^\/clients\//.test(path)) return false
  return !OPENERS.test(step.ref)
}

const fills = (step: PlanStep, path: string) =>
  (step.action === "setValue" || step.action === "setChecked") &&
  !/^(Search |Filter )/.test(step.ref) &&
  !/^\/reports(\/|$)|\/statement$/.test(path)

type Books = {
  changed: boolean
  // Pressed something that saves, and nothing has said it didn't.
  pressed: boolean
  // Fields filled in and not saved since.
  filled: string[]
}

function note(books: Books, step: PlanStep, path: string) {
  if (saves(step, path)) books.pressed = true
  else if (fills(step, path)) {
    if (EDITOR.test(path)) books.changed = true
    else books.filled.push(step.ref)
  }
}

/** The press before this did save. */
function settle(books: Books) {
  if (!books.pressed) return
  books.changed = true
  books.pressed = false
  books.filled = []
}

type Executed =
  | { ok: true; done: PlanStep[]; row: string }
  | { ok: false; done: PlanStep[]; error: string; said?: boolean; plain?: boolean; books: Books }

// Runs a checked plan's steps, one press at a time, waiting for each new page in between.
export async function executePlan(
  steps: PlanStep[],
  { bridge, path = currentPath, signal }: Pick<Options, "bridge" | "path" | "signal">,
): Promise<Executed> {
  const done: PlanStep[] = []
  let row = ""
  const books: Books = { changed: false, pressed: false, filled: [] }
  const parts = segments(steps)
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index]
    const [first] = part
    if (done.length > MOST_STEPS) return { ok: false, done, error: "That's too much for one go.", books }
    if (first.resolve) {
      const found = await first.resolve(live(bridge, path, signal))
      if (!Array.isArray(found)) {
        // The check of a save says the save didn't happen.
        if (first.checks) books.pressed = false
        const error = done.every(onlyLooks) ? found.problem : `I did part of it, then stopped. ${found.problem}`
        return { ok: false, done, error, said: found.said, plain: true, books }
      }
      if (first.checks) settle(books)
      // A step that was only a check or a link to follow is done now.
      if (!found.length) done.push(bare(first))
      parts.splice(index, 1, ...segments(found))
      index--
      continue
    }
    const ready = withTaxes(part.map((step) => firstNew(step, bridge)), bridge)
    if ("problem" in ready) return { ok: false, done, error: ready.problem, books }
    row = rowText(first.ref, bridge) || row
    // A step may go by a control's own ref, which says nothing: what it's called is read now.
    const at = path()
    const controls = bridge.snapshot() as Entry[]
    const called = (step: PlanStep) => {
      const label = controls.find((entry) => entry.ref === step.ref)?.label
      return typeof label === "string" ? { ...step, ref: label } : step
    }
    const said = ready.steps.map(called)
    const result = await bridge.act({ steps: ready.steps.map((step) => pinned(step, bridge)) }, { signal })
    const ran = part.map((step) => (step.of ? { ...bare(step), of: step.of } : bare(step)))
    if (!result.ok) {
      const failed = result.error?.step ?? 0
      done.push(...ran.slice(0, failed))
      settle(books)
      for (const step of said.slice(0, failed)) note(books, step, at)
      return { ok: false, done, error: result.error?.message ?? "The step failed.", books }
    }
    done.push(...ran)
    settle(books)
    for (const step of said) note(books, step, at)
    await waitForStep(bridge, path, parts[index + 1]?.[0])
  }
  return { ok: true, done, row }
}

type Entry = {
  ref?: unknown
  label?: unknown
  section?: unknown
  offPage?: unknown
  row?: unknown
  items?: { value: string; label: string }[]
}

// An empty list has its "New invoice" button twice: at the top and in the middle. Either will do.
function firstNew(step: PlanStep, bridge: Bridge): PlanStep {
  if (step.action !== "press" || !/^New (invoice|client)$/.test(step.ref)) return step
  const [first, second] = (bridge.snapshot() as Entry[]).filter((entry) => entry.label === step.ref && !entry.offPage)
  return second && typeof first.ref === "string" ? { ...step, ref: first.ref } : step
}

// Swaps each tax the person named for its option on the page.
function withTaxes(part: PlanStep[], bridge: Bridge): { steps: PlanStep[] } | { problem: string } {
  const steps: PlanStep[] = []
  for (const step of part) {
    const [arg] = step.args ?? []
    if (arg === null || typeof arg !== "object" || !("tax" in arg)) {
      steps.push(step)
      continue
    }
    // Every line offers the same taxes.
    const field = (bridge.snapshot() as Entry[]).find((entry) => entry.label === "Tax" && !entry.offPage)
    const found = findTax(arg.tax, field?.items ?? [])
    if ("problem" in found) return found
    steps.push({ ...step, args: [found.value] })
  }
  return { steps }
}

/** What a list says about the row a menu belongs to. */
function rowText(ref: string, bridge: Bridge) {
  const entry = (bridge.snapshot() as Entry[]).find((found) => found.label === ref && !found.offPage)
  return typeof entry?.row === "string" ? entry.row : ""
}

const openDialogs = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')]
const pause = () => new Promise((resolve) => setTimeout(resolve, 50))

// A dialog left over a stopped plan shuts the person out of everything behind it, the assistant too.
// Closes those that weren't open before, by the button that does nothing. True if there was one.
async function closeDialogs(before: Set<HTMLElement>) {
  // One that was just asked for may not be drawn yet.
  await pause()
  let closed = false
  for (let tries = 0; tries < 4; tries++) {
    const dialog = openDialogs().filter((found) => !before.has(found)).at(-1)
    if (!dialog) break
    closed = true
    const button = [...dialog.querySelectorAll("button")].find((found) =>
      /^(Cancel|Keep it|Close|Not yet|Stay|Don't allow)$/.test(found.textContent!.trim()),
    )
    if (button) button.click()
    else (document.activeElement ?? dialog).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
    for (let waited = 0; waited < 20 && dialog.isConnected; waited++) await pause()
  }
  return closed
}

export async function runCommand(
  command: string,
  { bridge, planner, today = new Date(), path = currentPath, signal, onEvent = () => {}, lastClient }: Options,
): Promise<RunResult> {
  const page = readPage(bridge, path)
  const { read, replies, generateMs, calls, by } = await planner(command, page, { today, signal, onEvent, lastClient })
  if (!read.ok) {
    return {
      status: "failed",
      message: "I couldn't work out how to do that. Try saying it another way.",
      reason: read.reason,
      done: [],
      replies,
      generateMs,
      by,
    }
  }

  const plan = normalisePlan(read.plan, today)
  onEvent({ kind: "plan", plan })
  if (isSay(plan)) return { status: "said", message: plan.say, plan, done: [], replies, generateMs, by }

  onEvent({ kind: "running", steps: plan.steps })
  // Only an online plan is tidied up after: the on-device model's runs are as they were.
  const before = by?.model === "online" ? new Set(openDialogs()) : undefined
  let result: Executed
  try {
    result = await executePlan(plan.steps, { bridge, path, signal })
  } catch (error) {
    // Stop was pressed, or something broke.
    if (before) await closeDialogs(before)
    throw error
  }
  if (before && !result.ok) {
    // What was typed into a dialog went with it.
    if (await closeDialogs(before)) result.books.filled = []
  }
  if (result.ok) {
    const found = calls?.some((call) => call.name === "find_invoice")
    return {
      status: found ? "said" : "done",
      message: found ? invoiceSummary(result.row) : "Done.",
      plan,
      done: result.done,
      replies,
      generateMs,
      by,
    }
  }
  // The on-device model's messages count steps; the online one's say what happened to the books.
  const message =
    by?.model === "online"
      ? outcome(result, bridge, path)
      : result.plain
        ? result.error
        : failure(result.done, result.error)
  return { status: result.said ? "said" : "failed", message, plan, done: result.done, replies, generateMs, by }
}

// A row of the invoice list: number, client, issued, due, status, total, balance.
function invoiceSummary(row: string) {
  const date = String.raw`[A-Z][a-z]{2} \d{1,2}, \d{4}`
  const match = new RegExp(`^(\\S+) (.+) (?:${date}|–) (${date}|–) (\\D+?) (\\S+) Balance: (\\S+)$`).exec(row)
  if (!match) return row ? `I opened the invoice: ${row}` : "I opened the invoice."
  const [, number, client, due, status, total, balance] = match
  const when = due === "–" ? "" : `, due ${due}`
  return `${number} for ${client} is ${status.toLowerCase()}${when}. The total is ${total}, and ${balance} is owed.`
}

function outcome(
  { books, done, error, plain }: Extract<Executed, { ok: false }>,
  bridge: Bridge,
  path: () => string,
) {
  const why = error.replace(/^I did part of it, then stopped\. /, "").split("\n")[0]
  const changed = books.changed || books.pressed
  // What the app says when the person turns down its question.
  const refused = /The person said no to "(.*)"/.exec(why)?.[1]
  if (refused && changed) return `I did part of it. You didn't allow the last step: ${refused}.`
  if (changed) {
    return plain ? `I did part of it, then stopped. ${why}` : failure(done, why)
  }
  const page = readPage(bridge, path)
  // Still on the page: the form was left open with what was put in it.
  const waiting = books.filled.some((ref) => named(ref.split(" > ").at(-1)!, page))
  if (refused)
    return `You didn't allow it, so nothing was changed.${waiting ? " The filled form is still open." : ""}`
  if (!waiting) return plain ? why : `Nothing was changed. ${why}`
  // Some forms already say it wasn't saved, so that's not said twice.
  return /^It (couldn't be|wasn't) saved/.test(why)
    ? `I filled in the form, but ${why[0].toLowerCase()}${why.slice(1)}`
    : `I filled in the form but couldn't save it: ${why}`
}

function failure(done: PlanStep[], error: string) {
  const did = done.length
    ? `I did ${done.length} step${done.length === 1 ? "" : "s"}, then stopped.`
    : "Nothing was changed."
  return `${did} ${error.split("\n")[0]}`
}
