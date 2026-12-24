// The page's handle on the Needle 3 worker: background loading, progress, and the planner the
// runner uses.

import runtimeUrl from "onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url"
import { assistantDevice } from "./flag"
import { keep, readKept } from "./kept"
import type { DevicePath } from "./needle/device"
import type { ToolSchema } from "@open-invoice/shared"
import { hasFiles, neededFiles, removeFiles } from "./needle/files"
import type { CompleteStats } from "./needle/model"
import type { NeedleReply, NeedleRequest } from "./needle/needle.worker"
import { planWithNeedle } from "./needle/planner"
import type { Planner } from "./runner"

export type ModelState =
  | { status: "idle" }
  | { status: "loading"; percent: number }
  | { status: "warming" }
  | { status: "ready"; device: DevicePath; loadMs: number; warmMs: number; threads: number; isolated: boolean }
  | { status: "failed"; error: string }

// Whether the files are on this computer.
export type FilesState =
  | { status: "unknown" | "absent" | "present" }
  | { status: "downloading"; percent: number }
  | { status: "failed"; error: string }

type Pending = { resolve: (text: string) => void; reject: (error: Error) => void; message: Record<string, unknown> }

// One model reply: how long the worker spent on it, and what it cost.
export type ReplyLog = { ms: number; stats?: CompleteStats }

// Remembers a WebGPU failure on this device, so the next visit goes straight to the CPU path.
const avoidKey = "assistant:needle-3:avoid-webgpu"
// Remembers that several WASM threads failed to start, so the next start uses one.
const singleThreadKey = "assistant:needle-3:single-thread"

const spawn = () => new Worker(new URL("./needle/needle.worker.ts", import.meta.url), { type: "module" })

// The service worker only sees what a page loads once it's in charge, so it's told about these.
function keepAppFiles(urls: string[]) {
  void navigator.serviceWorker?.ready.then((registration) =>
    registration.active?.postMessage({ type: "open-invoice-cache", urls }),
  )
}

export class AssistantModel {
  state: ModelState = { status: "idle" }
  readonly name = "Needle 3"
  // The archive, the graph and onnxruntime's WebAssembly file; the weights are rebuilt on the device.
  readonly size = "64 MB"
  private files: FilesState = { status: "unknown" }
  private worker?: Worker
  private downloader?: Worker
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

  // Safe to call more than once: only the first call starts loading, or the first after a failure.
  load() {
    if (this.worker) return
    this.set({ status: "loading", percent: 0 })
    // Keep the files cached even when the browser is short on space.
    void navigator.storage?.persist?.()
    this.start()
  }

  private start() {
    this.worker = spawn()
    this.worker.onmessage = ({ data }: MessageEvent<NeedleReply>) => this.receive(data)
    // Such as the worker's own script not loading, offline.
    this.worker.onerror = () => this.receive({ type: "load-failed", error: "The model's script didn't load." })
    this.post(this.worker, {
      type: "load",
      device: assistantDevice(),
      avoidWebGpu: readKept(avoidKey) === "1",
      singleThread: readKept(singleThreadKey) === "1",
    })
  }

  private post(worker: Worker, request: NeedleRequest) {
    worker.postMessage(request)
  }

  // Starts loading when the browser is idle. Returns how to call that off.
  loadWhenIdle() {
    if (this.worker) return () => {}
    const start = () => this.load()
    if ("requestIdleCallback" in window) {
      const idle = window.requestIdleCallback(start, { timeout: 5_000 })
      return () => window.cancelIdleCallback(idle)
    }
    const timer = setTimeout(start, 2_000)
    return () => clearTimeout(timer)
  }

  getFiles = () => this.files

  private setFiles(files: FilesState) {
    this.files = files
    this.listeners.forEach((listener) => listener())
  }

  async checkDownloaded() {
    const kinds = assistantDevice() === "webgpu" ? (["fp16", "fp32"] as const) : (["fp32"] as const)
    let present = false
    for (const kind of kinds) present ||= await hasFiles(neededFiles(kind, runtimeUrl)).catch(() => false)
    if (this.files.status !== "downloading") this.setFiles({ status: present ? "present" : "absent" })
    return present
  }

  // Fetches the files and keeps them, without loading the model into memory.
  download() {
    if (this.downloader) return
    this.setFiles({ status: "downloading", percent: 0 })
    void navigator.storage?.persist?.()
    const finish = (files: FilesState) => {
      this.downloader?.terminate()
      this.downloader = undefined
      this.setFiles(files)
    }
    const failed = (error: string) => finish({ status: "failed", error })
    try {
      this.downloader = spawn()
      this.downloader.onmessage = ({ data }: MessageEvent<NeedleReply>) => {
        if (data.type === "progress") this.setFiles({ status: "downloading", percent: data.percent })
        else if (data.type === "download-failed") failed(data.error)
        else if (data.type === "downloaded") {
          keepAppFiles(data.appFiles)
          finish({ status: "present" })
        }
      }
      this.downloader.onerror = () => failed("The model's script didn't load.")
      this.post(this.downloader, {
        type: "download",
        device: assistantDevice(),
        avoidWebGpu: readKept(avoidKey) === "1",
      })
    } catch (error) {
      failed(String(error))
    }
  }

  async removeDownload() {
    this.downloader?.terminate()
    this.downloader = undefined
    await removeFiles().catch(() => undefined)
    this.setFiles({ status: "absent" })
  }

  complete = (system: string, tools: ToolSchema[], query: string) => {
    this.load()
    const id = this.nextId++
    return new Promise<string>((resolve, reject) => {
      const message = { type: "complete", system, tools, query }
      this.pending.set(id, { resolve, reject, message })
      this.worker!.postMessage({ ...message, id })
    })
  }

  planner: Planner = (command, page, { today, onEvent, lastClient }) => {
    onEvent({ kind: "thinking" })
    return planWithNeedle(command, page, this.complete, { today, lastClient })
  }

  private receive(message: NeedleReply) {
    switch (message.type) {
      case "progress":
        return this.set({ status: "loading", percent: message.percent })
      case "ready":
        keepAppFiles(message.appFiles)
        if (this.files.status !== "unknown") void this.checkDownloaded()
        return this.set({
          status: "ready",
          device: message.device,
          loadMs: message.loadMs,
          warmMs: message.warmMs,
          threads: message.threads,
          isolated: message.isolated,
        })
      case "warming":
        return this.set({ status: "warming" })
      case "threads-failed":
        // Start again on one thread; pending requests carry over to the new worker.
        console.warn("Assistant: WASM threads failed to start, using one thread.", message.error)
        keep(singleThreadKey, "1")
        this.worker?.terminate()
        this.start()
        for (const [id, { message: request }] of this.pending) this.worker!.postMessage({ ...request, id })
        return
      case "webgpu-failed":
        keep(avoidKey, "1")
        return console.warn("Assistant: WebGPU failed, using the CPU instead.", message.error)
      case "load-failed":
        this.pending.forEach(({ reject }) => reject(new Error(message.error)))
        this.pending.clear()
        // Gone, so that the next command tries again.
        this.worker?.terminate()
        this.worker = undefined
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
