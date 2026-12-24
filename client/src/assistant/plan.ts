// The plan a model writes for one command, how we read it, and how we tidy it before it runs.
// Pure code with no DOM or Vite imports, so the Node eval script can use it too.

export type DaysFromToday = { inDays: number }
/** A tax as the person said it, "18%" or "GST": the runner finds its option on the page. */
export type TaxNamed = { tax: string }
export type StepArg = string | number | boolean | null | DaysFromToday | TaxNamed
/** What a step's `resolve` can see and do while the plan runs. */
export type Live = {
  path(): string
  /** The bridge's snapshot, without what has left the page. */
  entries(): LiveEntry[]
  /** Runs steps on the bridge that change nothing, such as searching a list. False if one failed. */
  act(steps: PlanStep[]): Promise<boolean>
  /** Waits until `test` holds. False if it never did. */
  wait(test: () => boolean, timeout?: number): Promise<boolean>
}

export type LiveEntry = {
  ref?: unknown
  label?: unknown
  component?: unknown
  value?: unknown
  items?: { value: string; label: string }[]
  // What a dialog offers to press.
  buttons?: string[]
}

/** The steps to run instead, or why the plan stops here. `said` is an answer rather than a failure. */
export type Resolved = PlanStep[] | { problem: string; said?: boolean }

export type PlanStep = {
  ref: string
  action: string
  args?: StepArg[]
  // The rest is only in online plans, made by our code, never read from a model.
  /** Runs when the plan gets to this step, and says what to do in its place. */
  resolve?: (live: Live) => Promise<Resolved>
  /** Checks that the press before it saved: when it says there's a problem, nothing was. */
  checks?: boolean
  /** What the step stands for deletes or voids something. */
  destroys?: boolean
  /** The row pressed isn't a client's, so it isn't the client the conversation is about. */
  of?: "record"
  // The ref is a control's whole label, not words that longer labels have too.
  exact?: boolean
}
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

/** A plan as a model would write it, without what only the runner reads. */
export const writtenPlan = (plan: Plan) =>
  JSON.stringify(plan, (key, value: unknown) => (key === "destroys" || key === "checks" || key === "of" || key === "exact" ? undefined : value))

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
  if (!isObject(arg) || Object.keys(arg).length !== 1) return false
  return Number.isInteger(arg.inDays) || (typeof arg.tax === "string" && arg.tax.trim() !== "")
}

// The buttons that delete or void something.
const destroys = /^(?:delete\b.*|void (?:invoice|quote|credit note|receipt|order|payment))$/i

// Things that can't be undone by the plan. The bridge asks the person before each one as well.
export function isDeleteStep(step: PlanStep) {
  return (
    step.destroys === true ||
    destroys.test(step.ref) ||
    step.args?.some((arg) => typeof arg === "string" && destroys.test(arg)) === true
  )
}

/** The limits on a whole plan: its length, and one delete or void. */
export function checkPlan(steps: PlanStep[], maxSteps = MAX_STEPS): ReadResult {
  if (steps.length > maxSteps) return { ok: false, reason: `A plan can have at most ${maxSteps} steps.` }
  if (steps.filter(isDeleteStep).length > 1) return { ok: false, reason: "A plan can delete one thing at most." }
  return { ok: true, plan: { steps } }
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

  return checkPlan(steps)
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
  if (arg !== null && typeof arg === "object") return "inDays" in arg ? addDays(today, arg.inDays) : arg
  if (step.action !== "setValue") return arg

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

// The option of a tax field that a tax named by the person means: the one with that rate in its
// name, or with those words.
export function findTax(
  wanted: string,
  options: readonly { value: string; label: string }[],
): { value: string } | { problem: string } {
  const rate = /^(\d+(?:\.\d+)?)\s*%$/.exec(wanted.trim())?.[1]
  const words = wanted.toLowerCase().split(/\s+/).filter(Boolean)
  const found = options.filter(({ label }) =>
    rate !== undefined
      ? Number(rate) === 0
        ? /^no tax$/i.test(label)
        : [...label.matchAll(/\d+(?:\.\d+)?/g)].some(([number]) => Number(number) === Number(rate))
      : words.every((word) => label.toLowerCase().split(/[\s()]+/).includes(word)),
  )
  const exact = found.filter(({ label }) => label.toLowerCase() === wanted.trim().toLowerCase())
  const [match, another] = exact.length ? exact : found
  if (!match) return { problem: `There's no ${wanted} tax. Add it in Settings, Taxes, then ask again.` }
  if (another) return { problem: `More than one tax matches ${wanted}: ${found.map(({ label }) => label).join(", ")}.` }
  return { value: match.value }
}

// Splits a plan around each press, so the runner can wait for what it needs: a button that shows up
// once the fields before it are saved, or the page after it.
export function segments(steps: PlanStep[]): PlanStep[][] {
  const parts: PlanStep[][] = [[]]
  for (const step of steps) {
    // A step that's resolved when the plan gets to it stands alone too.
    const moves = step.action === "press" || step.action === "run" || Boolean(step.resolve)
    if (moves) parts.push([])
    parts[parts.length - 1].push(step)
    if (moves) parts.push([])
  }
  return parts.filter((part) => part.length > 0)
}
