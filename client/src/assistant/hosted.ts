// Plans a command with the hosted model, through our server. What leaves the computer is built here
// and nowhere else: see docs/phase-9.md, "What leaves the computer".

import { checkCalls, ONLINE_TOOLS, TOOLS_VERSION, type CallsRequest, type ToolCall } from "@open-invoice/shared"
import type { PageContext } from "./page.ts"
import { isoDay } from "./plan.ts"
import { planCommand, type Planned } from "./planCommand.ts"

export type AskHosted = (request: CallsRequest) => Promise<ToolCall[]>

// The kind of page that's open: anything that isn't a plain word, such as a record's ID, is ":id".
const template = (path: string) =>
  path
    .replace(/\/+/g, "/")
    .replace(/(?<=.)\/$/, "")
    .split("/")
    .map((segment) => (/^[a-z-]*$/.test(segment) ? segment : ":id"))
    .join("/")

export function callsRequest(command: string, page: PageContext, today: Date): CallsRequest {
  return { version: TOOLS_VERSION, command: command.trim(), page: template(page.path), today: isoDay(today) }
}

// What ask throws is thrown on.
export function planWithHosted(
  command: string,
  page: PageContext,
  ask: AskHosted,
  { today, lastClient }: { today?: Date; lastClient?: string } = {},
): Promise<Planned> {
  return planCommand(command, page, (day) => ask(callsRequest(command, page, day)), { today, lastClient })
}

export const HOSTED_TIMEOUT_MS = 8000

// Why the server's answer didn't arrive. Stop isn't one of these.
export type HostedCause =
  | "offline"
  | "unreachable"
  | "timeout"
  | "access"
  | "version"
  | "limit"
  | "off"
  | "server"
  | "reply"

export class HostedError extends Error {
  readonly reason: HostedCause
  // Seconds, from a 429's Retry-After.
  readonly retryAfter?: number

  constructor(reason: HostedCause, retryAfter?: number) {
    super(`The online assistant failed: ${reason}`)
    this.name = "HostedError"
    this.reason = reason
    this.retryAfter = retryAfter
  }
}

export type HostedOptions = { signal?: AbortSignal; fetcher?: typeof fetch; timeout?: number }

const stopped = () => new DOMException("Stopped", "AbortError")

function headers(code: string | undefined): Record<string, string> {
  if (!code) return {}
  // A header can't carry it, so it can't be a code the server knows.
  if (/[^\t\x20-\x7e\x80-\xff]/.test(code)) throw new HostedError("access")
  return { authorization: `Bearer ${code}` }
}

function retryAfter(value: string | null) {
  if (!value) return undefined
  const seconds = /^\d+$/.test(value) ? Number(value) : Math.ceil((Date.parse(value) - Date.now()) / 1000)
  return seconds > 0 ? seconds : undefined
}

// The server says which of its refusals a status is.
async function failureFor(response: Response) {
  const { status } = response
  if (status === 401) return new HostedError("access")
  if (status === 409) return new HostedError("version")
  if (status === 429) return new HostedError("limit", retryAfter(response.headers.get("retry-after")))
  if (status === 504) return new HostedError("timeout")
  if (status < 500) return new HostedError("reply")
  const body = (await response.json().catch(() => null)) as { error?: unknown } | null
  if (body?.error === "assistant_off") return new HostedError("off")
  if (body?.error === "budget_used") return new HostedError("limit")
  return new HostedError(body?.error === "unusable_answer" ? "reply" : "server")
}

// The JSON a request answers with, within one time limit for the whole reply.
async function request(
  url: string,
  init: RequestInit,
  { signal, fetcher = fetch, timeout = HOSTED_TIMEOUT_MS }: HostedOptions,
): Promise<unknown> {
  if (signal?.aborted) throw stopped()
  const controller = new AbortController()
  let fail!: (error: Error) => void
  const gaveUp = new Promise<never>((_, reject) => (fail = reject))
  const end = (error: Error) => {
    fail(error)
    controller.abort()
  }
  const stop = () => end(stopped())
  const timer = setTimeout(() => end(new HostedError("timeout")), timeout)
  signal?.addEventListener("abort", stop)
  const answer = async () => {
    let response: Response
    let text: string
    try {
      response = await fetcher(url, { ...init, signal: controller.signal, cache: "no-store" })
      if (!response.ok) throw await failureFor(response)
      text = await response.text()
    } catch (error) {
      if (error instanceof HostedError) throw error
      throw new HostedError(navigator.onLine === false ? "offline" : "unreachable")
    }
    try {
      return JSON.parse(text) as unknown
    } catch {
      // Such as a static host's HTML page.
      throw new HostedError("reply")
    }
  }
  try {
    return await Promise.race([answer(), gaveUp])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", stop)
  }
}

export function askServer(code: string, options: HostedOptions = {}): AskHosted {
  return async (body) => {
    const reply = await request(
      "/api/v1/assistant/calls",
      { method: "POST", headers: { "content-type": "application/json", ...headers(code) }, body: JSON.stringify(body) },
      options,
    )
    const list = (reply as { calls?: unknown } | null)?.calls
    if (!Array.isArray(list)) throw new HostedError("reply")
    const { calls, dropped } = checkCalls(list, ONLINE_TOOLS)
    if (!calls.length && dropped) throw new HostedError("reply")
    return calls
  }
}

export type HostedStatus = {
  on: boolean
  provider: string | null
  termsUrl: string | null
  // Whether the code that was sent is one the server knows.
  access?: boolean
}

export async function hostedStatus(code?: string, options: HostedOptions = {}): Promise<HostedStatus> {
  const reply = (await request("/api/v1/assistant/status", { headers: headers(code) }, options)) as Record<
    string,
    unknown
  > | null
  if (typeof reply?.on !== "boolean") throw new HostedError("reply")
  const { on, provider, termsUrl, access } = reply
  return {
    on,
    provider: typeof provider === "string" ? provider : null,
    termsUrl: typeof termsUrl === "string" && termsUrl.startsWith("https://") ? termsUrl : null,
    ...(typeof access === "boolean" ? { access } : {}),
  }
}

let name: string | null = null

// The provider's name for replies, asked for once a visit.
export async function providerName() {
  name ??= (await hostedStatus(undefined, { timeout: 2000 }).catch(() => null))?.provider ?? null
  return name
}
