// One command, start to finish: the model plans, our code checks the plan and runs it on the agent
// bridge. The model never touches the page, so the bridge's own allow() and approval dialog still
// guard deletes and discards.

import { isSay, normalisePlan, segments, type Plan, type PlanStep, type ReadResult } from "./plan.ts"
import { pageFromSnapshot, type PageContext } from "./page.ts"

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
  | { kind: "thinking" }
  | { kind: "plan"; plan: Plan }
  | { kind: "running"; steps: PlanStep[] }

// Turns a command and the open page into a checked plan (Needle 3 through needle/planner.ts).
export type Planner = (
  command: string,
  page: PageContext,
  options: { today: Date; signal?: AbortSignal; onEvent: (event: RunEvent) => void; lastClient?: string },
) => Promise<{
  read: ReadResult
  replies: string[]
  generateMs: number[]
  calls?: { name: string; arguments: Record<string, unknown> }[]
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
): Promise<{ ok: true; done: PlanStep[] } | { ok: false; done: PlanStep[]; error: string }> {
  const done: PlanStep[] = []
  const parts = segments(steps)
  for (const [index, part] of parts.entries()) {
    const result = await bridge.act({ steps: part }, { signal })
    if (!result.ok) {
      const failed = result.error?.step ?? 0
      done.push(...part.slice(0, failed))
      return { ok: false, done, error: result.error?.message ?? "The step failed." }
    }
    done.push(...part)
    await waitForStep(bridge, path, parts[index + 1]?.[0])
  }
  return { ok: true, done }
}

export async function runCommand(
  command: string,
  { bridge, planner, today = new Date(), path = currentPath, signal, onEvent = () => {}, lastClient }: Options,
): Promise<RunResult> {
  const page = readPage(bridge, path)
  const { read, replies, generateMs, calls } = await planner(command, page, { today, signal, onEvent, lastClient })
  if (!read.ok) {
    return {
      status: "failed",
      message: "I couldn't work out how to do that. Try saying it another way.",
      reason: read.reason,
      done: [],
      replies,
      generateMs,
    }
  }

  const plan = normalisePlan(read.plan, today)
  onEvent({ kind: "plan", plan })
  if (isSay(plan)) return { status: "said", message: plan.say, plan, done: [], replies, generateMs }

  onEvent({ kind: "running", steps: plan.steps })
  const result = await executePlan(plan.steps, { bridge, path, signal })
  if (result.ok) {
    const found = calls?.some((call) => call.name === "find_invoice")
    return {
      status: found ? "said" : "done",
      message: found ? invoiceSummary(bridge.snapshot()) : "Done.",
      plan,
      done: result.done,
      replies,
      generateMs,
    }
  }
  return { status: "failed", message: failure(result.done, result.error), plan, done: result.done, replies, generateMs }
}

function snapshotValue(snapshot: readonly unknown[], label: string) {
  const entry = snapshot.find((raw) => {
    const item = raw as { label?: unknown; offPage?: unknown }
    return item.label === label && !item.offPage
  }) as { value?: unknown } | undefined
  return entry?.value
}

function invoiceSummary(snapshot: readonly unknown[]) {
  const number = snapshotValue(snapshot, "Invoice number")
  if (typeof number !== "string" || !number) return "I opened the invoice."
  const client = snapshotValue(snapshot, "Client name")
  const status = snapshotValue(snapshot, "Status")
  const due = snapshotValue(snapshot, "Due date")
  const who = typeof client === "string" && client ? ` for ${client}` : ""
  const state = typeof status === "string" && status ? `, ${status}` : ""
  const when = typeof due === "string" && due ? `, due ${due}` : ""
  return `${number}${who} is open${state}${when}.`
}

function failure(done: PlanStep[], error: string) {
  const did = done.length
    ? `I did ${done.length} step${done.length === 1 ? "" : "s"}, then stopped.`
    : "Nothing was changed."
  return `${did} ${error.split("\n")[0]}`
}
