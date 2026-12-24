// Plan score, in Node: sends every command wording to a hosted model through the server's own route,
// scores each plan against the expected one, and saves the results for the end-to-end step. See
// eval/README.md.
//
//   node eval/run-model.ts --provider openai|anthropic|google [--model-id x]
//   node eval/run-model.ts --provider fake         no key or network: a provider that answers with
//                                                  each case's ideal calls
//   node eval/run-model.ts --provider <name> --set online
//                                                  the set for the rest of the app
//                                                  (commands-online.json), scored by its calls
//   node eval/run-model.ts --case 2 --case 9       only some cases
//   node eval/run-model.ts --show                  print every raw model reply
//   node eval/run-model.ts --runs 3                the whole set that many times, a results file
//                                                  for each (default 3)

import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { parseArgs } from "node:util"
import type { PageContext } from "../client/src/assistant/page.ts"
import { isoDay, writtenPlan } from "../client/src/assistant/plan.ts"
import { createHostedEval } from "./hosted.ts"
import { runOnline, type OnlineCase } from "./online.ts"
import { percent, scorePlan, split, type EvalCase } from "./score.ts"

const { values } = parseArgs({
  options: {
    case: { type: "string", multiple: true },
    out: { type: "string" },
    show: { type: "boolean", default: false },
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

const times = Number(values.runs ?? 3)
if (!Number.isInteger(times) || times < 1) stop("--runs must be a whole number, 1 or more.")
if (values.set !== "default") {
  if (values.set !== "online") stop(`Unknown set "${values.set}". Known: default, online.`)
  const online = readCases<OnlineCase>("commands-online.json")
  const hosted = createHostedEval({
    provider: values.provider,
    modelId: values["model-id"],
    // What the fake provider answers with.
    cases: online.map(({ id, wordings, calls }) => ({ id, wordings, idealCalls: calls }) as EvalCase),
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

const hosted = createHostedEval({ provider: values.provider, modelId: values["model-id"], cases, env: process.env, stop })
console.log(`Model: hosted (${hosted.provider} ${hosted.modelId}). Today: ${isoDay(today)}.`)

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
  const planned = await hosted.plan(wording, pageFor(evalCase.start), today)
  const { read, replies, generateMs } = planned
  const calls = "calls" in planned ? planned.calls : undefined
  const failure = "failure" in planned ? planned.failure : undefined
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
  console.log(`${mark} #${run.case} ${JSON.stringify(run.wording)} (${(ms / 1000).toFixed(1)} s)`)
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
const name = `hosted-${hosted.provider}`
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
  hosted.reset()
  await inOrder(
    wordings,
    4,
    ({ evalCase, wording }) => runWording(evalCase, wording),
    (run) => {
      runs.push(run)
      printRun(run, runs)
    },
  )

  const summary = {
    today: isoDay(today),
    runs: runs.length,
    validPlan: percent(runs.filter((run) => run.valid).length, runs.length),
    exactPlan: percent(runs.filter((run) => run.exact).length, runs.length),
    ...hosted.summary(runs, cases),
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
