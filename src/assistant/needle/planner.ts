// Turns Needle 3's function calls into a plan the runner can run. Needle answers each query with a
// list of calls, so one reply usually covers a command. We then ask again, telling it what's done,
// until it has nothing to add or we reach the round cap; repeated calls are dropped, so a second
// round can't make a second invoice.

import { readPlan, type PlanStep, type ReadResult } from "../plan.ts"
import type { PageContext } from "../prompt.ts"
import { parseReply, type ToolCall, type ToolSchema } from "./model.ts"
import { startCursor, stepsForCalls, systemPrompt, TOOLS, UnknownCall } from "./tools.ts"

export type NeedleComplete = (system: string, tools: ToolSchema[], query: string) => Promise<string>

export const DEFAULT_ROUNDS = 3

// Calls that make sense once per command.
const once = new Set(["create_invoice", "delete_invoice", "add_client", "open_invoice", "go_to_page", "save_invoice"])

const describe = (call: ToolCall) => `${call.name}(${JSON.stringify(call.arguments)})`

export async function planWithNeedle(
  command: string,
  page: PageContext,
  complete: NeedleComplete,
  { today = new Date(), rounds = DEFAULT_ROUNDS }: { today?: Date; rounds?: number } = {},
): Promise<{ read: ReadResult; replies: string[]; generateMs: number[]; calls: ToolCall[] }> {
  const replies: string[] = []
  const generateMs: number[] = []
  const done: ToolCall[] = []
  const steps: PlanStep[] = []
  const cursor = startCursor(page)
  const system = systemPrompt(today)

  for (let round = 0; round < rounds; round++) {
    const query =
      round === 0
        ? command.trim()
        : `${command.trim()}\nAlready done: ${done.map(describe).join(", ")}. If that covers it, call no function.`
    const started = performance.now()
    const reply = await complete(system, TOOLS, query)
    generateMs.push(Math.round(performance.now() - started))
    replies.push(reply)

    const parsed = parseReply(reply)
    if ("error" in parsed) {
      if (round === 0) return { read: { ok: false, reason: parsed.error }, replies, generateMs, calls: done }
      break
    }
    const seen = new Set(done.map(describe))
    const fresh = parsed.calls.filter(
      (call) => !seen.has(describe(call)) && !(once.has(call.name) && done.some((old) => old.name === call.name)),
    )
    if (!fresh.length) break
    try {
      steps.push(...stepsForCalls(fresh, cursor))
    } catch (error) {
      if (!(error instanceof UnknownCall)) throw error
      if (round === 0) return { read: { ok: false, reason: error.message }, replies, generateMs, calls: done }
      break
    }
    done.push(...fresh)
  }

  if (!done.length) {
    return { read: { ok: true, plan: { say: "I can't do that here yet." } }, replies, generateMs, calls: done }
  }
  if (!steps.length) {
    return { read: { ok: true, plan: { say: "I can't do that from this page." } }, replies, generateMs, calls: done }
  }
  // The same checks as a written plan: at most 20 steps and one delete.
  return { read: readPlan(JSON.stringify({ steps })), replies, generateMs, calls: done }
}
