import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { fakeCaches } from "../../test/fakeCaches"
import type { NeedleReply } from "./needle.worker"

const session = vi.hoisted(() => ({ create: vi.fn() }))
vi.mock("onnxruntime-web/webgpu", () => ({
  env: { wasm: {} },
  Tensor: class {},
  InferenceSession: { create: session.create },
}))
vi.mock("./cact", () => ({ parseCact: () => ({ records: [0], config: { engram_slots: 1 } }), recordBytes: () => null }))
vi.mock("./weights", () => ({ buildWeights: () => new Uint8Array() }))
vi.mock("./tokenizer", () => ({ Tokenizer: class {} }))

let posted: NeedleReply[]

beforeEach(async () => {
  posted = []
  vi.stubGlobal("caches", fakeCaches().storage)
  vi.stubGlobal("postMessage", (message: NeedleReply) => posted.push(message))
  // Several threads are available.
  vi.stubGlobal("crossOriginIsolated", true)
  vi.resetModules()
  await import("./needle.worker")
})

afterEach(() => vi.unstubAllGlobals())

async function send(data: object) {
  ;(self.onmessage as unknown as (event: { data: object }) => void)({ data })
  await vi.waitFor(() => expect(posted.some((message) => message.type !== "progress")).toBe(true))
  return posted.filter((message) => message.type !== "progress")
}

const load = { type: "load", device: "cpu", avoidWebGpu: false, singleThread: false }

test("a thread of onnxruntime's keeps its own message handler", async () => {
  const own = () => {}
  self.onmessage = own
  vi.stubGlobal("name", "em-pthread")
  vi.resetModules()
  await import("./needle.worker")
  expect(self.onmessage).toBe(own)
})

describe("the worker's failures", () => {
  test("a download that fails isn't blamed on threads", async () => {
    vi.stubGlobal("fetch", async () => Promise.reject(new TypeError("offline")))
    expect((await send(load)).map((message) => message.type)).toEqual(["load-failed"])
    expect(session.create).not.toHaveBeenCalled()
  })

  test("a session that doesn't start on several threads is", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}"))
    session.create.mockRejectedValueOnce(new Error("no threads"))
    expect((await send(load)).map((message) => message.type)).toEqual(["threads-failed"])
  })

  test("download fetches the files and starts no session", async () => {
    const fetcher = vi.fn(async () => new Response("x"))
    vi.stubGlobal("fetch", fetcher)
    session.create.mockClear()
    const replies = await send({ type: "download", device: "cpu", avoidWebGpu: false })
    expect(replies.map((message) => message.type)).toEqual(["downloaded"])
    expect(fetcher).toHaveBeenCalledTimes(4)
    expect(session.create).not.toHaveBeenCalled()
  })
})
