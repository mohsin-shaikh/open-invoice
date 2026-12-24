import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { askServer, type HostedCause } from "./hosted"
import { createPlanner, type PlanError } from "./planner"
import { createSetup } from "./setup"

const page = { path: "/clients", labels: ["Actions for Initech: press", "New client: press"] }
const today = new Date(2026, 11, 24, 12)
const call = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 100 } }

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

type Fetch = (url: string, init: RequestInit) => Promise<Response>

function setup(fetcher: Fetch = async () => json({ calls: [call] })) {
  const saved = createSetup()
  saved.turnOn("secret-code")
  const sent = vi.fn(fetcher)
  const onEvent = vi.fn()
  const planner = createPlanner({
    setup: saved,
    provider: async () => "Example AI",
    ask: (code, signal) => askServer(code, { signal, fetcher: sent as unknown as typeof fetch }),
  })
  const plan = (command = "bill Acme 100 for logo", signal?: AbortSignal) =>
    planner(command, page, { today, signal, onEvent })
  return { saved, sent, plan, onEvent }
}

const failed = (plan: Promise<unknown>) =>
  plan.then(
    () => {
      throw new Error("It planned.")
    },
    (error: PlanError) => error,
  )

beforeEach(() => createSetup().turnOff())

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const REACH = "The assistant's server can't be reached. Try again in a moment."
const ACCESS = "Your access code wasn't accepted. Check it in Settings → Assistant."
const VERSION = "The app and the server are different versions. Reload the page, then try again."
const SERVER = "The assistant's server had a problem. Try again in a moment."
const UNUSABLE = "The assistant's answer couldn't be used. Try saying it another way."
const OFF = "The assistant is turned off on this server."
const LIMIT = "You've reached the assistant's limit. Try again later."

const failures: [string, HostedCause, string, Fetch][] = [
  ["the network fails", "unreachable", REACH, async () => Promise.reject(new TypeError("failed"))],
  ["401", "access", ACCESS, async () => json({ error: "bad_access_code" }, 401)],
  ["409", "version", VERSION, async () => json({ error: "old_version" }, 409)],
  ["429", "limit", LIMIT, async () => json({ error: "rate_limited" }, 429)],
  ["the day's budget is used", "limit", LIMIT, async () => json({ error: "budget_used" }, 503)],
  ["it's turned off", "off", OFF, async () => json({ error: "assistant_off" }, 503)],
  ["500", "server", SERVER, async () => json({}, 500)],
  ["a 502 page", "server", SERVER, async () => new Response("<!doctype html>", { status: 502 })],
  ["the provider fails", "server", SERVER, async () => json({ error: "provider_error" }, 502)],
  [
    "the model is too slow",
    "timeout",
    "The assistant took too long to answer. Try again.",
    async () => json({ error: "timeout" }, 504),
  ],
  ["the model's answer is unusable", "reply", UNUSABLE, async () => json({ error: "unusable_answer" }, 502)],
  ["a 400", "reply", UNUSABLE, async () => json({ error: "invalid_request" }, 400)],
  ["a static host's page", "reply", UNUSABLE, async () => new Response("<!doctype html>")],
  ["no list of calls", "reply", UNUSABLE, async () => json({ calls: "all" })],
  ["only calls it can't use", "reply", UNUSABLE, async () => json({ calls: [{ name: "drop_tables" }] })],
]

describe("planning a command", () => {
  test.each(failures)("when %s, it asks once and says so", async (_, reason, message, fetcher) => {
    const { plan, sent } = setup(fetcher)
    expect(await failed(plan())).toMatchObject({ name: "PlanError", reason, message })
    expect(sent).toHaveBeenCalledTimes(1)
  })

  test("offline is told apart from an unreachable server", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const { plan } = setup(async () => Promise.reject(new TypeError("failed")))
    expect(await failed(plan())).toMatchObject({
      reason: "offline",
      message: "You're offline, so the assistant isn't available. The rest of the app still works.",
    })
  })

  test("a command can be sent again at once", async () => {
    let ok = false
    const { plan, sent } = setup(async () => (ok ? json({ calls: [call] }) : json({}, 500)))
    await failed(plan())
    ok = true
    expect((await plan()).by).toEqual({ model: "online", provider: "Example AI" })
    expect(sent).toHaveBeenCalledTimes(2)
  })

  test.each([
    ["1", "in 1 second"],
    ["45", "in 45 seconds"],
    ["61", "in 2 minutes"],
    ["7200", "in 2 hours"],
  ])("says when to try again after Retry-After: %s", async (seconds, when) => {
    const { plan } = setup(async () => json({}, 429, { "retry-after": seconds }))
    expect((await failed(plan())).message).toBe(`You've reached the assistant's limit. Try again ${when}.`)
  })

  test("a reply that takes over 8 seconds, headers or body, is a timeout", async () => {
    vi.useFakeTimers()
    const hanging = async () => ({ ok: true, text: () => new Promise<string>(() => {}) }) as Response
    for (const fetcher of [() => new Promise<Response>(() => {}), hanging]) {
      const { plan } = setup(fetcher)
      let error: PlanError | undefined
      void failed(plan()).then((found) => (error = found))
      await vi.advanceTimersByTimeAsync(7999)
      expect(error).toBeUndefined()
      await vi.advanceTimersByTimeAsync(1)
      expect(error).toMatchObject({ reason: "timeout" })
    }
  })

  test("sends the code as a header and says who planned", async () => {
    const { plan, sent } = setup()
    const planned = await plan()
    expect(planned.by).toEqual({ model: "online", provider: "Example AI" })
    expect(planned.calls).toEqual([call])
    const [url, init] = sent.mock.calls[0]
    expect(url).toBe("/api/v1/assistant/calls")
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer secret-code")
  })

  test("no tool fitting is an answer", async () => {
    const { plan } = setup(async () => json({ calls: [] }))
    const planned = await plan("tell me a joke")
    expect(planned.read).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
  })

  test("sends nothing until it's turned on", async () => {
    const { plan, sent, saved } = setup()
    saved.turnOff()
    await expect(plan()).rejects.toThrow("Turn on the assistant first")
    await expect(plan("clients")).rejects.toThrow("Turn on the assistant first")
    expect(sent).not.toHaveBeenCalled()
  })

  test("a command that only asks for a page uses no model, offline too", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const { plan, sent, onEvent } = setup(async () => Promise.reject(new TypeError()))
    expect((await plan("invoices")).by).toEqual({ model: "none" })
    expect(sent).not.toHaveBeenCalled()
    expect(onEvent).not.toHaveBeenCalled()
  })

  test("Stop ends the request", async () => {
    let answer!: (response: Response) => void
    const { plan, sent } = setup(() => new Promise((resolve) => (answer = resolve)))
    const controller = new AbortController()
    const planned = plan(undefined, controller.signal)
    controller.abort()
    await expect(planned).rejects.toMatchObject({ name: "AbortError" })
    expect(sent.mock.calls[0][1].signal!.aborted).toBe(true)
    answer(json({ calls: [call] }))
  })
})
