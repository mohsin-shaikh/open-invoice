// Turns a model's function calls into a checked plan the runner can run, whichever model was asked.
// A model is asked for calls round by round. Repeated calls are dropped, so a later round can't make
// a second invoice, and a round that only repeats what's done ends the loop.

import { checkPlan, readPlan, type PlanStep, type ReadResult } from "./plan.ts"
import type { PageContext } from "./page.ts"
import type { ToolCall } from "@open-invoice/shared"
import { pageAskedFor, startCursor, stepsFor, stepsForCalls, type Cursor } from "./needle/tools.ts"

// What the online model is planned with instead: its own tools and limits (online/index.ts). The
// on-device model never gets this.
export type OnlinePlanning = {
  maxSteps: number
  // Adjusts the cursor for the page the command was given on.
  begin: (cursor: Cursor, page: PageContext, today: Date) => Cursor
  map: (calls: ToolCall[], cursor: Cursor) => { steps: PlanStep[]; skipped: string[] }
}

export type Round = {
  today: Date
  // The calls turned into steps so far; none in the first round.
  done: ToolCall[]
  // What couldn't be done so far, and why.
  failed: string[]
}

export type NextCalls = (round: Round) => Promise<{ calls: ToolCall[] } | { error: string }>

export type Planned = { read: ReadResult; calls: ToolCall[]; skipped: string[] }

// Calls that make sense once per command.
const once = new Set([
  "create_invoice",
  "delete_invoice",
  "delete_draft",
  "add_client",
  "update_client",
  "delete_client",
  "open_invoice",
  "find_invoice",
  "mark_paid",
  "go_to_page",
  "save_invoice",
])

// Empty arguments don't make a call different: {rate: null} is the same as leaving rate out.
export const describeCall = (call: ToolCall) => {
  const args = Object.fromEntries(
    Object.entries(call.arguments).filter(([, value]) => value !== null && value !== undefined && value !== ""),
  )
  return `${call.name}(${JSON.stringify(args)})`
}

export async function planCommand(
  command: string,
  page: PageContext,
  next: NextCalls,
  {
    today = new Date(),
    rounds,
    lastClient,
    online,
  }: {
    online?: OnlinePlanning
    today?: Date
    rounds: number
    // The client the conversation was last about, for "update the email to …".
    lastClient?: string
  },
): Promise<Planned> {
  const done: ToolCall[] = []
  const steps: PlanStep[] = []
  const skipped: string[] = []
  const started = startCursor(page, command, { lastClient })
  const cursor = online ? online.begin(started, page, today) : started

  // "Can you show me my clients?" or just "clients": no model needed, and Needle gets these wrong.
  const asked = pageAskedFor(command)
  if (asked) {
    const call: ToolCall = { name: "go_to_page", arguments: { page: asked } }
    const nav = stepsFor(call, cursor)
    const plan = nav.length ? { steps: nav } : { say: "You're already there." }
    return { read: { ok: true, plan }, calls: [call], skipped }
  }

  for (let round = 0; round < rounds; round++) {
    const answer = await next({ today, done, failed: [...skipped, ...cursor.notes] })
    if ("error" in answer) {
      if (round === 0) return { read: { ok: false, reason: answer.error }, calls: done, skipped }
      break
    }
    const seen = new Set(done.map(describeCall))
    const fresh = answer.calls.filter((call) => {
      const described = describeCall(call)
      // Online, only the very same call twice is a repeat: "add clients A and B" makes both.
      const only = !online && once.has(call.name)
      if (seen.has(described) || (only && done.some((old) => old.name === call.name))) return false
      // Said twice in one answer, it's still one client. Two equal line items can be meant.
      if (online || only) seen.add(described)
      return true
    })
    if (!fresh.length) break
    const mapped = online ? online.map(fresh, cursor) : stepsForCalls(fresh, cursor)
    skipped.push(...mapped.skipped)
    if (mapped.skipped.length === fresh.length) {
      // Every call was for something we don't have, like get_weather: nothing to do, safely.
      if (round === 0) return { read: { ok: true, plan: { say: "I can't do that here yet." } }, calls: done, skipped }
      break
    }
    steps.push(...mapped.steps)
    done.push(...fresh)
  }

  if (!done.length) {
    return { read: { ok: true, plan: { say: "I can't do that here yet." } }, calls: done, skipped }
  }
  if (!steps.length) {
    const why = cursor.notes[0]?.replace(/^\w+: /, "")
    const say = why ? `I couldn't do that: ${why}` : "I can't do that here yet."
    return { read: { ok: true, plan: { say } }, calls: done, skipped }
  }
  // The same checks as a written plan: at most 20 steps and one delete. An online plan allows more
  // steps, and keeps what the runner resolves them with, which JSON would lose.
  if (online) return { read: checkPlan(steps, online.maxSteps), calls: done, skipped }
  return { read: readPlan(JSON.stringify({ steps })), calls: done, skipped }
}
