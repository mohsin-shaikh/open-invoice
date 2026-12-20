// The page's handle on a model worker: background loading, progress, and the planner the runner
// uses. Two models: Gemma 3 270M (Transformers.js, writes a JSON plan) and Needle 3
// (onnxruntime-web, picks function calls). Both workers speak the same small protocol.

import { DEFAULT_MODEL, MODELS, type DevicePath } from "./models"
import type { ToolSchema } from "./needle/model"
import { planWithNeedle } from "./needle/planner"
import type { ChatMessage } from "./prompt"
import { planCommand, type Planner } from "./runner"

export type ModelState =
  | { status: "idle" }
  | { status: "loading"; percent: number }
  | { status: "ready"; device: DevicePath; loadMs: number }
  | { status: "failed"; error: string }

export type AssistantModelName = "gemma-3-270m" | "needle-3"

type Reply =
  | { type: "progress"; percent: number }
  | { type: "ready"; device: DevicePath; loadMs: number }
  | { type: "webgpu-failed"; error: string }
  | { type: "load-failed"; error: string }
  | { type: "reply"; id: number; text: string; ms: number }
  | { type: "reply-failed"; id: number; error: string }

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void }

class AssistantModel {
  state: ModelState = { status: "idle" }
  readonly name: AssistantModelName
  readonly size: string
  private worker?: Worker
  private listeners = new Set<() => void>()
  private pending = new Map<number, Pending>()
  private nextId = 1

  constructor(name: AssistantModelName) {
    this.name = name
    this.size = name === "needle-3" ? "37 MB" : MODELS[DEFAULT_MODEL].size
  }

  // Remembers a WebGPU failure on this device, so the next visit goes straight to the CPU path.
  private get avoidKey() {
    return `assistant:${this.name}:avoid-webgpu`
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getState = () => this.state

  private set(state: ModelState) {
    this.state = state
    this.listeners.forEach((listener) => listener())
  }

  // Safe to call more than once: only the first call starts the download.
  load() {
    if (this.worker) return
    this.set({ status: "loading", percent: 0 })
    // Keep the files cached even when the browser is short on space.
    void navigator.storage?.persist?.()
    this.worker =
      this.name === "needle-3"
        ? new Worker(new URL("./needle/needle.worker.ts", import.meta.url), { type: "module" })
        : new Worker(new URL("./model.worker.ts", import.meta.url), { type: "module" })
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => this.receive(data)
    const avoidWebGpu = localStorage.getItem(this.avoidKey) === "1"
    this.worker.postMessage(
      this.name === "needle-3" ? { type: "load", avoidWebGpu } : { type: "load", model: DEFAULT_MODEL, avoidWebGpu },
    )
  }

  // Starts loading when the browser is idle after the app opens.
  loadWhenIdle() {
    if (this.worker) return
    const start = () => this.load()
    if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 5_000 })
    else setTimeout(start, 2_000)
  }

  private call(message: Record<string, unknown>) {
    this.load()
    const id = this.nextId++
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker!.postMessage({ ...message, id })
    })
  }

  generate = (messages: ChatMessage[]) => this.call({ type: "generate", messages })

  complete = (system: string, tools: ToolSchema[], query: string) => this.call({ type: "complete", system, tools, query })

  planner: Planner = (command, page, { today, signal, onEvent }) => {
    if (this.name === "needle-3") {
      onEvent({ kind: "thinking" })
      return planWithNeedle(command, page, this.complete, { today })
    }
    return planCommand(command, page, this.generate, { today, signal, onEvent })
  }

  private receive(message: Reply) {
    switch (message.type) {
      case "progress":
        return this.set({ status: "loading", percent: message.percent })
      case "ready":
        return this.set({ status: "ready", device: message.device, loadMs: message.loadMs })
      case "webgpu-failed":
        localStorage.setItem(this.avoidKey, "1")
        return console.warn("Assistant: WebGPU failed, using the CPU instead.", message.error)
      case "load-failed":
        this.pending.forEach(({ reject }) => reject(new Error(message.error)))
        this.pending.clear()
        return this.set({ status: "failed", error: message.error })
      case "reply":
      case "reply-failed": {
        const waiting = this.pending.get(message.id)
        this.pending.delete(message.id)
        if (message.type === "reply") waiting?.resolve(message.text)
        else waiting?.reject(new Error(message.error))
      }
    }
  }
}

const models = new Map<AssistantModelName, AssistantModel>()

export function assistantModel(name: AssistantModelName) {
  let model = models.get(name)
  if (!model) models.set(name, (model = new AssistantModel(name)))
  return model
}
