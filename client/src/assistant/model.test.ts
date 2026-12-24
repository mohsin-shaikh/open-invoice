import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { fakeCaches } from "../test/fakeCaches"
import { AssistantModel } from "./model"
import { CACHE } from "./needle/files"
import type { NeedleReply, NeedleRequest } from "./needle/needle.worker"

class FakeWorker {
  static all: FakeWorker[] = []
  posted: (NeedleRequest | { type: "complete"; id: number })[] = []
  onmessage?: (event: { data: NeedleReply }) => void
  onerror?: () => void
  terminated = false
  constructor() {
    FakeWorker.all.push(this)
  }
  postMessage(message: NeedleRequest) {
    this.posted.push(message)
  }
  terminate() {
    this.terminated = true
  }
  reply(data: NeedleReply) {
    this.onmessage!({ data })
  }
}

let fake: ReturnType<typeof fakeCaches>

beforeEach(() => {
  FakeWorker.all = []
  fake = fakeCaches()
  vi.stubGlobal("Worker", FakeWorker)
  vi.stubGlobal("caches", fake.storage)
})

afterEach(() => vi.unstubAllGlobals())

describe("the model's worker", () => {
  test("after a load that failed, the next command tries again", async () => {
    const model = new AssistantModel()
    const first = model.complete("s", [], "q")
    FakeWorker.all[0].reply({ type: "load-failed", error: "no network" })
    await expect(first).rejects.toThrow("no network")
    expect(FakeWorker.all[0].terminated).toBe(true)
    expect(localStorage.getItem("assistant:needle-3:single-thread")).toBeNull()

    void model.complete("s", [], "q")
    expect(FakeWorker.all).toHaveLength(2)
    expect(FakeWorker.all[1].posted.map((message) => message.type)).toEqual(["load", "complete"])
  })

  test("a script that doesn't load fails the command instead of leaving it waiting", async () => {
    const model = new AssistantModel()
    const asked = model.complete("s", [], "q")
    FakeWorker.all[0].onerror!()
    await expect(asked).rejects.toThrow("didn't load")
    expect(model.getState().status).toBe("failed")
  })

  test("downloads without loading, shows progress, and deletes", async () => {
    const model = new AssistantModel()
    model.download()
    const [worker] = FakeWorker.all
    expect(worker.posted.map((message) => message.type)).toEqual(["download"])
    worker.reply({ type: "progress", percent: 40 })
    expect(model.getFiles()).toEqual({ status: "downloading", percent: 40 })
    worker.reply({ type: "downloaded", appFiles: [] })
    expect(model.getFiles()).toEqual({ status: "present" })
    expect(worker.terminated).toBe(true)
    expect(model.getState()).toEqual({ status: "idle" })

    await fake.storage.open(CACHE)
    await model.removeDownload()
    expect(await fake.storage.keys()).toEqual([])
    expect(await model.checkDownloaded()).toBe(false)
    expect(model.getFiles()).toEqual({ status: "absent" })
  })

  test("says why a download failed", () => {
    const model = new AssistantModel()
    model.download()
    FakeWorker.all[0].reply({ type: "download-failed", error: "no room" })
    expect(model.getFiles()).toEqual({ status: "failed", error: "no room" })
  })
})
