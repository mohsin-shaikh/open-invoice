// Runs Needle 3 off the main thread on onnxruntime-web. The CPU (WebAssembly, fp32 graph) is the
// default: the port's author measured about 55 tokens/s there against about 15 on WebGPU, where
// decoding one token at a time is bound by kernel launches. WebGPU (fp16 graph when the GPU has
// f16) is there to compare, with ?assistant=webgpu. Downloads the 35 MB archive and the small graph once
// (kept in Cache Storage), and rebuilds the weights in memory on each load.

import * as ort from "onnxruntime-web/webgpu"
import { pickDevice, type DevicePath } from "./device"
import { parseCact, recordBytes } from "./cact"
import { ARCHIVE_URLS, fetchFirst, graphUrls } from "./files"
import { NeedleModel, type CompleteStats, type SessionLike, type TensorCtor, type ToolSchema } from "./model"
import { Tokenizer } from "./tokenizer"
import { buildWeights, type Manifest } from "./weights"

export type NeedleRequest =
  | { type: "load"; device: "cpu" | "webgpu"; avoidWebGpu: boolean }
  | { type: "complete"; id: number; system: string; tools: ToolSchema[]; query: string }

export type NeedleReply =
  | { type: "progress"; percent: number }
  | { type: "ready"; device: DevicePath; loadMs: number; threads: number }
  | { type: "webgpu-failed"; error: string }
  | { type: "load-failed"; error: string }
  | { type: "reply"; id: number; text: string; ms: number; stats?: CompleteStats }
  | { type: "reply-failed"; id: number; error: string }

const post = (message: NeedleReply) => self.postMessage(message)
const CACHE = "needle3-a27b28c"
let model: NeedleModel | undefined

// Several WASM threads need a cross-origin isolated page (COOP and COEP headers); otherwise one.
const threads = () => (self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1)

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

self.onmessage = async ({ data }: MessageEvent<NeedleRequest>) => {
  if (data.type === "load") {
    const started = performance.now()
    let device: DevicePath = data.device === "webgpu" && !data.avoidWebGpu ? await pickDevice() : "wasm"
    try {
      model = await load(device)
    } catch (error) {
      if (device === "wasm") return post({ type: "load-failed", error: String(error) })
      post({ type: "webgpu-failed", error: String(error) })
      device = "wasm"
      try {
        model = await load(device)
      } catch (again) {
        return post({ type: "load-failed", error: String(again) })
      }
    }
    post({ type: "ready", device, loadMs: Math.round(performance.now() - started), threads: device === "wasm" ? threads() : 0 })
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
