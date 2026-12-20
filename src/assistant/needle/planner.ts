// Turns Needle 3's function calls into a plan the runner can run. Needle answers each query with a
// list of calls, so one reply usually covers a command. We then ask again, telling it what's done
// and what couldn't be done and why, until it has nothing new to add or we reach the round cap.
// Repeated calls are dropped, so a second round can't make a second invoice, and a round that only
// repeats itself ends the loop.

import { readPlan, type PlanStep, type ReadResult } from "../plan.ts"
import type { PageContext } from "../page.ts"
import { parseReply, type ToolCall, type ToolSchema } from "./model.ts"
import { finishCreate, startCursor, stepsForCalls, systemPrompt, TOOLS } from "./tools.ts"

export type NeedleComplete = (system: string, tools: ToolSchema[], query: string) => Promise<string>

export const DEFAULT_ROUNDS = 3

// Calls that make sense once per command.
const once = new Set(["create_invoice", "delete_invoice", "add_client", "open_invoice", "go_to_page", "save_invoice"])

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
  { today = new Date(), rounds = DEFAULT_ROUNDS }: { today?: Date; rounds?: number } = {},
): Promise<{ read: ReadResult; replies: string[]; generateMs: number[]; calls: ToolCall[]; skipped: string[] }> {
  const replies: string[] = []
  const generateMs: number[] = []
  const done: ToolCall[] = []
  const steps: PlanStep[] = []
  const skipped: string[] = []
  const cursor = startCursor(page, command)
  const system = systemPrompt(today)

  for (let round = 0; round < rounds; round++) {
    const failed = [...skipped, ...cursor.notes]
    const query =
      round === 0
        ? command.trim()
        : [
            command.trim(),
            done.length ? `Already done: ${done.map(describe).join(", ")}.` : "",
            failed.length ? `Couldn't do: ${failed.join(" ")}` : "",
            "If that covers it, call no function.",
          ]
            .filter(Boolean)
            .join("\n")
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
    const mapped = stepsForCalls(fresh, cursor, { finish: false })
    skipped.push(...mapped.skipped)
    if (mapped.skipped.length === fresh.length) {
      // Every call was for something we don't have.
      if (round === 0) return { read: { ok: false, reason: mapped.skipped.join(" ") }, replies, generateMs, calls: done, skipped }
      break
    }
    steps.push(...mapped.steps)
    done.push(...fresh)
  }

  steps.push(...finishCreate(cursor))
  if (!done.length) {
    return { read: { ok: true, plan: { say: "I can't do that here yet." } }, replies, generateMs, calls: done, skipped }
  }
  if (!steps.length) {
    const why = cursor.notes[0]?.replace(/^\w+: /, "")
    const say = why ? `I couldn't do that: ${why}` : "I can't do that from this page."
    return { read: { ok: true, plan: { say } }, replies, generateMs, calls: done, skipped }
  }
  // The same checks as a written plan: at most 20 steps and one delete.
  return { read: readPlan(JSON.stringify({ steps })), replies, generateMs, calls: done, skipped }
}
