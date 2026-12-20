// The page's handle on the model worker: background loading, progress, and generate().

import { DEFAULT_MODEL, MODELS, type DevicePath, type ModelName } from "./models"
import type { ChatMessage } from "./prompt"
import type { WorkerReply, WorkerRequest } from "./model.worker"

export type ModelState =
  | { status: "idle" }
  | { status: "loading"; percent: number }
  | { status: "ready"; device: DevicePath; loadMs: number }
  | { status: "failed"; error: string }

// Remembers a WebGPU failure on this device, so the next visit goes straight to the CPU path.
const avoidKey = "assistant:avoid-webgpu"

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void }

class AssistantModel {
  state: ModelState = { status: "idle" }
  readonly name: ModelName
  private worker?: Worker
  private listeners = new Set<() => void>()
  private pending = new Map<number, Pending>()
  private nextId = 1

  constructor(name: ModelName = DEFAULT_MODEL) {
    this.name = name
  }

  get size() {
    return MODELS[this.name].size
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
    this.worker = new Worker(new URL("./model.worker.ts", import.meta.url), { type: "module" })
    this.worker.onmessage = ({ data }: MessageEvent<WorkerReply>) => this.receive(data)
    this.send({ type: "load", model: this.name, avoidWebGpu: localStorage.getItem(avoidKey) === "1" })
  }

  // Starts loading when the browser is idle after the app opens.
  loadWhenIdle() {
    if (this.worker) return
    const start = () => this.load()
    if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 5_000 })
    else setTimeout(start, 2_000)
  }

  generate = (messages: ChatMessage[]) => {
    this.load()
    const id = this.nextId++
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.send({ type: "generate", id, messages })
    })
  }

  private send(message: WorkerRequest) {
    this.worker?.postMessage(message)
  }

  private receive(message: WorkerReply) {
    switch (message.type) {
      case "progress":
        return this.set({ status: "loading", percent: message.percent })
      case "ready":
        return this.set({ status: "ready", device: message.device, loadMs: message.loadMs })
      case "webgpu-failed":
        localStorage.setItem(avoidKey, "1")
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

export const assistantModel = new AssistantModel()
