// The plan a model writes for one command, how we read it, and how we tidy it before it runs.
// Pure code with no DOM or Vite imports, so the Node eval script can use it too.

export type DaysFromToday = { inDays: number }
export type StepArg = string | number | boolean | null | DaysFromToday
export type PlanStep = { ref: string; action: string; args?: StepArg[] }
export type StepsPlan = { steps: PlanStep[] }
export type SayPlan = { say: string }
export type Plan = StepsPlan | SayPlan

export type ReadResult = { ok: true; plan: Plan } | { ok: false; reason: string }

export const MAX_STEPS = 20

// Actions the bridge offers on this app's components (from a snapshot of every page).
export const ACTIONS = new Set([
  "press",
  "setValue",
  "clear",
  "setOpen",
  "setQuery",
  "setPressed",
  "setChecked",
  "increment",
  "decrement",
  "open",
  "close",
  "expect",
  "run",
])

export const isSay = (plan: Plan): plan is SayPlan => "say" in plan

// Finds the first complete JSON object in the model's text, skipping code fences and chatter.
// Small models slip in small ways, so a trailing comma is forgiven and, when one object doesn't
// parse, the next one is tried.
export function extractJson(text: string): unknown {
  for (let start = text.indexOf("{"); start >= 0; start = text.indexOf("{", start + 1)) {
    const end = matchingBrace(text, start)
    if (end < 0) return undefined
    const candidate = text.slice(start, end + 1)
    for (const attempt of [candidate, candidate.replace(/,\s*([}\]])/g, "$1")]) {
      try {
        return JSON.parse(attempt)
      } catch {
        // try the next form
      }
    }
  }
  return undefined
}

function matchingBrace(text: string, start: number) {
  let depth = 0
  let inString = false
  let escaped = false
  for (let i = start; i < text.length; i++) {
    const char = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') inString = false
      continue
    }
    if (char === '"') inString = true
    else if (char === "{") depth++
    else if (char === "}" && --depth === 0) return i
  }
  return -1
}

// Words small models use for the two actions the prompt teaches.
const actionAliases: Record<string, string> = {
  click: "press",
  tap: "press",
  type: "setValue",
  fill: "setValue",
  set: "setValue",
  input: "setValue",
  enter: "setValue",
  select: "setValue",
  setvalue: "setValue",
  set_value: "setValue",
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function checkArg(arg: unknown): arg is StepArg {
  if (arg === null || ["string", "number", "boolean"].includes(typeof arg)) return true
  return (
    isObject(arg) &&
    Object.keys(arg).length === 1 &&
    typeof arg.inDays === "number" &&
    Number.isInteger(arg.inDays)
  )
}

export function isDeleteStep(step: PlanStep) {
  return /^delete\b/i.test(step.ref) || step.args?.some((arg) => arg === "Delete") === true
}

// Parses and checks the model's output: JSON, plan shape, known actions, size and delete limits.
export function readPlan(text: string): ReadResult {
  const value = extractJson(text)
  if (value === undefined) return { ok: false, reason: "The reply has no JSON object." }
  if (!isObject(value)) return { ok: false, reason: "The reply isn't a JSON object." }

  if ("say" in value) {
    if (typeof value.say !== "string" || !value.say.trim())
      return { ok: false, reason: '"say" must be a short text.' }
    if ("steps" in value && Array.isArray(value.steps) && value.steps.length > 0)
      return { ok: false, reason: 'Send either "steps" or "say", not both.' }
    return { ok: true, plan: { say: value.say.trim() } }
  }

  if (!Array.isArray(value.steps))
    return { ok: false, reason: 'The object needs "steps" (a list) or "say" (a text).' }
  if (value.steps.length === 0) return { ok: false, reason: '"steps" is empty.' }
  if (value.steps.length > MAX_STEPS)
    return { ok: false, reason: `A plan can have at most ${MAX_STEPS} steps.` }

  const steps: PlanStep[] = []
  for (const [index, original] of value.steps.entries()) {
    if (!isObject(original)) return { ok: false, reason: `Step ${index + 1} isn't an object.` }
    // A lone "value" (or "text") is the same as "args": [value].
    const raw: Record<string, unknown> = { ...original }
    for (const key of ["value", "text"]) {
      if (key in raw && !("args" in raw)) {
        raw.args = [raw[key]]
        delete raw[key]
      }
    }
    if (typeof raw.action === "string" && !ACTIONS.has(raw.action))
      raw.action = actionAliases[raw.action.toLowerCase()] ?? raw.action
    const extra = Object.keys(raw).filter((key) => !["ref", "action", "args"].includes(key))
    if (extra.length) return { ok: false, reason: `Step ${index + 1} has "${extra[0]}".` }
    if (typeof raw.ref !== "string" || !raw.ref.trim())
      return { ok: false, reason: `Step ${index + 1} needs a "ref" label.` }
    if (typeof raw.action !== "string" || !ACTIONS.has(raw.action))
      return {
        ok: false,
        reason: `Step ${index + 1} has action "${String(raw.action)}". Use one of: ${[...ACTIONS].join(", ")}.`,
      }
    if (raw.args !== undefined && (!Array.isArray(raw.args) || !raw.args.every(checkArg)))
      return { ok: false, reason: `Step ${index + 1} has "args" that isn't a list of values.` }
    const step: PlanStep = { ref: raw.ref.trim(), action: raw.action }
    if (raw.args !== undefined && (raw.args as StepArg[]).length) step.args = raw.args as StepArg[]
    steps.push(step)
  }

  if (steps.filter(isDeleteStep).length > 1)
    return { ok: false, reason: "A plan can delete one thing at most." }
  return { ok: true, plan: { steps } }
}

// Local calendar day as YYYY-MM-DD, the format the date inputs take.
export function isoDay(date: Date) {
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)
}

export function addDays(today: Date, days: number) {
  const date = new Date(today)
  date.setDate(date.getDate() + days)
  return isoDay(date)
}

const currencyWords: [RegExp, string][] = [
  [/rupees?|\binr\b|₹/i, "INR"],
  [/euros?|\beur\b|€/i, "EUR"],
  [/pounds?|sterling|\bgbp\b|£/i, "GBP"],
  [/\byen\b|\bjpy\b|¥/i, "JPY"],
  [/canadian|\bcad\b/i, "CAD"],
  [/australian|\baud\b/i, "AUD"],
  [/dollars?|\busd\b|\$/i, "USD"],
]

const numericRef = /\b(rate|quantity|qty|discount|amount|price)\b/i

// "₹5,000" → 5000, "18%" → 18, "3 hours" stays text (the bridge reads a leading number itself).
function toNumber(value: string): number | undefined {
  const cleaned = value.replace(/[₹$€£¥\s]/g, "").replace(/(\d),(?=\d{2,3}\b)/g, "$1")
  const match = /^(-?\d+(?:\.\d+)?)%?$/.exec(cleaned)
  return match ? Number(match[1]) : undefined
}

function normaliseArg(step: PlanStep, arg: StepArg, today: Date): StepArg {
  if (arg !== null && typeof arg === "object") return addDays(today, arg.inDays)
  if (step.action !== "setValue") return arg

  if (/\btax rate\b/i.test(step.ref)) {
    const percent = typeof arg === "string" && arg.trim().endsWith("%")
    const number = typeof arg === "number" ? arg : typeof arg === "string" ? toNumber(arg) : undefined
    if (number === undefined) return arg
    // The field holds a fraction: 18% is 0.18. A model that writes 18 means 18%.
    return percent || number > 1 ? Math.round(number * 10_000) / 1_000_000 : number
  }
  if (numericRef.test(step.ref) && typeof arg === "string") return toNumber(arg) ?? arg
  if (/^currency$/i.test(step.ref) && typeof arg === "string" && !/^[A-Z]{3}$/.test(arg)) {
    return currencyWords.find(([pattern]) => pattern.test(arg))?.[1] ?? arg
  }
  return arg
}

// Turns our extensions ({inDays}, "18%", "₹5,000", "rupees") into what the bridge takes.
export function normalisePlan(plan: Plan, today: Date): Plan {
  if (isSay(plan)) return plan
  return {
    steps: plan.steps.map((step) =>
      step.args ? { ...step, args: step.args.map((arg) => normaliseArg(step, arg, today)) } : step,
    ),
  }
}

// Splits a plan after each press, so the runner can wait for a new page before the next part.
export function segments(steps: PlanStep[]): PlanStep[][] {
  const parts: PlanStep[][] = [[]]
  for (const step of steps) {
    parts[parts.length - 1].push(step)
    if (step.action === "press" || step.action === "run") parts.push([])
  }
  return parts.filter((part) => part.length > 0)
}
