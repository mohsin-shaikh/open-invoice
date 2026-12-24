import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"
import { fakeCaches } from "../../test/fakeCaches"
import { CACHE, cachedFile, graphUrls, hasFiles, neededFiles, openFiles, removeFiles } from "./files"

const runtime = "/assets/ort-wasm-simd-threaded.asyncify-abc.wasm"
let fake: ReturnType<typeof fakeCaches>

// Answers as Hugging Face does: from another address than the one asked for.
const redirected = (text: string) => {
  const response = new Response(text)
  Object.defineProperty(response, "url", { value: "https://cdn.example/signed?token=1" })
  return response
}

beforeEach(() => {
  fake = fakeCaches()
  vi.stubGlobal("caches", fake.storage)
})

afterEach(() => vi.unstubAllGlobals())

describe("the model's files", () => {
  test("a redirected file is kept under the address it's looked up by, and fetched once", async () => {
    const fetcher = vi.fn(async () => redirected("weights"))
    vi.stubGlobal("fetch", fetcher)
    const urls = graphUrls("fp32").graph
    const cache = await openFiles(runtime)
    await cachedFile(cache, urls)
    const again = await cachedFile(cache, urls)
    expect(new TextDecoder().decode(again)).toBe("weights")
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect([...fake.stores.get(CACHE)!.keys()]).toEqual([urls[0]])
  })

  test("copies under other addresses and older caches are dropped", async () => {
    const cache = await fake.storage.open(CACHE)
    await cache.put("https://cdn.example/signed?token=old", new Response("old"))
    await cache.put(runtime, new Response("runtime"))
    await fake.storage.open("needle3-older")
    await fake.storage.open("open-invoice-v1")
    await openFiles(runtime)
    expect((await cache.keys()).map((request) => new URL(request.url).pathname)).toEqual([runtime])
    expect(await fake.storage.keys()).toEqual([CACHE, "open-invoice-v1"])
  })

  test("says whether all of them are there, and removes them", async () => {
    const files = neededFiles("fp32", runtime)
    expect(await hasFiles(files)).toBe(false)
    vi.stubGlobal("fetch", async () => new Response("x"))
    const cache = await openFiles(runtime)
    for (const urls of files.slice(0, -1)) await cachedFile(cache, urls)
    expect(await hasFiles(files)).toBe(false)
    await cachedFile(cache, files.at(-1)!)
    expect(await hasFiles(files)).toBe(true)
    await removeFiles()
    expect(await hasFiles(files)).toBe(false)
  })

  test("a file that has to be kept and can't be is a failure", async () => {
    vi.stubGlobal("fetch", async () => new Response("x"))
    const full = { match: async () => undefined, put: async () => Promise.reject(new Error("full")) } as unknown as Cache
    await expect(cachedFile(full, ["https://a.example/x"], { mustKeep: true })).rejects.toThrow("full")
    await expect(cachedFile(undefined, ["https://a.example/x"], { mustKeep: true })).rejects.toThrow("keep files")
    await expect(cachedFile(full, ["https://a.example/x"])).resolves.toHaveLength(1)
  })
})
