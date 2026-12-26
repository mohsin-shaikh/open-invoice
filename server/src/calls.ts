// POST /api/v1/assistant/calls: one command in, the tool calls out.

import { checkCalls, ONLINE_TOOLS, readCallsRequest, type CallsReply, type CallsRequest } from "@open-invoice/shared"
import type { Context } from "hono"
import { readBody } from "./body.ts"
import type { Limits } from "./limits.ts"
import { systemText } from "./prompt.ts"
import { ProviderError } from "./providers/http.ts"
import type { Provider, ProviderAnswer } from "./providers/types.ts"

export const BODY_MAX = 8 * 1024
export const PROVIDER_TIMEOUT_MS = 7000

export type Log = (entry: Record<string, unknown>) => void

export type CallsDeps = {
  provider: Provider | null
  model: string | null
  checkAccess: (authorization: string | undefined) => string | null
  limits: Limits
  now: () => number
  log: Log
}

type Status = 400 | 401 | 409 | 413 | 429 | 499 | 500 | 502 | 503 | 504

class Refusal extends Error {
  status: Status
  code: string
  retryAfter?: number
  providerStatus: number | null = null

  constructor(status: Status, code: string, message: string, retryAfter?: number) {
    super(message)
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

// Gives up after the time limit or when the browser goes away, even if the provider doesn't.
async function ask(provider: Provider, request: CallsRequest, browser: AbortSignal) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, PROVIDER_TIMEOUT_MS)
  const leave = () => controller.abort()
  browser.addEventListener("abort", leave)
  if (browser.aborted) leave()
  try {
    const aborted = new Promise<never>((_, reject) => {
      if (controller.signal.aborted) reject(new Error("aborted"))
      controller.signal.addEventListener("abort", () => reject(new Error("aborted")))
    })
    const answer = controller.signal.aborted
      ? aborted
      : provider({ system: systemText(request), command: request.command, tools: ONLINE_TOOLS, signal: controller.signal })
    return await Promise.race([answer, aborted])
  } catch (error) {
    if (timedOut) throw new Refusal(504, "timeout", "The model took too long to answer.")
    if (browser.aborted) throw new Refusal(499, "cancelled", "The request was cancelled.")
    const refusal = new Refusal(502, "provider_error", "The model couldn't be asked.")
    if (error instanceof ProviderError) refusal.providerStatus = error.status
    throw refusal
  } finally {
    clearTimeout(timer)
    browser.removeEventListener("abort", leave)
  }
}

export function callsHandler({ provider, model, checkAccess, limits, now, log }: CallsDeps) {
  return async (c: Context) => {
    const started = now()
    let code: string | null = null
    let answer: ProviderAnswer | undefined
    const record = (status: number, error: string | null, providerStatus: number | null = null) =>
      log({
        time: new Date(started).toISOString(),
        status,
        error,
        providerStatus,
        model,
        inputTokens: answer?.inputTokens ?? 0,
        outputTokens: answer?.outputTokens ?? 0,
        ms: now() - started,
        code: code?.slice(0, 8) ?? null,
      })

    try {
      // The order of these checks matters: nothing is read for someone without a code.
      if (!provider) throw new Refusal(503, "assistant_off", "The online assistant is off on this server.")
      code = checkAccess(c.req.header("authorization"))
      if (!code) throw new Refusal(401, "bad_access_code", "The access code is missing or wrong.")

      const text = await readBody(c.req.raw, BODY_MAX).catch(() => {
        throw new Refusal(400, "invalid_request", "The request couldn't be read.")
      })
      if (text === null) throw new Refusal(413, "too_large", "The request is too big.")
      let body: unknown
      try {
        body = JSON.parse(text)
      } catch {
        throw new Refusal(400, "invalid_request", "The request must be JSON.")
      }
      const read = readCallsRequest(body)
      if (!read.ok) {
        if (read.reason === "version")
          throw new Refusal(409, "old_version", "The app and the server are different versions. Reload the app.")
        throw new Refusal(400, "invalid_request", read.problem)
      }

      const taken = await limits.take(code)
      if (taken.refused === "rate")
        throw new Refusal(429, "rate_limited", "Too many commands with this access code.", taken.wait)
      if (taken.refused === "budget") throw new Refusal(503, "budget_used", "The server has used today's budget.")

      answer = await ask(provider, read.request, c.req.raw.signal)
      await limits.spend(answer.inputTokens + answer.outputTokens)
      const { calls, dropped } = checkCalls(answer.calls, ONLINE_TOOLS)
      if (!calls.length && dropped)
        throw new Refusal(502, "unusable_answer", "The model's answer couldn't be used.")
      record(200, null)
      return c.json({ calls } satisfies CallsReply)
    } catch (error) {
      if (!(error instanceof Refusal)) {
        record(500, "internal")
        throw error
      }
      record(error.status, error.code, error.providerStatus)
      if (error.retryAfter) c.header("Retry-After", String(error.retryAfter))
      // 499 isn't in Hono's list of statuses; nobody is left to read it anyway.
      return c.json({ error: error.code, message: error.message }, error.status as 400)
    }
  }
}
