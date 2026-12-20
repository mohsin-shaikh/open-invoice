// Plan score, in Node: runs every command wording through the model on the CPU with greedy
// decoding (repeatable), scores each plan against the expected one, and saves the results for the
// end-to-end step. See eval/README.md.
//
//   node eval/run-model.ts                         Gemma 3 270M, q4, every case
//   node eval/run-model.ts --model qwen-2.5-0.5b   the step-up model from the plan
//   node eval/run-model.ts --model oracle          no model: answers with the expected plans,
//                                                  to check the harness itself
//   node eval/run-model.ts --case 2 --case 9       only some cases
//   node eval/run-model.ts --dtype fp32            another quantization

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { MAX_NEW_TOKENS, MODELS, replyText, type ModelName } from "../src/assistant/models.ts"
import { isoDay } from "../src/assistant/plan.ts"
import type { ChatMessage, PageContext } from "../src/assistant/prompt.ts"
import { planCommand, type Generate } from "../src/assistant/runner.ts"
import { median, percent, scorePlan, type EvalCase } from "./score.ts"

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "gemma-3-270m" },
    dtype: { type: "string" },
    case: { type: "string", multiple: true },
    out: { type: "string" },
  },
})

const root = new URL("..", import.meta.url).pathname
const { cases } = JSON.parse(readFileSync(`${root}eval/commands.json`, "utf8")) as { cases: EvalCase[] }
const pages = JSON.parse(readFileSync(`${root}eval/pages.json`, "utf8")) as Record<string, PageContext>
const today = new Date()
const only = values.case?.map(Number)
const selected = cases.filter((evalCase) => !only || only.includes(evalCase.id))

const pageFor = (start: string) => pages[start.replace(/:INV-\d{4}$/, ":id")]

async function loadGenerate(): Promise<{ generate: (evalCase: EvalCase) => Generate; loadMs: number; dtype: string }> {
  if (values.model === "oracle") {
    return { generate: (evalCase) => async () => JSON.stringify(evalCase.expected), loadMs: 0, dtype: "none" }
  }
  const entry = MODELS[values.model as ModelName]
  if (!entry) throw new Error(`Unknown model "${values.model}". Known: ${Object.keys(MODELS).join(", ")}, oracle.`)
  const dtype = values.dtype ?? entry.dtype.node
  const { pipeline } = await import("@huggingface/transformers")
  const started = performance.now()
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
  const loadMs = Math.round(performance.now() - started)
  const generate: Generate = async (messages: ChatMessage[]) =>
    replyText(await generator(messages, { max_new_tokens: MAX_NEW_TOKENS, do_sample: false }))
  return { generate: () => generate, loadMs, dtype }
}

const { generate, loadMs, dtype } = await loadGenerate()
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
}

const runs: Run[] = []
for (const evalCase of selected) {
  for (const wording of evalCase.wordings) {
    const { read, replies, generateMs } = await planCommand(wording, pageFor(evalCase.start), generate(evalCase), { today })
    const score = scorePlan(replies[replies.length - 1], evalCase, today)
    runs.push({
      case: evalCase.id,
      wording,
      replies,
      generateMs,
      valid: read.ok,
      exact: score.exact,
      reason: score.reason,
      plan: score.plan,
    })
    const mark = score.exact ? "✓" : score.valid ? "~" : "✗"
    const ms = generateMs.reduce((sum, value) => sum + value, 0)
    console.log(`${mark} #${evalCase.id} ${JSON.stringify(wording)} (${(ms / 1000).toFixed(1)} s${replies.length > 1 ? ", retried" : ""})`)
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
  retried: runs.filter((run) => run.replies.length > 1).length,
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
