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
//   node eval/run-model.ts --model hosted --provider openai|anthropic|google [--model-id x]
//                                                  a hosted model, through the server's own route
//   node eval/run-model.ts --model hosted --provider fake
//                                                  no key or network: a provider that answers
//                                                  with Needle's ideal calls
//   node eval/run-model.ts --model hosted --provider <name> --set online
//                                                  the online model's set (commands-online.json),
//                                                  scored by its calls
//   node eval/run-model.ts --runs 3                the whole set that many times, a results file
//                                                  for each (default 3 for hosted, else 1)

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import { DEFAULT_ROUNDS, planWithNeedle } from "../client/src/assistant/needle/planner.ts"
import type { PageContext } from "../client/src/assistant/page.ts"
import { isoDay, readPlan, writtenPlan, type ReadResult } from "../client/src/assistant/plan.ts"
import { createHostedEval } from "./hosted.ts"
import { runOnline, type OnlineCase } from "./online.ts"
import { median, percent, scorePlan, split, type EvalCase } from "./score.ts"

const { values } = parseArgs({
  options: {
    model: { type: "string", default: "needle-3" },
    case: { type: "string", multiple: true },
    out: { type: "string" },
    rounds: { type: "string" },
    show: { type: "boolean", default: false },
    feedback: { type: "boolean", default: false },
    provider: { type: "string" },
    "model-id": { type: "string" },
    runs: { type: "string" },
    set: { type: "string", default: "default" },
  },
})

const root = new URL("..", import.meta.url).pathname
const readCases = <T>(file: string) => (JSON.parse(readFileSync(`${root}eval/${file}`, "utf8")) as { cases: T[] }).cases
const cases = readCases<EvalCase>("commands.json")
const pages = JSON.parse(readFileSync(`${root}eval/pages.json`, "utf8")) as Record<string, PageContext>
const today = new Date()
const only = values.case?.map(Number)
const selected = cases.filter((evalCase) => !only || only.includes(evalCase.id))

const pageFor = (start: string) => pages[start.replace(/:(INV-\d{4}|draft)/, ":id")]

const stop = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const isHosted = values.model === "hosted"
const times = Number(values.runs ?? (isHosted ? 3 : 1))
if (!Number.isInteger(times) || times < 1) stop("--runs must be a whole number, 1 or more.")
if (values.set !== "default") {
  if (values.set !== "online") stop(`Unknown set "${values.set}". Known: default, online.`)
  if (!isHosted) stop("--set online needs --model hosted.")
  const online = readCases<OnlineCase>("commands-online.json")
  const hosted = createHostedEval({
    provider: values.provider,
    modelId: values["model-id"],
    // What the fake provider answers with.
    cases: online.map(({ id, wordings, calls }) => ({ id, wordings, needleCalls: calls }) as EvalCase),
    env: process.env,
    stop,
  })
  await runOnline({
    cases: online.filter((onlineCase) => !only || only.includes(onlineCase.id)),
    hosted,
    times,
    show: values.show,
    out: values.out,
    root,
  })
  process.exit(0)
}

const hosted = isHosted
  ? createHostedEval({ provider: values.provider, modelId: values["model-id"], cases, env: process.env, stop })
  : undefined

// Per-reply costs from Needle, for the summary.
const decoding: { newTokens: number; decodeMs: number; prefillMs: number; cutOff: boolean }[] = []

type Planned = { read: ReadResult; replies: string[]; generateMs: number[]; calls?: unknown[]; failure?: string }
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
  if (hosted) {
    const plan: EvalPlanner = (evalCase, wording) => hosted.plan(wording, pageFor(evalCase.start), today)
    return { plan, loadMs: 0, dtype: `${hosted.provider} ${hosted.modelId}` }
  }
  if (values.model !== "needle-3")
    throw new Error(`Unknown model "${values.model}". Known: needle-3, oracle, needle-oracle, hosted.`)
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
  // The request failed, so there's no answer to judge.
  failed?: boolean
}

async function runWording(evalCase: EvalCase, wording: string): Promise<Run> {
  const { read, replies, generateMs, calls, failure } = await plan(evalCase, wording)
  if (failure)
    return { case: evalCase.id, wording, replies, generateMs, valid: false, exact: false, reason: failure, failed: true }
  // Score the plan that would run: the one built from the model's calls.
  const score = scorePlan(read.ok ? writtenPlan(read.plan) : (replies.at(-1) ?? ""), evalCase, today)
  return {
    case: evalCase.id,
    wording,
    replies,
    generateMs,
    valid: read.ok,
    exact: score.exact,
    reason: score.reason,
    plan: score.plan,
    calls,
  }
}

function printRun(run: Run, runs: Run[]) {
  const mark = run.exact ? "✓" : run.valid ? "~" : "✗"
  const ms = run.generateMs.reduce((sum, value) => sum + value, 0)
  console.log(`${mark} #${run.case} ${JSON.stringify(run.wording)} (${(ms / 1000).toFixed(1)} s${run.replies.length > 1 ? `, ${run.replies.length} turns` : ""})`)
  if (run.failed) {
    console.log(`    failed: ${run.reason}`)
  } else if (values.show || (!run.valid && runs.filter((other) => !other.valid).length <= 3)) {
    // Always show the first few unusable replies, so a flat zero explains itself.
    for (const reply of run.replies) console.log(`    reply: ${JSON.stringify(reply.slice(0, 400))}`)
    if (!run.valid) console.log(`    why: ${run.reason}`)
  } else if (!run.exact) {
    // A near miss: what the model called, so the summary explains itself without the results file.
    console.log(`    calls: ${JSON.stringify(run.calls ?? []).slice(0, 300)}`)
  }
}

// Runs the work a few at a time, and hands the results on in the order of the items.
async function inOrder<T, R>(items: T[], atOnce: number, work: (item: T) => Promise<R>, done: (result: R) => void) {
  const results: { value: R }[] = []
  let next = 0
  let handed = 0
  const lane = async () => {
    while (next < items.length) {
      const index = next++
      results[index] = { value: await work(items[index]) }
      while (results[handed]) done(results[handed++].value)
    }
  }
  await Promise.all(Array.from({ length: atOnce }, lane))
}

const wordings = selected.flatMap((evalCase) => evalCase.wordings.map((wording) => ({ evalCase, wording })))

mkdirSync(`${root}eval/results`, { recursive: true })
const name = hosted ? `hosted-${hosted.provider}` : values.model
// With more than one run, each file also says which it is.
function outFor(number: number) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")
  const path = values.out ?? `${root}eval/results/${name}-${stamp}.json`
  return times === 1 ? path : `${path.replace(/\.json$/, "")}-run${number}.json`
}

const scores: { scored: number; extra: number; text: string }[] = []

for (let number = 1; number <= times; number++) {
  if (times > 1) console.log(`\nRun ${number} of ${times}`)
  const runs: Run[] = []
  decoding.length = 0
  hosted?.reset()
  await inOrder(
    wordings,
    // Needle is one model in one process, so it stays one at a time.
    isHosted ? 4 : 1,
    ({ evalCase, wording }) => runWording(evalCase, wording),
    (run) => {
      runs.push(run)
      printRun(run, runs)
    },
  )

  const totalMs = runs.map((run) => run.generateMs.reduce((sum, value) => sum + value, 0))
  const summary = {
    model: values.model,
    dtype,
    device: isHosted ? "hosted" : "cpu (Node)",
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
    ...hosted?.summary(runs, cases),
    byCase: Object.fromEntries(
      selected.map((evalCase) => {
        const mine = runs.filter((run) => run.case === evalCase.id)
        return [evalCase.id, `${mine.filter((run) => run.exact).length}/${mine.length}`]
      }),
    ),
  }

  const out = outFor(number)
  writeFileSync(out, `${JSON.stringify({ summary, runs }, null, 2)}\n`)
  console.log("\n", summary)
  console.log(`\nSaved ${out}\nEnd-to-end: EVAL_RESULTS=${out} npx vitest run eval/e2e.test.tsx`)

  const { scored, extra } = split(runs, cases)
  scores.push({
    scored: scored.exact,
    extra: extra.exact,
    text: `${scored.exact}/${scored.total} (extra ${extra.exact}/${extra.total})`,
  })
}

if (times > 1) {
  const worst = scores.reduce((low, one) => (one.scored < low.scored || (one.scored === low.scored && one.extra < low.extra) ? one : low))
  console.log(`\nPlan score, exact: ${scores.map((one, i) => `run ${i + 1} ${one.text}`).join(", ")}. Worst: ${worst.text}.`)
}
