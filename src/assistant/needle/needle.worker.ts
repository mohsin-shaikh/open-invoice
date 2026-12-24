// Runs Needle 3 off the main thread on onnxruntime-web. The CPU (WebAssembly, fp32 graph) is the
// default: the port's author measured about 55 tokens/s there against about 15 on WebGPU, where
// decoding one token at a time is bound by kernel launches. WebGPU (fp16 graph when the GPU has
// f16) is there to compare, with ?assistant=webgpu. Downloads the 35 MB archive and the small graph once
// (kept in Cache Storage), and rebuilds the weights in memory on each load.

import * as ort from "onnxruntime-web/webgpu"
import { pickDevice, type DevicePath } from "./device"
import { parseCact, recordBytes } from "./cact"
import { ARCHIVE_URLS, fetchFirst, graphUrls } from "./files"
import { TOOLS, type ToolSchema } from "@open-invoice/shared"
import { NeedleModel, type CompleteStats, type SessionLike, type TensorCtor } from "./model"
import { Tokenizer } from "./tokenizer"
import { systemPrompt } from "./tools"
import { buildWeights, type Manifest } from "./weights"

export type NeedleRequest =
  | { type: "load"; device: "cpu" | "webgpu"; avoidWebGpu: boolean; singleThread: boolean }
  | { type: "complete"; id: number; system: string; tools: ToolSchema[]; query: string }

export type NeedleReply =
  | { type: "progress"; percent: number }
  | { type: "ready"; device: DevicePath; loadMs: number; warmMs: number; threads: number; isolated: boolean }
  | { type: "warming" }
  | { type: "threads-failed"; error: string }
  | { type: "webgpu-failed"; error: string }
  | { type: "load-failed"; error: string }
  | { type: "reply"; id: number; text: string; ms: number; stats?: CompleteStats }
  | { type: "reply-failed"; id: number; error: string }

const post = (message: NeedleReply) => self.postMessage(message)
const CACHE = "needle3-a27b28c"
let model: NeedleModel | undefined
// Requests that arrive while loading wait for it, and run one at a time: the model keeps a cache
// between calls, so two at once would share it.
let queue: Promise<unknown> = Promise.resolve()
const enqueue = <T>(work: () => Promise<T>) => {
  const next = queue.then(work, work)
  queue = next.catch(() => undefined)
  return next
}

// Several WASM threads need a cross-origin isolated page (COOP and COEP headers, which the dev
// server sends); otherwise one. Capped at 4: past that, a model this small gains little.
let singleThread = false
const threads = () =>
  self.crossOriginIsolated && !singleThread ? Math.max(1, Math.min(4, navigator.hardwareConcurrency || 1)) : 1

async function download(urls: string[], onProgress?: (fraction: number) => void): Promise<Uint8Array> {
  const cache = await caches.open(CACHE).catch(() => undefined)
  for (const url of urls) {
    const hit = await cache?.match(url)
    if (hit) return new Uint8Array(await hit.arrayBuffer())
  }
  const response = await fetchFirst(urls)
  const total = Number(response.headers.get("content-length")) || 0
  const reader = response.body!.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    loaded += value.length
    if (total) onProgress?.(loaded / total)
  }
  const bytes = new Uint8Array(loaded)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  await cache?.put(response.url || urls[0], new Response(bytes)).catch(() => undefined)
  return bytes
}

async function load(device: DevicePath) {
  const kind = device === "webgpu-f16" ? "fp16" : "fp32"
  const urls = graphUrls(kind)
  ort.env.wasm.numThreads = threads()
  const archive = await download(ARCHIVE_URLS, (f) => post({ type: "progress", percent: Math.round(f * 70) }))
  const graph = await download(urls.graph)
  const manifest = JSON.parse(new TextDecoder().decode(await download(urls.manifest))) as Manifest
  const cact = parseCact(archive)
  const data = buildWeights(cact, manifest, (done, total) =>
    post({ type: "progress", percent: 70 + Math.round((done / total) * 29) }),
  )
  const gpu = device !== "wasm"
  const session = await ort.InferenceSession.create(graph, {
    executionProviders: [gpu ? "webgpu" : "wasm"],
    externalData: [{ path: manifest.data, data }],
    graphOptimizationLevel: "all",
    logSeverityLevel: 3,
    ...(gpu
      ? {
          preferredOutputLocation: {
            logits: "cpu",
            conv_state_out: "gpu-buffer",
            present_key: "gpu-buffer",
            present_value: "gpu-buffer",
          },
        }
      : {}),
  })
  const tokenizer = new Tokenizer(recordBytes(cact, cact.records.length - 1))
  return new NeedleModel(session as unknown as SessionLike, ort.Tensor as unknown as TensorCtor, tokenizer, cact.config.engram_slots)
}

self.onmessage = ({ data }: MessageEvent<NeedleRequest>) => {
  void enqueue(() => handle(data))
}

async function handle(data: NeedleRequest) {
  if (data.type === "load") {
    const started = performance.now()
    singleThread = data.singleThread
    let device: DevicePath = data.device === "webgpu" && !data.avoidWebGpu ? await pickDevice() : "wasm"
    try {
      model = await load(device)
    } catch (error) {
      // onnxruntime fixes its thread count when it first starts, so the page restarts this worker.
      if (device === "wasm" && threads() > 1) return post({ type: "threads-failed", error: String(error) })
      if (device === "wasm") return post({ type: "load-failed", error: String(error) })
      post({ type: "webgpu-failed", error: String(error) })
      device = "wasm"
      try {
        model = await load(device)
      } catch (again) {
        return post({ type: "load-failed", error: String(again) })
      }
    }
    const loaded = performance.now()
    post({ type: "warming" })
    try {
      await model.warm(systemPrompt(new Date()), TOOLS)
    } catch (error) {
      return post({ type: "load-failed", error: `Warm-up failed: ${String(error)}` })
    }
    post({
      type: "ready",
      device,
      loadMs: Math.round(loaded - started),
      warmMs: Math.round(performance.now() - loaded),
      threads: device === "wasm" ? threads() : 0,
      isolated: self.crossOriginIsolated,
    })
    return
  }
  if (!model) return post({ type: "reply-failed", id: data.id, error: "Needle 3 isn't loaded." })
  const started = performance.now()
  try {
    const text = await model.complete(data.system, data.tools, data.query)
    post({ type: "reply", id: data.id, text, ms: Math.round(performance.now() - started), stats: model.lastStats })
  } catch (error) {
    post({ type: "reply-failed", id: data.id, error: String(error) })
  }
}
