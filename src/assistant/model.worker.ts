// Runs the model off the main thread, so the page never waits on it.

import { pipeline, type ProgressInfo, type TextGenerationPipeline } from "@huggingface/transformers"
import { MAX_NEW_TOKENS, MODELS, pickDevice, replyText, type DevicePath, type ModelName } from "./models"
import type { ChatMessage } from "./prompt"

export type WorkerRequest =
  | { type: "load"; model: ModelName; avoidWebGpu: boolean }
  | { type: "generate"; id: number; messages: ChatMessage[] }

export type WorkerReply =
  | { type: "progress"; percent: number }
  | { type: "ready"; device: DevicePath; loadMs: number }
  | { type: "webgpu-failed"; error: string }
  | { type: "load-failed"; error: string }
  | { type: "reply"; id: number; text: string; ms: number }
  | { type: "reply-failed"; id: number; error: string }

let generator: TextGenerationPipeline | undefined
const post = (message: WorkerReply) => self.postMessage(message)

async function load(name: ModelName, device: DevicePath) {
  const entry = MODELS[name]
  return (await pipeline("text-generation", entry.repo, {
    device: device === "wasm" ? "wasm" : "webgpu",
    dtype: entry.dtype[device] as "q4",
    progress_callback: (info: ProgressInfo) => {
      if (info.status === "progress_total") post({ type: "progress", percent: Math.round(info.progress) })
    },
  })) as TextGenerationPipeline
}

self.onmessage = async ({ data }: MessageEvent<WorkerRequest>) => {
  if (data.type === "load") {
    const started = performance.now()
    let device: DevicePath = data.avoidWebGpu ? "wasm" : await pickDevice()
    try {
      generator = await load(data.model, device)
    } catch (error) {
      if (device === "wasm") return post({ type: "load-failed", error: String(error) })
      // A blocklisted driver or the fp16 problem in the plan's section 3: fall back to the CPU.
      post({ type: "webgpu-failed", error: String(error) })
      device = "wasm"
      try {
        generator = await load(data.model, device)
      } catch (again) {
        return post({ type: "load-failed", error: String(again) })
      }
    }
    post({ type: "ready", device, loadMs: Math.round(performance.now() - started) })
    return
  }

  if (!generator) return post({ type: "reply-failed", id: data.id, error: "The model isn't loaded." })
  const started = performance.now()
  try {
    const output = await generator(data.messages, { max_new_tokens: MAX_NEW_TOKENS, do_sample: false })
    post({ type: "reply", id: data.id, text: replyText(output), ms: Math.round(performance.now() - started) })
  } catch (error) {
    post({ type: "reply-failed", id: data.id, error: String(error) })
  }
}
