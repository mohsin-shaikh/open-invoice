// Turns a model's function calls into a checked plan the runner can run. A model can return several
// calls at once, so it's asked once.

import { checkPlan, type ReadResult } from "./plan.ts"
import type { PageContext } from "./page.ts"
import type { ToolCall } from "@open-invoice/shared"
import { pageAskedFor, startCursor, stepsFor } from "./callSteps.ts"
import { mapOnlineCalls } from "./online/index.ts"
import { beginCursor } from "./online/shared.ts"

// The most steps a plan may have.
const PLAN_STEPS = 40

export type Planned = { read: ReadResult; calls: ToolCall[]; skipped: string[] }

// Empty arguments don't make a call different: {rate: null} is the same as leaving rate out.
const describeCall = (call: ToolCall) => {
  const args = Object.fromEntries(
    Object.entries(call.arguments).filter(([, value]) => value !== null && value !== undefined && value !== ""),
  )
  return `${call.name}(${JSON.stringify(args)})`
}

const cant: ReadResult = { ok: true, plan: { say: "I can't do that here yet." } }

export async function planCommand(
  command: string,
  page: PageContext,
  ask: (today: Date) => Promise<ToolCall[]>,
  {
    today = new Date(),
    lastClient,
  }: {
    today?: Date
    // The client the conversation was last about, for "update the email to …".
    lastClient?: string
  } = {},
): Promise<Planned> {
  const cursor = beginCursor(startCursor(page, command, { lastClient }), page, today)

  // "Can you show me my clients?" or just "clients": no model needed.
  const asked = pageAskedFor(command)
  if (asked) {
    const call: ToolCall = { name: "go_to_page", arguments: { page: asked } }
    const nav = stepsFor(call, cursor)
    const plan = nav.length ? { steps: nav } : { say: "You're already there." }
    return { read: { ok: true, plan }, calls: [call], skipped: [] }
  }

  // Only the very same call twice is a repeat: "add clients A and B" makes both.
  const seen = new Set<string>()
  const calls = (await ask(today)).filter((call) => {
    const described = describeCall(call)
    if (seen.has(described)) return false
    seen.add(described)
    return true
  })
  if (!calls.length) return { read: cant, calls, skipped: [] }

  const { steps, skipped } = mapOnlineCalls(calls, cursor)
  // Every call was for something we don't have, like get_weather: nothing to do, safely.
  if (skipped.length === calls.length) return { read: cant, calls: [], skipped }
  if (!steps.length) {
    const why = cursor.notes[0]?.replace(/^\w+: /, "")
    const read: ReadResult = why ? { ok: true, plan: { say: `I couldn't do that: ${why}` } } : cant
    return { read, calls, skipped }
  }
  // At most 40 steps and one delete, keeping what the runner resolves them with.
  return { read: checkPlan(steps, PLAN_STEPS), calls, skipped }
}
