// Turns Needle 3's function calls into a plan the runner can run. Needle answers each query with a
// list of calls, so one reply usually covers a command. We then ask again, telling it what's done,
// until it has nothing new to add or we reach the round cap. Repeated calls are dropped, so a
// second round can't make a second invoice, and a round that only repeats itself ends the loop.

import { readPlan, type PlanStep, type ReadResult } from "../plan.ts"
import { isNewApp, type PageContext } from "../page.ts"
import { parseReply, type ToolCall, type ToolSchema } from "./model.ts"
import { pageAskedFor, startCursor, stepsFor, stepsForCalls, systemPrompt, TOOLS } from "./tools.ts"

export type NeedleComplete = (system: string, tools: ToolSchema[], query: string) => Promise<string>

export const DEFAULT_ROUNDS = 3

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
const describe = (call: ToolCall) => {
  const args = Object.fromEntries(
    Object.entries(call.arguments).filter(([, value]) => value !== null && value !== undefined && value !== ""),
  )
  return `${call.name}(${JSON.stringify(args)})`
}

export async function planWithNeedle(
  command: string,
  page: PageContext,
  complete: NeedleComplete,
  {
    today = new Date(),
    rounds = DEFAULT_ROUNDS,
    feedback = false,
    lastClient,
  }: {
    today?: Date
    rounds?: number
    // Also tell Needle what couldn't be done and why. Off by default: any change to the follow-up
    // query changes what Needle answers, so it's measured first (npm run eval -- --feedback).
    feedback?: boolean
    // The client the conversation was last about, for "update the email to …".
    lastClient?: string
  } = {},
): Promise<{ read: ReadResult; replies: string[]; generateMs: number[]; calls: ToolCall[]; skipped: string[] }> {
  const replies: string[] = []
  const generateMs: number[] = []
  const done: ToolCall[] = []
  const steps: PlanStep[] = []
  const skipped: string[] = []
  const cursor = startCursor(page, command, { lastClient })
  const system = systemPrompt(today)

  if (!isNewApp(page.path)) {
    const plan = { say: "I only work in the new app. Open /next and ask me there." }
    return { read: { ok: true, plan }, replies, generateMs, calls: done, skipped }
  }

  // "Can you show me my clients?" or just "clients": no model needed, and Needle gets these wrong.
  const asked = pageAskedFor(command)
  if (asked) {
    const call: ToolCall = { name: "go_to_page", arguments: { page: asked } }
    const nav = stepsFor(call, cursor)
    const plan = nav.length ? { steps: nav } : { say: "You're already there." }
    return { read: { ok: true, plan }, replies, generateMs, calls: [call], skipped }
  }

  for (let round = 0; round < rounds; round++) {
    const failed = feedback ? [...skipped, ...cursor.notes] : []
    // Worded exactly as before the feedback option, so runs without it ask Needle the same thing.
    const couldnt = failed.length ? `Couldn't do: ${failed.join(" ")} ` : ""
    const query =
      round === 0
        ? command.trim()
        : `${command.trim()}\nAlready done: ${done.map(describe).join(", ")}. ${couldnt}If that covers it, call no function.`
    const started = performance.now()
    const reply = await complete(system, TOOLS, query)
    generateMs.push(Math.round(performance.now() - started))
    replies.push(reply)

    const parsed = parseReply(reply)
    if ("error" in parsed) {
      if (round === 0) return { read: { ok: false, reason: parsed.error }, replies, generateMs, calls: done, skipped }
      break
    }
    const seen = new Set(done.map(describe))
    const fresh = parsed.calls.filter(
      (call) => !seen.has(describe(call)) && !(once.has(call.name) && done.some((old) => old.name === call.name)),
    )
    if (!fresh.length) break
    const mapped = stepsForCalls(fresh, cursor)
    skipped.push(...mapped.skipped)
    if (mapped.skipped.length === fresh.length) {
      // Every call was for something we don't have, like get_weather: nothing to do, safely.
      if (round === 0) return { read: { ok: true, plan: { say: "I can't do that here yet." } }, replies, generateMs, calls: done, skipped }
      break
    }
    steps.push(...mapped.steps)
    done.push(...fresh)
  }

  if (!done.length) {
    return { read: { ok: true, plan: { say: "I can't do that here yet." } }, replies, generateMs, calls: done, skipped }
  }
  if (!steps.length) {
    const why = cursor.notes[0]?.replace(/^\w+: /, "")
    const say = why ? `I couldn't do that: ${why}` : "I can't do that here yet."
    return { read: { ok: true, plan: { say } }, replies, generateMs, calls: done, skipped }
  }
  // The same checks as a written plan: at most 20 steps and one delete.
  return { read: readPlan(JSON.stringify({ steps })), replies, generateMs, calls: done, skipped }
}
