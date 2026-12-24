// One command, start to finish: the model plans, our code checks the plan and runs it on the agent
// bridge. The model never touches the page, so the bridge's own allow() and approval dialog still
// guard deletes and discards.

import { findTax, isSay, normalisePlan, segments, type Plan, type PlanStep, type ReadResult } from "./plan.ts"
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
  if (!next) return
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (onPage(next.ref, readPage(bridge, path))) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

// Runs a checked plan's steps, one press at a time, waiting for each new page in between.
export async function executePlan(
  steps: PlanStep[],
  { bridge, path = currentPath, signal }: Pick<Options, "bridge" | "path" | "signal">,
): Promise<{ ok: true; done: PlanStep[]; row: string } | { ok: false; done: PlanStep[]; error: string }> {
  const done: PlanStep[] = []
  let row = ""
  const parts = segments(steps)
  for (const [index, part] of parts.entries()) {
    const ready = withTaxes(part.map((step) => firstNew(step, bridge)), bridge)
    if ("problem" in ready) return { ok: false, done, error: ready.problem }
    row = rowText(part[0].ref, bridge) || row
    const result = await bridge.act({ steps: ready.steps }, { signal })
    if (!result.ok) {
      const failed = result.error?.step ?? 0
      done.push(...part.slice(0, failed))
      return { ok: false, done, error: result.error?.message ?? "The step failed." }
    }
    done.push(...part)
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
  const result = await executePlan(plan.steps, { bridge, path, signal })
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
  return { status: "failed", message: failure(result.done, result.error), plan, done: result.done, replies, generateMs, by }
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

function failure(done: PlanStep[], error: string) {
  const did = done.length
    ? `I did ${done.length} step${done.length === 1 ? "" : "s"}, then stopped.`
    : "Nothing was changed."
  return `${did} ${error.split("\n")[0]}`
}
