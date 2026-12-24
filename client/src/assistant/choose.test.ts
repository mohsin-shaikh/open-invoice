import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { createChoice } from "./choice"
import { createPlanner, PAUSE_MS, type PlanError } from "./choose"
import { askServer, type HostedCause } from "./hosted"
import type { Planner } from "./runner"

const page = { path: "/next/clients", labels: ["Actions for Initech: press", "New client: press"] }
const today = new Date(2026, 11, 24, 12)
const call = { name: "create_invoice", arguments: { client: "Acme", description: "logo", rate: 100 } }

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers })

type Fetch = (url: string, init: RequestInit) => Promise<Response>

function setup(fetcher: Fetch = async () => json({ calls: [call] }), { ready = true, downloaded = true } = {}) {
  const choice = createChoice()
  choice.setCode("secret-code")
  choice.setModel("online")
  const sent = vi.fn(fetcher)
  const needle = vi.fn<Planner>(async () => ({ read: { ok: true, plan: { say: "from Needle" } }, replies: [], generateMs: [] }))
  let time = 0
  const planner = createPlanner({
    choice,
    needle: { planner: needle, ready: () => ready, downloaded: async () => downloaded },
    provider: async () => "Example AI",
    ask: (code, signal) => askServer(code, { signal, fetcher: sent as unknown as typeof fetch }),
    now: () => time,
  })
  const plan = (command = "bill Acme 100 for logo", signal?: AbortSignal) =>
    planner(command, page, { today, signal, onEvent: () => {} })
  return { choice, sent, needle, plan, wait: (ms: number) => (time += ms) }
}

beforeEach(() => createChoice().setModel(null))

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const failures: [string, HostedCause, Fetch][] = [
  ["the network fails", "unreachable", async () => Promise.reject(new TypeError("failed"))],
  ["401", "access", async () => json({ error: "bad_access_code" }, 401)],
  ["409", "version", async () => json({ error: "old_version" }, 409)],
  ["429", "limit", async () => json({ error: "rate_limited" }, 429)],
  ["500", "server", async () => json({}, 500)],
  ["503", "server", async () => json({ error: "assistant_off" }, 503)],
  ["a 400", "reply", async () => json({ error: "invalid_request" }, 400)],
  ["a static host's page", "reply", async () => new Response("<!doctype html>")],
  ["no list of calls", "reply", async () => json({ calls: "all" })],
  ["only calls it can't use", "reply", async () => json({ calls: [{ name: "drop_tables" }] })],
]

describe("choosing the model", () => {
  test.each(failures)("when %s, Needle plans the whole command once", async (_, cause, fetcher) => {
    const { plan, sent, needle } = setup(fetcher)
    const planned = await plan()
    expect(sent).toHaveBeenCalledTimes(1)
    expect(needle).toHaveBeenCalledTimes(1)
    expect(needle.mock.calls[0][0]).toBe("bill Acme 100 for logo")
    expect(planned.by).toEqual({ model: "device", fallback: cause })
  })

  test("offline is told apart from an unreachable server", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const { plan } = setup(async () => Promise.reject(new TypeError("failed")))
    expect((await plan()).by).toEqual({ model: "device", fallback: "offline" })
  })

  test("reconnecting is noticed at once, with no pause", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const { plan, sent } = setup(async () => {
      if (!navigator.onLine) throw new TypeError("failed")
      return json({ calls: [call] })
    })
    expect((await plan()).by).toEqual({ model: "device", fallback: "offline" })
    online.mockReturnValue(true)
    expect((await plan()).by).toEqual({ model: "online", provider: "Example AI" })
    expect(sent).toHaveBeenCalledTimes(2)
  })

  test("a reply that takes over 8 seconds, headers or body, is a timeout", async () => {
    vi.useFakeTimers()
    const hanging = async () => ({ ok: true, text: () => new Promise<string>(() => {}) }) as Response
    for (const fetcher of [() => new Promise<Response>(() => {}), hanging]) {
      const { plan, needle } = setup(fetcher)
      const planned = plan()
      await vi.advanceTimersByTimeAsync(7999)
      expect(needle).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect((await planned).by).toEqual({ model: "device", fallback: "timeout" })
      expect(needle).toHaveBeenCalledTimes(1)
    }
  })

  test("sends the code as a header and says who planned", async () => {
    const { plan, sent, needle } = setup()
    const planned = await plan()
    expect(planned.by).toEqual({ model: "online", provider: "Example AI" })
    expect(planned.calls).toEqual([call])
    const [url, init] = sent.mock.calls[0]
    expect(url).toBe("/api/v1/assistant/calls")
    expect(new Headers(init.headers).get("authorization")).toBe("Bearer secret-code")
    expect(needle).not.toHaveBeenCalled()
  })

  test("no tool fitting is an answer", async () => {
    const { plan, needle } = setup(async () => json({ calls: [] }))
    const planned = await plan("tell me a joke")
    expect(planned.read).toEqual({ ok: true, plan: { say: "I can't do that here yet." } })
    expect(needle).not.toHaveBeenCalled()
  })

  test("leaves the server alone for 60 seconds, still saying why", async () => {
    const { plan, sent, wait } = setup(async () => json({}, 500))
    await plan()
    wait(PAUSE_MS - 1)
    expect((await plan()).by).toEqual({ model: "device", fallback: "server" })
    expect(sent).toHaveBeenCalledTimes(1)
    wait(1)
    await plan()
    expect(sent).toHaveBeenCalledTimes(2)
  })

  test("waits for Retry-After after a 429 when that's longer", async () => {
    const { plan, sent, wait } = setup(async () => json({}, 429, { "retry-after": "300" }))
    await plan()
    wait(299_999)
    await plan()
    expect(sent).toHaveBeenCalledTimes(1)
    wait(1)
    await plan()
    expect(sent).toHaveBeenCalledTimes(2)
  })

  test("a new code or a new choice ends the pause", async () => {
    const { plan, sent, choice } = setup(async () => json({}, 401))
    await plan()
    choice.setCode("another")
    await plan()
    expect(sent).toHaveBeenCalledTimes(2)
    choice.setModel("device")
    choice.setModel("online")
    await plan()
    expect(sent).toHaveBeenCalledTimes(3)
    choice.setKeepOffline(true)
    await plan()
    expect(sent).toHaveBeenCalledTimes(3)
  })

  test("sends nothing before a choice, with the device chosen, or with no code", async () => {
    const { plan, sent, needle, choice } = setup()
    choice.setModel(null)
    await expect(plan()).rejects.toThrow("Choose which model")
    await expect(plan("clients")).rejects.toThrow("Choose which model")
    expect(needle).not.toHaveBeenCalled()
    choice.setModel("device")
    expect((await plan()).by).toEqual({ model: "device" })
    choice.setModel("online")
    choice.setCode("")
    expect((await plan()).by).toEqual({ model: "device", fallback: "access" })
    expect(sent).not.toHaveBeenCalled()
  })

  test("a command that only asks for a page uses no model", async () => {
    const { plan, sent, needle } = setup()
    expect((await plan("invoices")).by).toEqual({ model: "none" })
    expect(sent).not.toHaveBeenCalled()
    expect(needle).not.toHaveBeenCalled()
  })

  test("Stop ends the request without trying Needle, and pauses nothing", async () => {
    let answer!: (response: Response) => void
    const { plan, sent, needle } = setup(() => new Promise((resolve) => (answer = resolve)))
    const controller = new AbortController()
    const planned = plan(undefined, controller.signal)
    controller.abort()
    await expect(planned).rejects.toMatchObject({ name: "AbortError" })
    expect(sent.mock.calls[0][1].signal!.aborted).toBe(true)
    answer(json({ calls: [call] }))
    expect(needle).not.toHaveBeenCalled()
    void plan()
    expect(sent).toHaveBeenCalledTimes(2)
  })

  test("offline without the model on this computer says so", async () => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false)
    const { plan, needle } = setup(async () => Promise.reject(new TypeError()), { ready: false, downloaded: false })
    const error = await plan().catch((caught: PlanError) => caught)
    expect((error as PlanError).message).toBe(
      "The offline model isn't on this computer, and you're offline. See Settings → Assistant.",
    )
    expect(needle).not.toHaveBeenCalled()
  })
})
