// A server with a fake provider and a fake clock, for the tests. Its limits are kept only when it's
// given a database.

import type { D1Database } from "@cloudflare/workers-types"
import { TOOLS_VERSION } from "@open-invoice/shared"
import { createApp } from "./app.ts"
import { readConfig } from "./config.ts"
import { createLimits, NO_LIMITS } from "./limits.ts"
import type { Provider, ProviderAnswer, ProviderRequest } from "./providers/types.ts"
import type { Assets } from "./static.ts"

export const CODE = "test-code-aaaaaaaaaaaaaaaa"
export const OTHER_CODE = "test-code-bbbbbbbbbbbbbbbb"
export const KEY = "test-key-do-not-log"
export const COMMAND = "bill Initech 3 hours of design at 120"
export const START = Date.UTC(2026, 11, 24, 12, 0, 0)

export const request = { version: TOOLS_VERSION, command: COMMAND, page: "/", today: "2026-12-24" }

export const call = {
  name: "create_invoice",
  arguments: { client: "Initech", description: "design", quantity: 3, rate: 120 },
}

export function setup({
  env = {},
  answer = async () => ({ calls: [call], inputTokens: 1000, outputTokens: 50 }),
  db,
  assets,
}: {
  env?: Record<string, string>
  answer?: (request: ProviderRequest) => Promise<ProviderAnswer>
  db?: D1Database
  assets?: Assets
} = {}) {
  const clock = { time: START }
  const asked: ProviderRequest[] = []
  const lines: Record<string, unknown>[] = []
  const config = readConfig({
    ASSISTANT_PROVIDER: "openai",
    OPENAI_API_KEY: KEY,
    ACCESS_CODES: `${CODE},${OTHER_CODE}`,
    ...env,
  })
  const provider: Provider = (request) => {
    asked.push(request)
    return answer(request)
  }
  const now = () => clock.time
  const limits = db
    ? createLimits({
        db,
        dailyTokens: config.dailyTokens,
        perMinute: config.codePerMinute,
        perDay: config.codePerDay,
        now,
      })
    : NO_LIMITS
  const app = createApp({
    config,
    provider: config.assistant ? provider : null,
    limits,
    assets,
    now,
    log: (entry) => lines.push(entry),
  })
  const send = (body: unknown = request, code: string | null = CODE, init: RequestInit = {}) =>
    app.request("/api/v1/assistant/calls", {
      method: "POST",
      headers: code === null ? {} : { authorization: `Bearer ${code}` },
      body: typeof body === "string" ? body : JSON.stringify(body),
      ...init,
    })
  return { app, clock, asked, lines, send }
}
