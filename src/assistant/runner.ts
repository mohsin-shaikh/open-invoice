// One command, start to finish: prompt → model → check the plan → run it on the agent bridge.
// The model never touches the page. Our code checks its plan and runs it through window.agent,
// so the bridge's own allow() and approval dialog still guard deletes and discards.

import {
  isSay,
  normalisePlan,
  readPlan,
  segments,
  type Plan,
  type PlanStep,
  type ReadResult,
} from "./plan.ts"
import { buildMessages, knownRef, pageFromSnapshot, type ChatMessage, type PageContext } from "./prompt.ts"

export type ActResult = {
  ok?: boolean
  error?: { step: number; message: string }
  steps?: unknown[]
}

export type Bridge = {
  act(input: { steps: PlanStep[] }, options?: { signal?: AbortSignal }): Promise<ActResult>
  snapshot(): readonly unknown[]
}

export type Generate = (messages: ChatMessage[], signal?: AbortSignal) => Promise<string>

// Anything that turns a command and the page into a checked plan: a text model through
// planCommand, or Needle 3 through its function calls.
export type Planner = (
  command: string,
  page: PageContext,
  options: { today: Date; signal?: AbortSignal; onEvent: (event: RunEvent) => void },
) => Promise<{ read: ReadResult; replies: string[]; generateMs: number[] }>

export type RunEvent =
  | { kind: "thinking" }
  | { kind: "plan"; plan: Plan }
  | { kind: "running"; steps: PlanStep[] }
  | { kind: "retry"; reason: string }

export type RunResult = {
  status: "done" | "said" | "failed"
  // What the person sees: the model's answer, or what went wrong.
  message: string
  plan?: Plan
  done: PlanStep[]
  // Every raw model reply, for debugging and the eval.
  replies: string[]
  generateMs: number[]
}

type Options = {
  bridge: Bridge
  // A text model. Also gets one more turn when a step fails.
  generate?: Generate
  // Used instead of `generate` to make the plan, when given.
  planner?: Planner
  today?: Date
  path?: () => string
  signal?: AbortSignal
  onEvent?: (event: RunEvent) => void
}

const currentPath = () => window.location.pathname

function readPage(bridge: Bridge, path: () => string): PageContext {
  return pageFromSnapshot(path(), bridge.snapshot())
}

// Whether a step's ref names something on the page now (the bridge matches whole words too).
function onPage(ref: string, page: PageContext) {
  if (/^(dashboard|invoices|clients)$/i.test(ref.trim())) return true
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

// The nav bar's links (Dashboard, Invoices, Clients) aren't reachable through the bridge: its
// navigation menu has nothing to press. Until the app exposes them, the runner follows the link
// itself, through the router, so leave guards still ask about unsaved changes.
const navItems = /^(dashboard|invoices|clients)$/i

export const isNavStep = (step: PlanStep) =>
  step.action === "press" && !step.args?.length && navItems.test(step.ref.trim())

export function followNavLink(name: string): boolean {
  const links = document.querySelectorAll<HTMLAnchorElement>('nav[aria-label="Main"] a')
  const link = [...links].find((candidate) => candidate.textContent?.trim().toLowerCase() === name.trim().toLowerCase())
  link?.click()
  return Boolean(link)
}

// Runs a checked plan's steps, one press at a time, waiting for each new page in between.
export async function executePlan(
  steps: PlanStep[],
  {
    bridge,
    path = currentPath,
    signal,
    navigate = followNavLink,
  }: Pick<Options, "bridge" | "path" | "signal"> & { navigate?: (name: string) => boolean },
): Promise<{ ok: true; done: PlanStep[] } | { ok: false; done: PlanStep[]; error: string }> {
  const done: PlanStep[] = []
  const parts = segments(steps)
  for (const [index, part] of parts.entries()) {
    const last = part[part.length - 1]
    if (isNavStep(last)) {
      // A nav press always ends its segment; run what comes before it on the bridge first.
      const before = part.slice(0, -1)
      if (before.length) {
        const result = await bridge.act({ steps: before }, { signal })
        if (!result.ok) {
          done.push(...before.slice(0, result.error?.step ?? 0))
          return { ok: false, done, error: result.error?.message ?? "The step failed." }
        }
        done.push(...before)
      }
      if (!navigate(last.ref)) return { ok: false, done, error: `There's no "${last.ref}" link in the nav bar.` }
      done.push(last)
      await waitForStep(bridge, path, parts[index + 1]?.[0])
      continue
    }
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

async function ask(
  messages: ChatMessage[],
  generate: Generate,
  timings: number[],
  replies: string[],
  signal?: AbortSignal,
): Promise<ReadResult> {
  const started = performance.now()
  const reply = await generate(messages, signal)
  timings.push(Math.round(performance.now() - started))
  replies.push(reply)
  return readPlan(reply)
}

// Asks the model, and gives it one more try when the reply can't be used (bad JSON, unknown label).
// Shared with the Node eval, which has no page: it passes the page context in.
export async function planCommand(
  command: string,
  page: PageContext,
  generate: Generate,
  { today = new Date(), signal, onEvent = () => {} }: { today?: Date; signal?: AbortSignal; onEvent?: (event: RunEvent) => void } = {},
): Promise<{ read: ReadResult; messages: ChatMessage[]; replies: string[]; generateMs: number[] }> {
  const replies: string[] = []
  const generateMs: number[] = []
  const messages = buildMessages(command, page, today)
  onEvent({ kind: "thinking" })
  let read = await ask(messages, generate, generateMs, replies, signal)
  const problem = read.ok ? unknownRefs(read.plan, page) : read.reason
  if (problem) {
    onEvent({ kind: "retry", reason: problem })
    const repair: ChatMessage[] = [
      ...messages,
      { role: "assistant", content: replies[replies.length - 1] },
      {
        role: "user",
        content: `That can't run: ${problem} Reply with one JSON object only, using labels from the lists.`,
      },
    ]
    // A second miss on labels still runs: the bridge's own error is clearer than ours.
    read = await ask(repair, generate, generateMs, replies, signal)
  }
  return { read, messages, replies, generateMs }
}

function unknownRefs(plan: Plan, page: PageContext): string | undefined {
  if (isSay(plan)) return undefined
  const unknown = plan.steps.map((step) => step.ref).filter((ref) => !knownRef(ref, page))
  return unknown.length ? `There's no "${unknown[0]}" here.` : undefined
}

// A refusal from the person (or the app's allow) ends the run: the model doesn't get to try again.
// These are the bridge's own messages in @ui-sdk/core.
const refused = (error: string) => /^(The person said no to |The app refused |Needs a person)/.test(error)

export async function runCommand(
  command: string,
  { bridge, generate, planner, today = new Date(), path = currentPath, signal, onEvent = () => {} }: Options,
): Promise<RunResult> {
  const page = readPage(bridge, path)
  const makePlan =
    planner ??
    (generate
      ? (text: string, context: PageContext) => planCommand(text, context, generate, { today, signal, onEvent })
      : undefined)
  if (!makePlan) throw new Error("runCommand needs a planner or a generate function.")
  const { read, replies, generateMs } = await makePlan(command, page, { today, signal, onEvent })
  if (!read.ok) {
    return {
      status: "failed",
      message: "I couldn't work out how to do that. Try saying it another way.",
      done: [],
      replies,
      generateMs,
    }
  }

  const plan = normalisePlan(read.plan, today)
  onEvent({ kind: "plan", plan })
  if (isSay(plan)) return { status: "said", message: plan.say, plan, done: [], replies, generateMs }

  onEvent({ kind: "running", steps: plan.steps })
  const first = await executePlan(plan.steps, { bridge, path, signal })
  if (first.ok) return { status: "done", message: "Done.", plan, done: first.done, replies, generateMs }
  if (!generate || refused(first.error) || signal?.aborted) {
    return { status: "failed", message: failure(first.done, first.error), plan, done: first.done, replies, generateMs }
  }

  // One more try: show the model the bridge's error and ask only for what's left.
  onEvent({ kind: "retry", reason: first.error })
  const followUp: ChatMessage[] = [
    ...buildMessages(command, readPage(bridge, path), today),
    { role: "assistant", content: JSON.stringify(read.plan) },
    {
      role: "user",
      content: `A step failed: ${first.error}\nAlready done: ${JSON.stringify(first.done)}\nReply with JSON for the remaining steps only.`,
    },
  ]
  const second = await ask(followUp, generate, generateMs, replies, signal)
  if (second.ok && !isSay(second.plan)) {
    const rest = normalisePlan(second.plan, today) as { steps: PlanStep[] }
    const again = await executePlan(rest.steps, { bridge, path, signal })
    const done = [...first.done, ...again.done]
    if (again.ok) return { status: "done", message: "Done.", plan, done, replies, generateMs }
    return { status: "failed", message: failure(done, again.error), plan, done, replies, generateMs }
  }
  return { status: "failed", message: failure(first.done, first.error), plan, done: first.done, replies, generateMs }
}

function failure(done: PlanStep[], error: string) {
  const did = done.length
    ? `I did ${done.length} step${done.length === 1 ? "" : "s"}, then stopped.`
    : "Nothing was changed."
  return `${did} ${error.split("\n")[0]}`
}
