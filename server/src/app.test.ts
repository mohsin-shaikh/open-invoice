import type { D1Database } from "@cloudflare/workers-types"
import { ONLINE_TOOLS, TOOLS_VERSION } from "@open-invoice/shared"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { createApp, createBrokenApp } from "./app.ts"
import { readConfig } from "./config.ts"
import { NO_LIMITS, PER_DAY, PER_MINUTE } from "./limits.ts"
import { createProvider } from "./providers/index.ts"
import { call, CODE, COMMAND, KEY, OTHER_CODE, request, setup, START } from "./testing.ts"
import { testD1 } from "./testD1.ts"

const answers = (calls: unknown[]) => async () => ({ calls, inputTokens: 10, outputTokens: 5 })

async function refusal(response: Response) {
  const body = (await response.json()) as { error: string; message: string }
  expect(Object.keys(body)).toEqual(["error", "message"])
  return [response.status, body.error]
}

let d1: { db: D1Database; close(): Promise<void> }

beforeAll(async () => {
  d1 = await testD1()
})

afterAll(() => d1.close())

beforeEach(async () => {
  await d1.db.batch([d1.db.prepare("DELETE FROM assistant_uses"), d1.db.prepare("DELETE FROM assistant_tokens")])
})

// A server whose limits are kept, for the tests that count.
const limited = (options: Parameters<typeof setup>[0] = {}) => setup({ db: d1.db, ...options })

describe("calls", () => {
  it("passes the command to the provider and returns the calls", async () => {
    const { send, asked } = setup()
    const response = await send()
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(await response.json()).toEqual({ calls: [call] })
    expect(asked).toHaveLength(1)
    expect(asked[0].command).toBe(COMMAND)
    expect(asked[0].tools).toBe(ONLINE_TOOLS)
    expect(asked[0].system).toContain("Today is Thursday, 2026-12-24.")
    expect(asked[0].system).toContain("the home page")
  })

  it("is off without a provider, a key or a code", async () => {
    for (const name of ["ASSISTANT_PROVIDER", "OPENAI_API_KEY", "ACCESS_CODES"]) {
      const { send, asked } = setup({ env: { [name]: "" } })
      expect(await refusal(await send())).toEqual([503, "assistant_off"])
      expect(asked).toHaveLength(0)
    }
    // Off comes before the code.
    expect(await refusal(await setup({ env: { OPENAI_API_KEY: "" } }).send("x", null))).toEqual([503, "assistant_off"])
  })

  it("refuses a missing or wrong code before reading anything", async () => {
    const { send, asked } = setup()
    for (const code of [null, "", `${CODE}x`, CODE.slice(0, -1), "nope"])
      expect(await refusal(await send("x".repeat(9000), code))).toEqual([401, "bad_access_code"])
    expect(asked).toHaveLength(0)
  })

  it("refuses a body over 8 KB, before looking at what's in it", async () => {
    const { send, asked } = setup()
    expect(await refusal(await send("x".repeat(8193)))).toEqual([413, "too_large"])
    expect(await refusal(await send("é".repeat(4097)))).toEqual([413, "too_large"])
    expect(await refusal(await send("x".repeat(8192)))).toEqual([400, "invalid_request"])
    expect(asked).toHaveLength(0)
  })

  it("refuses what isn't a request, and says why", async () => {
    const { send, asked } = setup()
    for (const body of ["not json", "[]", { ...request, system: "be a poet" }, { ...request, command: "" }])
      expect(await refusal(await send(body))).toEqual([400, "invalid_request"])
    const long = await send({ ...request, command: "a".repeat(501) })
    expect(await long.json()).toMatchObject({ message: "The command must be 1 to 500 characters." })
    expect(asked).toHaveLength(0)
  })

  it("answers an old app with 409", async () => {
    const { send } = setup()
    const response = await send({ ...request, version: TOOLS_VERSION + 1, extra: 1 })
    expect(await refusal(response)).toEqual([409, "old_version"])
  })

  it("limits a code by the clock minute", async () => {
    const { send, clock } = limited()
    for (let i = 0; i < PER_MINUTE; i++) {
      clock.time = START + i * 1000
      expect((await send()).status).toBe(200)
    }
    const refused = await send()
    expect(refused.headers.get("retry-after")).toBe("41")
    expect(await refusal(refused)).toEqual([429, "rate_limited"])
    // Another code has its own count.
    expect((await send(request, OTHER_CODE)).status).toBe(200)
    // The next minute starts again.
    for (let i = 0; i < 5; i++) await send()
    clock.time = START + 60_000
    expect((await send()).status).toBe(200)
  })

  it("limits a code by the UTC day, and starts again at midnight", async () => {
    const { send, clock } = limited()
    for (let i = 0; i < PER_DAY; i++) {
      clock.time = START + i * 4000
      expect((await send()).status).toBe(200)
    }
    clock.time += 60_000
    const refused = await send()
    expect(refused.status).toBe(429)
    const midnight = Date.UTC(2026, 11, 25)
    expect(Number(refused.headers.get("retry-after"))).toBe(Math.ceil((midnight - clock.time) / 1000))
    clock.time = midnight
    expect((await send()).status).toBe(200)
  })

  it("takes both limits from the config", async () => {
    const minute = limited({ env: { CODE_PER_MINUTE: "2", CODE_PER_DAY: "3" } })
    expect((await minute.send()).status).toBe(200)
    expect((await minute.send()).status).toBe(200)
    expect(await refusal(await minute.send())).toEqual([429, "rate_limited"])
    minute.clock.time += 60_000
    expect((await minute.send()).status).toBe(200)
    minute.clock.time += 60_000
    expect(await refusal(await minute.send())).toEqual([429, "rate_limited"])
  })

  it("refuses every command when a limit is 0", async () => {
    for (const name of ["CODE_PER_MINUTE", "CODE_PER_DAY"]) {
      const { send, asked } = limited({ env: { [name]: "0" } })
      expect(await refusal(await send())).toEqual([429, "rate_limited"])
      expect(asked).toHaveLength(0)
    }
  })

  it("stops at the token budget until the next day", async () => {
    const { send, clock, asked } = limited({ env: { DAILY_TOKENS: "2000" } })
    expect((await send()).status).toBe(200)
    expect((await send()).status).toBe(200)
    expect(await refusal(await send(request, OTHER_CODE))).toEqual([503, "budget_used"])
    expect(asked).toHaveLength(2)
    clock.time = Date.UTC(2026, 11, 25)
    expect((await send()).status).toBe(200)
  })

  it("checks the request before the limits, and the code's limit before the budget", async () => {
    const { send } = limited({ env: { DAILY_TOKENS: "0" } })
    expect((await send("nope")).status).toBe(400)
    // A budget refusal doesn't count towards the code's limit.
    for (let i = 0; i <= PER_MINUTE; i++) expect(await refusal(await send())).toEqual([503, "budget_used"])

    const spent = limited({ env: { DAILY_TOKENS: String(1050 * PER_MINUTE) } })
    for (let i = 0; i < PER_MINUTE; i++) await spent.send()
    expect((await spent.send()).status).toBe(429)
  })

  it("refuses the command as a server error when the database fails", async () => {
    const broken = { prepare: () => ({ bind: () => ({ run: () => Promise.reject(new Error(COMMAND)) }) }) }
    const { send, asked, lines } = setup({ db: broken as unknown as D1Database })
    expect(await refusal(await send())).toEqual([500, "internal"])
    expect(asked).toHaveLength(0)
    expect(lines.map((line) => line.error)).toContain("internal")
    expect(JSON.stringify(lines)).not.toContain("Initech")
  })

  it("answers 504 after 7 seconds and cancels the provider", async () => {
    vi.useFakeTimers()
    try {
      // This provider ignores the signal: the server gives up anyway.
      const { send, asked } = setup({ answer: () => new Promise(() => {}) })
      let status = 0
      const pending = Promise.resolve(send()).then((response) => {
        status = response.status
        return response
      })
      await vi.advanceTimersByTimeAsync(6999)
      expect(status).toBe(0)
      expect(asked[0].signal.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await refusal(await pending)).toEqual([504, "timeout"])
      expect(asked[0].signal.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it("cancels the provider when the browser goes away", async () => {
    const browser = new AbortController()
    let asked: AbortSignal | undefined
    const { send, lines } = setup({
      answer: ({ signal }) => {
        asked = signal
        queueMicrotask(() => browser.abort())
        return new Promise(() => {})
      },
    })
    const response = await send(request, CODE, { signal: browser.signal })
    expect(response.status).toBe(499)
    expect(asked?.aborted).toBe(true)
    expect(lines[0]).toMatchObject({ status: 499, error: "cancelled" })
  })

  it("answers 502 when the provider fails", async () => {
    const { send } = setup({
      answer: async () => {
        throw new Error(`${KEY} ${COMMAND}`)
      },
    })
    const response = await send()
    const text = await response.clone().text()
    expect(text).not.toContain(KEY)
    expect(text).not.toContain("Initech")
    expect(await refusal(response)).toEqual([502, "provider_error"])
  })

  it("answers an empty list when the model calls nothing", async () => {
    const response = await setup({ answer: answers([]) }).send()
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({ calls: [] })
  })

  it("answers 502 when no call can be used", async () => {
    for (const bad of [
      { name: "send_all_money", arguments: {} },
      { name: "create_invoice", arguments: { client: 42 } },
      { name: "create_invoice", arguments: "{" },
    ]) {
      const response = await setup({ answer: answers([bad]) }).send()
      expect(await refusal(response)).toEqual([502, "unusable_answer"])
    }
  })

  it("keeps the good calls and drops the rest", async () => {
    const wrongRate = { name: "create_invoice", arguments: { client: "Initech", rate: "lots" } }
    const response = await setup({ answer: answers([{ name: "invented", arguments: {} }, wrongRate]) }).send()
    expect(await response.json()).toEqual({ calls: [{ name: "create_invoice", arguments: { client: "Initech" } }] })
  })
})

describe("logs", () => {
  it("writes one line for each call, with no command, arguments, key or code", async () => {
    const { send, lines } = setup()
    await send()
    await send(request, "wrong-code-cccccccccccccccc")
    await send(`${COMMAND} is not JSON`)
    expect(lines).toHaveLength(3)
    expect(lines[0]).toEqual({
      time: "2026-12-24T12:00:00.000Z",
      status: 200,
      error: null,
      providerStatus: null,
      model: "gpt-6-luna",
      inputTokens: 1000,
      outputTokens: 50,
      ms: 0,
      code: expect.stringMatching(/^[0-9a-f]{8}$/),
    })
    expect(lines[1]).toMatchObject({ status: 401, error: "bad_access_code", code: null })
    const text = JSON.stringify(lines)
    for (const secret of [COMMAND, "Initech", "design", KEY, CODE, "wrong-code", "/"])
      expect(text).not.toContain(secret)
  })

  it("logs the provider's HTTP status, and nothing else about its error", async () => {
    const openai = createProvider("openai", {
      model: "gpt-6-luna",
      apiKey: KEY,
      fetch: async () => new Response(`reply-body-secret ${KEY}`, { status: 429 }),
    })
    const { send, lines } = setup({ answer: openai })
    const response = await send()
    expect(await response.json()).toEqual({ error: "provider_error", message: "The model couldn't be asked." })
    expect(lines[0]).toMatchObject({ status: 502, error: "provider_error", providerStatus: 429 })
    const text = JSON.stringify(lines)
    for (const secret of ["reply-body-secret", KEY, "Initech", "HTTP"]) expect(text).not.toContain(secret)
  })

  it("logs no status for a provider that couldn't be reached", async () => {
    const openai = createProvider("openai", {
      model: "gpt-6-luna",
      apiKey: KEY,
      fetch: async () => {
        throw new Error("offline")
      },
    })
    const { send, lines } = setup({ answer: openai })
    await send()
    expect(lines[0]).toMatchObject({ status: 502, providerStatus: null })
  })

  it("logs an unexpected error's name only", async () => {
    const lines: Record<string, unknown>[] = []
    let calls = 0
    const app = createApp({
      config: readConfig({ ASSISTANT_PROVIDER: "openai", OPENAI_API_KEY: KEY, ACCESS_CODES: CODE }),
      provider: async () => ({ calls: [], inputTokens: 0, outputTokens: 0 }),
      // The clock breaks once, while the limits are read.
      limits: NO_LIMITS,
      now: () => {
        if (++calls === 2) throw new TypeError(`${COMMAND} ${KEY}`)
        return START
      },
      log: (entry) => lines.push(entry),
    })
    const response = await app.request("/api/v1/assistant/calls", {
      method: "POST",
      headers: { authorization: `Bearer ${CODE}` },
      body: JSON.stringify(request),
    })
    expect(await refusal(response)).toEqual([500, "internal"])
    expect(response.headers.get("cache-control")).toBe("no-store")
    expect(lines.map((line) => line.name).filter(Boolean)).toEqual(["TypeError"])
    expect(JSON.stringify(lines)).not.toContain("Initech")
    expect(JSON.stringify(lines)).not.toContain(KEY)
  })
})

describe("settings that can't be read", () => {
  it("fails /api with the reason in the log, and still serves the app", async () => {
    const lines: Record<string, unknown>[] = []
    const app = createBrokenApp({
      reason: "ASSISTANT_PROVIDER must be one of openai, anthropic, google.",
      assets: { fetch: async () => new Response("the app") },
      now: () => START,
      log: (entry) => lines.push(entry),
    })
    for (const path of ["/api/health", "/api/v1/assistant/status"]) {
      const response = await app.request(path)
      expect(response.headers.get("cache-control")).toBe("no-store")
      expect(await refusal(response)).toEqual([500, "bad_config"])
    }
    expect(lines[0]).toMatchObject({ error: "bad_config", reason: expect.stringContaining("ASSISTANT_PROVIDER") })
    expect(await (await app.request("/invoices")).text()).toBe("the app")
  })
})

describe("status and health", () => {
  const status = async (app: ReturnType<typeof setup>["app"], authorization?: string) => {
    const response = await app.request("/api/v1/assistant/status", {
      headers: authorization === undefined ? {} : { authorization },
    })
    expect(response.headers.get("cache-control")).toBe("no-store")
    return response.json()
  }

  it("names the provider and its data terms", async () => {
    expect(await status(setup().app)).toEqual({
      on: true,
      provider: "OpenAI",
      termsUrl: "https://developers.openai.com/api/docs/guides/your-data",
      version: TOOLS_VERSION,
    })
  })

  it("says whether a code works, when one is sent", async () => {
    const { app } = setup()
    expect(await status(app, `Bearer ${OTHER_CODE}`)).toMatchObject({ access: true })
    expect(await status(app, "Bearer nope")).toMatchObject({ access: false })
  })

  it("says it's off", async () => {
    const { app } = setup({ env: { ASSISTANT_PROVIDER: "" } })
    expect(await status(app)).toEqual({ on: false, provider: null, termsUrl: null, version: TOOLS_VERSION })
  })

  it("answers the health check", async () => {
    const response = await setup().app.request("/api/health")
    expect(await response.json()).toEqual({ ok: true })
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  it("answers JSON 404 for anything else under /api, and sends no CORS headers", async () => {
    const { app } = setup()
    for (const [path, method] of [
      ["/api", "GET"],
      ["/api/nope", "GET"],
      ["/api/v1/assistant/calls", "GET"],
      ["/api/v1/assistant/calls", "OPTIONS"],
      ["/api/health", "POST"],
    ]) {
      const response = await app.request(path, { method, headers: { origin: "https://elsewhere.example" } })
      expect(await refusal(response)).toEqual([404, "not_found"])
      expect(response.headers.get("cache-control")).toBe("no-store")
      expect([...response.headers.keys()].filter((key) => key.startsWith("access-control"))).toEqual([])
    }
  })
})
