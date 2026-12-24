// Plan score: does the model's plan match the expected plan, after tidying both the same way?

import {
  isSay,
  normalisePlan,
  readPlan,
  type Plan,
  type PlanStep,
  type StepArg,
} from "../client/src/assistant/plan.ts"

export type EvalCase = {
  id: number
  /** Not one of the 42 scored runs: reported beside them. */
  extra?: boolean
  start: string
  wordings: string[]
  expected: Plan
  alternatives?: Plan[]
  check: Record<string, unknown>
  needleCalls?: { name: string; arguments: Record<string, unknown> }[]
}

export type PlanScore = {
  valid: boolean
  exact: boolean
  reason?: string
  plan?: Plan
}

function canonicalArg(arg: StepArg): unknown {
  if (typeof arg === "string") {
    const text = arg.trim()
    if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text)
    return text.toLowerCase()
  }
  return arg
}

function canonicalStep(step: PlanStep) {
  return JSON.stringify([
    step.ref.trim().toLowerCase().replace(/\s+/g, " "),
    step.action,
    (step.args ?? []).map(canonicalArg),
  ])
}

// Field changes between two presses can run in any order, so they're compared as a set.
function canonicalSteps(steps: PlanStep[]) {
  const out: string[] = []
  let run: string[] = []
  for (const step of steps) {
    if (step.action === "setValue") {
      run.push(canonicalStep(step))
      continue
    }
    out.push(...run.sort(), canonicalStep(step))
    run = []
  }
  return [...out, ...run.sort()].join("\n")
}

function same(a: Plan, b: Plan) {
  if (isSay(a) || isSay(b)) return isSay(a) && isSay(b)
  return canonicalSteps(a.steps) === canonicalSteps(b.steps)
}

export function scorePlan(reply: string, evalCase: EvalCase, today: Date): PlanScore {
  const read = readPlan(reply)
  if (!read.ok) return { valid: false, exact: false, reason: read.reason }
  const plan = normalisePlan(read.plan, today)
  const accepted = [evalCase.expected, ...(evalCase.alternatives ?? [])].map((p) =>
    normalisePlan(p, today),
  )
  return { valid: true, exact: accepted.some((expected) => same(plan, expected)), plan }
}

export function median(values: number[]) {
  if (!values.length) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

export const percent = (part: number, whole: number) =>
  whole ? `${Math.round((part / whole) * 100)}%` : "n/a"

// The exact plans among the 42 scored runs and among the extra ones, which are reported apart.
export function split(runs: { case: number; exact: boolean }[], cases: EvalCase[]) {
  const extras = new Set(cases.filter((evalCase) => evalCase.extra).map((evalCase) => evalCase.id))
  const count = (extra: boolean) => {
    const mine = runs.filter((run) => extras.has(run.case) === extra)
    return { exact: mine.filter((run) => run.exact).length, total: mine.length }
  }
  return { scored: count(false), extra: count(true) }
}
