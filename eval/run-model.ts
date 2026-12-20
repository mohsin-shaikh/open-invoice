// Plan score, in Node: runs every command wording through the model on the CPU with greedy
// decoding (repeatable), scores each plan against the expected one, and saves the results for the
// end-to-end step. See eval/README.md.
//
//   node eval/run-model.ts                         Gemma 3 270M, q4, every case
//   node eval/run-model.ts --model qwen-2.5-0.5b   the step-up model from the plan
//   node eval/run-model.ts --model needle-3        Cactus Compute's Needle 3 (function calls)
//   node eval/run-model.ts --model needle-3 --rounds 1   one Needle turn per command, no follow-up
//   node eval/run-model.ts --show                  print every raw model reply
//   node eval/run-model.ts --model oracle          no model: answers with the expected plans,
//                                                  to check the harness itself
//   node eval/run-model.ts --model needle-oracle   no model: Needle's ideal calls, to check how
//                                                  calls become steps
//   node eval/run-model.ts --case 2 --case 9       only some cases
//   node eval/run-model.ts --dtype fp32            another quantization

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { MAX_NEW_TOKENS, MODELS, replyText, type ModelName } from "../src/assistant/models.ts"
import { isoDay } from "../src/assistant/plan.ts"
import type { ChatMessage, PageContext } from "../src/assistant/prompt.ts"
import { DEFAULT_ROUNDS, planWithNeedle } from "../src/assistant/needle/planner.ts"
import { planCommand, type Generate } from "../src/assistant/runner.ts"
import { median, percent, scorePlan, type EvalCase } from "./score.ts"

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "gemma-3-270m" },
    dtype: { type: "string" },
    case: { type: "string", multiple: true },
    out: { type: "string" },
    rounds: { type: "string" },
    show: { type: "boolean", default: false },
  },
})

const root = new URL("..", import.meta.url).pathname
const { cases } = JSON.parse(readFileSync(`${root}eval/commands.json`, "utf8")) as { cases: EvalCase[] }
const pages = JSON.parse(readFileSync(`${root}eval/pages.json`, "utf8")) as Record<string, PageContext>
const today = new Date()
const only = values.case?.map(Number)
const selected = cases.filter((evalCase) => !only || only.includes(evalCase.id))

const pageFor = (start: string) => pages[start.replace(/:INV-\d{4}$/, ":id")]

type Planned = Awaited<ReturnType<typeof planCommand>> & { calls?: unknown[] }
type EvalPlanner = (evalCase: EvalCase, wording: string) => Promise<Planned>

async function loadPlanner(): Promise<{ plan: EvalPlanner; loadMs: number; dtype: string }> {
  const started = performance.now()
  if (values.model === "oracle") {
    const plan: EvalPlanner = (evalCase, wording) =>
      planCommand(wording, pageFor(evalCase.start), async () => JSON.stringify(evalCase.expected), { today })
    return { plan, loadMs: 0, dtype: "none" }
  }
  if (values.model === "needle-oracle") {
    // No model: Needle's ideal calls for each case, to check the call-to-steps mapping.
    const plan: EvalPlanner = async (evalCase, wording) => {
      const reply = `<think>ok</think><tool_call>${JSON.stringify(evalCase.needleCalls ?? [])}</tool_call>`
      const result = await planWithNeedle(wording, pageFor(evalCase.start), async () => reply, { today })
      return { ...result, messages: [] }
    }
    return { plan, loadMs: 0, dtype: "none" }
  }
  if (values.model === "needle-3") {
    const { loadNeedle } = await import("./needle-node.ts")
    const needle = await loadNeedle()
    const rounds = Number(values.rounds ?? DEFAULT_ROUNDS)
    const plan: EvalPlanner = async (evalCase, wording) => {
      const result = await planWithNeedle(wording, pageFor(evalCase.start), needle.complete.bind(needle), { today, rounds })
      return { ...result, messages: [] }
    }
    return { plan, loadMs: Math.round(performance.now() - started), dtype: `fp32, ${rounds} rounds` }
  }
  const entry = MODELS[values.model as ModelName]
  if (!entry) throw new Error(`Unknown model "${values.model}". Known: ${Object.keys(MODELS).join(", ")}, needle-3, oracle.`)
  const dtype = values.dtype ?? entry.dtype.node
  const { pipeline } = await import("@huggingface/transformers")
  let lastShown = -10
  const generator = await pipeline("text-generation", entry.repo, {
    device: "cpu",
    dtype: dtype as "q4",
    progress_callback: (info) => {
      if (info.status === "progress_total" && info.progress - lastShown >= 10) {
        lastShown = info.progress
        process.stdout.write(`Downloading ${entry.repo}: ${Math.round(info.progress)}%\n`)
      }
    },
  })
  const generate: Generate = async (messages: ChatMessage[]) =>
    replyText(await generator(messages, { max_new_tokens: MAX_NEW_TOKENS, do_sample: false }))
  const plan: EvalPlanner = (evalCase, wording) => planCommand(wording, pageFor(evalCase.start), generate, { today })
  return { plan, loadMs: Math.round(performance.now() - started), dtype }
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
    // Score the plan that would run: a text model's last reply, or the plan built from Needle's calls.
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
