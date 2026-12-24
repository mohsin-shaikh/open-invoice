// Runs Needle 3 off the main thread on onnxruntime-web. The CPU (WebAssembly, fp32 graph) is the
// default: the port's author measured about 55 tokens/s there against about 15 on WebGPU, where
// decoding one token at a time is bound by kernel launches. WebGPU (fp16 graph when the GPU has
// f16) is there to compare, with ?assistant=webgpu. Downloads the 35 MB archive, the small graph and
// onnxruntime's WebAssembly file once (kept in Cache Storage), and rebuilds the weights in memory on
// each load.

import * as ort from "onnxruntime-web/webgpu"
import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url"
import { pickDevice, type DevicePath } from "./device"
import { parseCact, recordBytes } from "./cact"
import { ARCHIVE_URLS, cachedFile, graphUrls, openFiles, type GraphKind } from "./files"
import { TOOLS, type ToolSchema } from "@open-invoice/shared"
import { NeedleModel, type CompleteStats, type SessionLike, type TensorCtor } from "./model"
import { Tokenizer } from "./tokenizer"
import { systemPrompt } from "./tools"
import { buildWeights, type Manifest } from "./weights"

export type NeedleRequest =
  | { type: "load"; device: "cpu" | "webgpu"; avoidWebGpu: boolean; singleThread: boolean }
  | { type: "download"; device: "cpu" | "webgpu"; avoidWebGpu: boolean }
  | { type: "complete"; id: number; system: string; tools: ToolSchema[]; query: string }

export type NeedleReply =
  | { type: "progress"; percent: number }
  // `appFiles` are the app's own scripts the model needs, for the service worker to keep.
  | {
      type: "ready"
      device: DevicePath
      loadMs: number
      warmMs: number
      threads: number
      isolated: boolean
      appFiles: string[]
    }
  | { type: "downloaded"; appFiles: string[] }
  | { type: "download-failed"; error: string }
  | { type: "warming" }
  | { type: "threads-failed"; error: string }
  | { type: "webgpu-failed"; error: string }
  | { type: "load-failed"; error: string }
  | { type: "reply"; id: number; text: string; ms: number; stats?: CompleteStats }
  | { type: "reply-failed"; id: number; error: string }

const post = (message: NeedleReply) => self.postMessage(message)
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

const kindFor = (device: DevicePath): GraphKind => (device === "webgpu-f16" ? "fp16" : "fp32")

async function fetchFiles(device: DevicePath, mustKeep = false) {
  const urls = graphUrls(kindFor(device))
  const cache = await openFiles(runtimeUrl)
  // While loading, building the weights takes the last part of the bar.
  const share = mustKeep ? 100 : 70
  const file = (from: string[], start: number, end: number) =>
    cachedFile(cache, from, {
      mustKeep,
      onProgress: (f) => post({ type: "progress", percent: Math.round(((start + f * (end - start)) * share) / 100) }),
    })
  return {
    archive: await file(ARCHIVE_URLS, 0, 56),
    runtime: await file([runtimeUrl], 56, 97),
    graph: await file(urls.graph, 97, 99),
    manifest: await file(urls.manifest, 99, 100),
  }
}

// Everything up to starting the session: what fails here is a download or a bad file.
async function prepare(device: DevicePath) {
  const files = await fetchFiles(device)
  const manifest = JSON.parse(new TextDecoder().decode(files.manifest)) as Manifest
  const cact = parseCact(files.archive)
  const data = buildWeights(cact, manifest, (done, total) =>
    post({ type: "progress", percent: 70 + Math.round((done / total) * 29) }),
  )
  const tokenizer = new Tokenizer(recordBytes(cact, cact.records.length - 1))
  return { device, files, manifest, cact, data, tokenizer }
}

async function start({ device, files, manifest, cact, data, tokenizer }: Awaited<ReturnType<typeof prepare>>) {
  const gpu = device !== "wasm"
  ort.env.wasm.numThreads = threads()
  ort.env.wasm.wasmBinary = files.runtime
  const session = await ort.InferenceSession.create(files.graph, {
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
  return new NeedleModel(session as unknown as SessionLike, ort.Tensor as unknown as TensorCtor, tokenizer, cact.config.engram_slots)
}

// In a production build onnxruntime is part of this file, so its threads start from this file too,
// under this name. They need their own message handler, not ours.
if (!self.name?.startsWith("em-pthread")) {
  self.onmessage = ({ data }: MessageEvent<NeedleRequest>) => {
    void enqueue(() => handle(data))
  }
}

async function handle(data: NeedleRequest) {
  if (data.type === "download") {
    try {
      await fetchFiles(data.device === "webgpu" && !data.avoidWebGpu ? await pickDevice() : "wasm", true)
    } catch (error) {
      return post({ type: "download-failed", error: String(error) })
    }
    return post({ type: "downloaded", appFiles: [self.location.href] })
  }
  if (data.type === "load") {
    const started = performance.now()
    singleThread = data.singleThread
    let device: DevicePath = data.device === "webgpu" && !data.avoidWebGpu ? await pickDevice() : "wasm"
    let prepared: Awaited<ReturnType<typeof prepare>>
    try {
      prepared = await prepare(device)
    } catch (error) {
      return post({ type: "load-failed", error: String(error) })
    }
    try {
      model = await start(prepared)
    } catch (error) {
      // onnxruntime fixes its thread count when it first starts, so the page restarts this worker.
      if (device === "wasm" && threads() > 1) return post({ type: "threads-failed", error: String(error) })
      if (device === "wasm") return post({ type: "load-failed", error: String(error) })
      post({ type: "webgpu-failed", error: String(error) })
      device = "wasm"
      try {
        model = await start(await prepare(device))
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
      appFiles: [self.location.href],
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
