// The page's handle on the Needle 3 worker: background loading, progress, and the planner the
// runner uses.

import { assistantDevice } from "./flag"
import type { DevicePath } from "./needle/device"
import type { CompleteStats, ToolSchema } from "./needle/model"
import type { NeedleReply } from "./needle/needle.worker"
import { planWithNeedle } from "./needle/planner"
import type { Planner } from "./runner"

export type ModelState =
  | { status: "idle" }
  | { status: "loading"; percent: number }
  | { status: "ready"; device: DevicePath; loadMs: number; threads: number }
  | { status: "failed"; error: string }

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void }

// One model reply: how long the worker spent on it, and what it cost.
export type ReplyLog = { ms: number; stats?: CompleteStats }

// Remembers a WebGPU failure on this device, so the next visit goes straight to the CPU path.
const avoidKey = "assistant:needle-3:avoid-webgpu"

class AssistantModel {
  state: ModelState = { status: "idle" }
  readonly name = "Needle 3"
  // The archive plus the graph; the weights are rebuilt from the archive on the device.
  readonly size = "37 MB"
  private worker?: Worker
  private listeners = new Set<() => void>()
  private pending = new Map<number, Pending>()
  private nextId = 1
  // Replies since the last takeLog(), so the box can show what a command cost.
  private log: ReplyLog[] = []

  takeLog() {
    const log = this.log
    this.log = []
    return log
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
    this.worker = new Worker(new URL("./needle/needle.worker.ts", import.meta.url), { type: "module" })
    this.worker.onmessage = ({ data }: MessageEvent<NeedleReply>) => this.receive(data)
    this.worker.postMessage({ type: "load", device: assistantDevice(), avoidWebGpu: localStorage.getItem(avoidKey) === "1" })
  }

  // Starts loading when the browser is idle after the app opens.
  loadWhenIdle() {
    if (this.worker) return
    const start = () => this.load()
    if ("requestIdleCallback" in window) window.requestIdleCallback(start, { timeout: 5_000 })
    else setTimeout(start, 2_000)
  }

  complete = (system: string, tools: ToolSchema[], query: string) => {
    this.load()
    const id = this.nextId++
    return new Promise<string>((resolve, reject) => {
      this.pending.set(id, { resolve, reject })
      this.worker!.postMessage({ type: "complete", id, system, tools, query })
    })
  }

  planner: Planner = (command, page, { today, onEvent }) => {
    onEvent({ kind: "thinking" })
    return planWithNeedle(command, page, this.complete, { today })
  }

  private receive(message: NeedleReply) {
    switch (message.type) {
      case "progress":
        return this.set({ status: "loading", percent: message.percent })
      case "ready":
        return this.set({ status: "ready", device: message.device, loadMs: message.loadMs, threads: message.threads })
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
        if (message.type === "reply") {
          this.log.push({ ms: message.ms, stats: message.stats })
          waiting?.resolve(message.text)
        }
        else waiting?.reject(new Error(message.error))
      }
    }
  }
}

export const assistantModel = new AssistantModel()
