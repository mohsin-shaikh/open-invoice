// Plan score, in Node: runs every command wording through Needle 3 on the CPU (greedy, so
// repeatable), scores each plan against the expected one, and saves the results for the
// end-to-end step. See eval/README.md.
//
//   node eval/run-model.ts                         Needle 3, every case
//   node eval/run-model.ts --rounds 1              one Needle turn per command, no follow-up
//   node eval/run-model.ts --case 2 --case 9       only some cases
//   node eval/run-model.ts --show                  print every raw model reply
//   node eval/run-model.ts --feedback              also tell Needle, on later turns, what couldn't
//                                                  be done and why
//   node eval/run-model.ts --model oracle          no model: answers with the expected plans,
//                                                  to check the harness itself
//   node eval/run-model.ts --model needle-oracle   no model: Needle's ideal calls, to check how
//                                                  calls become steps

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { DEFAULT_ROUNDS, planWithNeedle } from "../src/assistant/needle/planner.ts"
import type { PageContext } from "../src/assistant/page.ts"
import { isoDay, readPlan, type ReadResult } from "../src/assistant/plan.ts"
import { median, percent, scorePlan, type EvalCase } from "./score.ts"

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "needle-3" },
    case: { type: "string", multiple: true },
    out: { type: "string" },
    rounds: { type: "string" },
    show: { type: "boolean", default: false },
    feedback: { type: "boolean", default: false },
  },
})

const root = new URL("..", import.meta.url).pathname
const { cases } = JSON.parse(readFileSync(`${root}eval/commands.json`, "utf8")) as { cases: EvalCase[] }
const pages = JSON.parse(readFileSync(`${root}eval/pages.json`, "utf8")) as Record<string, PageContext>
const today = new Date()
const only = values.case?.map(Number)
const selected = cases.filter((evalCase) => !only || only.includes(evalCase.id))

const pageFor = (start: string) => pages[start.replace(/:(INV-\d{4}|draft)/, ":id")]

// Per-reply costs from Needle, for the summary.
const decoding: { newTokens: number; decodeMs: number; prefillMs: number; cutOff: boolean }[] = []

type Planned = { read: ReadResult; replies: string[]; generateMs: number[]; calls?: unknown[] }
type EvalPlanner = (evalCase: EvalCase, wording: string) => Promise<Planned>

async function loadPlanner(): Promise<{ plan: EvalPlanner; loadMs: number; dtype: string }> {
  const started = performance.now()
  if (values.model === "oracle") {
    const plan: EvalPlanner = async (evalCase) => {
      const reply = JSON.stringify(evalCase.expected)
      return { read: readPlan(reply), replies: [reply], generateMs: [0] }
    }
    return { plan, loadMs: 0, dtype: "none" }
  }
  const rounds = Number(values.rounds ?? DEFAULT_ROUNDS)
  const feedback = values.feedback
  if (values.model === "needle-oracle") {
    // No model: Needle's ideal calls for each case, to check the call-to-steps mapping.
    const plan: EvalPlanner = (evalCase, wording) => {
      const reply = `<think>ok</think><tool_call>${JSON.stringify(evalCase.needleCalls ?? [])}</tool_call>`
      return planWithNeedle(wording, pageFor(evalCase.start), async () => reply, { today, rounds, feedback })
    }
    return { plan, loadMs: 0, dtype: "none" }
  }
  if (values.model !== "needle-3") throw new Error(`Unknown model "${values.model}". Known: needle-3, oracle, needle-oracle.`)
  const { loadNeedle } = await import("./needle-node.ts")
  const needle = await loadNeedle()
  const complete = async (...args: Parameters<typeof needle.complete>) => {
    const text = await needle.complete(...args)
    if (needle.lastStats) decoding.push(needle.lastStats)
    return text
  }
  const plan: EvalPlanner = (evalCase, wording) =>
    planWithNeedle(wording, pageFor(evalCase.start), complete, { today, rounds, feedback })
  return { plan, loadMs: Math.round(performance.now() - started), dtype: `fp32, ${rounds} rounds${feedback ? ", feedback" : ""}` }
}

const { plan, loadMs, dtype } = await loadPlanner()
console.log(`Model: ${values.model} (${dtype}), loaded in ${(loadMs / 1000).toFixed(1)} s. Today: ${isoDay(today)}.`)

type Run = {
  case: number
  wording: string
  replies: string[]
  generateMs: number[]
  valid: boolean
  exact: boolean
  reason?: string
  plan?: unknown
  calls?: unknown[]
}

const runs: Run[] = []
for (const evalCase of selected) {
  for (const wording of evalCase.wordings) {
    const { read, replies, generateMs, calls } = await plan(evalCase, wording)
    // Score the plan that would run: the one built from Needle's calls.
    const score = scorePlan(read.ok ? JSON.stringify(read.plan) : (replies.at(-1) ?? ""), evalCase, today)
    runs.push({
      case: evalCase.id,
      wording,
      replies,
      generateMs,
      valid: read.ok,
      exact: score.exact,
      reason: score.reason,
      plan: score.plan,
      calls,
    })
    const mark = score.exact ? "✓" : score.valid ? "~" : "✗"
    const ms = generateMs.reduce((sum, value) => sum + value, 0)
    console.log(`${mark} #${evalCase.id} ${JSON.stringify(wording)} (${(ms / 1000).toFixed(1)} s${replies.length > 1 ? `, ${replies.length} turns` : ""})`)
    if (values.show || (!read.ok && runs.filter((run) => !run.valid).length <= 3)) {
      // Always show the first few unusable replies, so a flat zero explains itself.
      for (const reply of replies) console.log(`    reply: ${JSON.stringify(reply.slice(0, 400))}`)
      if (!read.ok) console.log(`    why: ${read.reason}`)
    } else if (!score.exact) {
      // A near miss: what Needle called, so the summary explains itself without the results file.
      console.log(`    calls: ${JSON.stringify(calls ?? []).slice(0, 300)}`)
    }
  }
}

const totalMs = runs.map((run) => run.generateMs.reduce((sum, value) => sum + value, 0))
const summary = {
  model: values.model,
  dtype,
  device: "cpu (Node)",
  today: isoDay(today),
  runs: runs.length,
  validPlan: percent(runs.filter((run) => run.valid).length, runs.length),
  exactPlan: percent(runs.filter((run) => run.exact).length, runs.length),
  extraTurns: runs.filter((run) => run.replies.length > 1).length,
  loadMs,
  medianMs: median(totalMs),
  slowestMs: Math.max(0, ...totalMs),
  tokensPerSecond: decoding.length
    ? Math.round(decoding.reduce((sum, d) => sum + d.newTokens, 0) / (decoding.reduce((sum, d) => sum + d.decodeMs, 0) / 1000))
    : undefined,
  medianPrefillMs: decoding.length ? median(decoding.map((d) => d.prefillMs)) : undefined,
  cutOff: decoding.filter((d) => d.cutOff).length,
  byCase: Object.fromEntries(
    selected.map((evalCase) => {
      const mine = runs.filter((run) => run.case === evalCase.id)
      return [evalCase.id, `${mine.filter((run) => run.exact).length}/${mine.length}`]
    }),
  ),
}

mkdirSync(`${root}eval/results`, { recursive: true })
const out = values.out ?? `${root}eval/results/${values.model}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`
writeFileSync(out, `${JSON.stringify({ summary, runs }, null, 2)}\n`)
console.log("\n", summary)
console.log(`\nSaved ${out}\nEnd-to-end: EVAL_RESULTS=${out} npx vitest run eval/e2e.test.tsx`)
