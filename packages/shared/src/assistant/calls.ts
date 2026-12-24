// The request the browser sends for one command, the reply it gets back, and the checks both sides
// run on them. No DOM, Node or React here, so the app and the server can share it.

import { TOOLS, TOOLS_VERSION, type ToolCall, type ToolSchema } from "./tools.ts"

export const COMMAND_MAX = 500
export const CALLS_MAX = 10

export type CallsRequest = { version: number; command: string; page: string; today: string }
export type CallsReply = { calls: ToolCall[] }

export type ReadCallsRequest =
  | { ok: true; request: CallsRequest }
  | { ok: false; reason: "version" }
  | { ok: false; reason: "invalid"; problem: string }

type SchemaProperty = { type?: string; enum?: unknown[] }

const REQUEST_KEYS: readonly string[] = ["version", "command", "page", "today"]
const PAGE_PATTERN = /^\/(?:(?:[a-z-]+|:id)(?:\/(?:[a-z-]+|:id))*)?$/
const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const DECIMAL_PATTERN = /^-?\d+(?:\.\d+)?$/

const invalid = (problem: string) => ({ ok: false as const, reason: "invalid" as const, problem })

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key)

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null) return false
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const length = (text: string) => Array.from(text).length

function isCalendarDate(text: string) {
  const match = DATE_PATTERN.exec(text)
  if (!match) return false
  const [year, month, day] = match.slice(1).map(Number)
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

export function readCallsRequest(raw: unknown): ReadCallsRequest {
  if (!isPlainObject(raw)) return invalid("The request must be an object.")
  const { version } = raw
  if (typeof version === "number" && version !== TOOLS_VERSION) return { ok: false, reason: "version" }
  if (typeof version !== "number" || version !== TOOLS_VERSION) return invalid("The version must be the current one.")
  if (Object.keys(raw).some((key) => !REQUEST_KEYS.includes(key))) return invalid("The request has a field it doesn't use.")
  if (REQUEST_KEYS.some((key) => !hasOwn(raw, key))) return invalid("The request is missing a field.")

  const { command, page, today } = raw
  if (typeof command !== "string") return invalid("The command must be text.")
  const trimmed = command.trim()
  if (length(trimmed) < 1 || length(trimmed) > COMMAND_MAX)
    return invalid(`The command must be 1 to ${COMMAND_MAX} characters.`)
  if (typeof page !== "string" || page.length > 100 || !PAGE_PATTERN.test(page))
    return invalid("The page must be a page of the app, such as /invoices.")
  if (typeof today !== "string" || !isCalendarDate(today)) return invalid("The date must be a real day, as YYYY-MM-DD.")

  return { ok: true, request: { version, command: trimmed, page, today } }
}

// One value of one argument, or undefined when it's left out.
function checkValue(property: SchemaProperty, value: unknown): string | number | boolean | undefined {
  if (value === undefined || value === null || value === "") return undefined
  if (Array.isArray(property.enum)) return typeof value === "string" && property.enum.includes(value) ? value : undefined
  if (property.type === "string") {
    if (typeof value !== "string") return undefined
    const text = value.trim()
    return text === "" || length(text) > 500 ? undefined : text
  }
  if (property.type === "number") {
    if (typeof value === "number") return Number.isFinite(value) ? value : undefined
    if (typeof value !== "string") return undefined
    const text = value.trim()
    const number = Number(text)
    return DECIMAL_PATTERN.test(text) && Number.isFinite(number) ? number : undefined
  }
  if (property.type === "boolean") {
    if (typeof value === "boolean") return value
    return value === "true" ? true : value === "false" ? false : undefined
  }
  return undefined
}

// The arguments the tool's schema allows and the value fits, or undefined when a required one is missing.
function checkArguments(tool: ToolSchema, args: Record<string, unknown>) {
  const properties = tool.parameters.properties as Record<string, SchemaProperty>
  const required = tool.parameters.required as string[]
  const kept: Record<string, unknown> = {}
  for (const key of Object.keys(args)) {
    if (!hasOwn(properties, key)) continue
    const value = checkValue(properties[key], args[key])
    if (value !== undefined) kept[key] = value
  }
  return required.every((key) => hasOwn(kept, key)) ? kept : undefined
}

function checkCall(item: unknown, tools: readonly ToolSchema[]): ToolCall | undefined {
  try {
    if (!isPlainObject(item) || typeof item.name !== "string") return undefined
    const tool = tools.find((known) => known.name === item.name)
    if (!tool) return undefined
    const args = item.arguments ?? {}
    if (!isPlainObject(args)) return undefined
    const kept = checkArguments(tool, args)
    return kept ? { name: tool.name, arguments: kept } : undefined
  } catch {
    return undefined
  }
}

// What a model answered, checked: known tools and values of the right kind only, at most CALLS_MAX.
// Anything that isn't a list gives no calls and one dropped. The server and the browser pass
// ONLINE_TOOLS; the on-device model's answers are checked against TOOLS.
export function checkCalls(
  raw: unknown,
  tools: readonly ToolSchema[] = TOOLS,
): { calls: ToolCall[]; dropped: number } {
  if (!Array.isArray(raw)) return { calls: [], dropped: 1 }
  const calls: ToolCall[] = []
  let dropped = 0
  for (let i = 0; i < raw.length; i++) {
    const call = checkCall(raw[i], tools)
    if (call && calls.length < CALLS_MAX) calls.push(call)
    else dropped++
  }
  return { calls, dropped }
}
