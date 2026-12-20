// The models the assistant and the eval can load. All run on Transformers.js with the same code,
// so moving up from Gemma 3 270M only means picking another entry.

export type ModelEntry = {
  // Hugging Face repo with ONNX files for Transformers.js.
  repo: string
  // Quantization per device path (see the plan, section 3.1).
  dtype: { "webgpu-f16": string; webgpu: string; wasm: string; node: string }
  // Rough first download at the WebGPU f16 size, for the progress line.
  size: string
}

export const MODELS = {
  "gemma-3-270m": {
    repo: "onnx-community/gemma-3-270m-it-ONNX",
    dtype: { "webgpu-f16": "q4f16", webgpu: "q4", wasm: "q4", node: "q4" },
    size: "273 MB",
  },
  "qwen-2.5-0.5b": {
    repo: "onnx-community/Qwen2.5-0.5B-Instruct",
    dtype: { "webgpu-f16": "q4f16", webgpu: "q4", wasm: "q4", node: "q4" },
    size: "483 MB",
  },
} satisfies Record<string, ModelEntry>

export type ModelName = keyof typeof MODELS
export const DEFAULT_MODEL: ModelName = "gemma-3-270m"

export type DevicePath = "webgpu-f16" | "webgpu" | "wasm"

// Long enough for the biggest plan (about 20 steps), short enough to stop a rambling reply.
export const MAX_NEW_TOKENS = 384

// navigator.gpu existing isn't enough: requestAdapter() can still return null.
export async function pickDevice(): Promise<DevicePath> {
  const gpu = (globalThis.navigator as Navigator & { gpu?: GpuLike } | undefined)?.gpu
  const adapter = await gpu?.requestAdapter().catch(() => null)
  if (!adapter) return "wasm"
  return adapter.features.has("shader-f16") ? "webgpu-f16" : "webgpu"
}

type GpuLike = { requestAdapter(): Promise<{ features: { has(name: string): boolean } } | null> }

// Pulls the assistant's text out of a text-generation pipeline result.
export function replyText(output: unknown): string {
  const first = (Array.isArray(output) ? output[0] : output) as { generated_text?: unknown }
  const generated = first?.generated_text
  if (typeof generated === "string") return generated
  if (Array.isArray(generated)) {
    const last = generated[generated.length - 1] as { content?: unknown }
    return typeof last?.content === "string" ? last.content : ""
  }
  return ""
}
