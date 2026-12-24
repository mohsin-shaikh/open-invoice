// The assistant's conversation, kept outside React so it survives page changes, the panel
// collapsing, and (through localStorage) a reload. A command keeps running when the panel is
// collapsed or the route changes, because the run belongs to this store, not to a component.

import { COMMAND_MAX } from "@open-invoice/shared"
import { agent } from "../agent/agent"
import { assistantChoice } from "./choice"
import { createPlanner, PlanError } from "./choose"
import { providerName, type HostedCause } from "./hosted"
import { keep, readKept } from "./kept"
import { assistantModel, type ReplyLog } from "./model"
import type { PlanStep } from "./plan"
import { runCommand, type Bridge, type PlannedWith, type Planner, type RunEvent } from "./runner"

export type UserMessage = { id: string; role: "user"; text: string; page: string }

export type AssistantMessage = {
  id: string
  role: "assistant"
  status: "working" | "done" | "said" | "failed" | "stopped"
  text: string
  // The steps that ran on the page, in order.
  done: PlanStep[]
  // How many steps the checked plan had, when there was one.
  planned?: number
  reason?: string
  replies: string[]
  seconds?: number
  cost?: string
  // Missing on chats saved before there was a choice of models.
  by?: PlannedWith["model"]
  provider?: string
  fallback?: HostedCause
}

export type ChatMessage = UserMessage | AssistantMessage

export type ChatState = { messages: ChatMessage[]; busy: boolean; open: boolean; unread: boolean }

type Model = {
  readonly name: string
  planner: Planner
  getState(): { status: string }
  takeLog(): ReplyLog[]
}

const historyKey = "assistant:chat"
const openKey = "assistant:panel"
const HISTORY_MAX = 60

// What the model's replies cost: turns, time in the model, and decoding speed.
export function costLine(log: ReplyLog[]) {
  if (!log.length) return ""
  const ms = log.reduce((sum, entry) => sum + entry.ms, 0)
  const tokens = log.reduce((sum, entry) => sum + (entry.stats?.newTokens ?? 0), 0)
  const decodeMs = log.reduce((sum, entry) => sum + (entry.stats?.decodeMs ?? 0), 0)
  const speed = decodeMs ? `, ${Math.round(tokens / (decodeMs / 1000))} tokens/s` : ""
  const cut = log.some((entry) => entry.stats?.cutOff) ? ", a reply hit the token limit" : ""
  return `${log.length} turn${log.length === 1 ? "" : "s"}, ${(ms / 1000).toFixed(1)} s in the model${speed}${cut}`
}

// Counted as the server counts it.
export const tooLong = (text: string) => Array.from(text.trim()).length > COMMAND_MAX

const plannedWith = (by: PlannedWith | undefined) => ({ by: by?.model, provider: by?.provider, fallback: by?.fallback })

function progressLine(event: RunEvent, modelReady: boolean, name: string) {
  switch (event.kind) {
    case "thinking":
      return event.by === "online" || modelReady ? "Working on it…" : `Waiting for ${name} to finish loading…`
    case "plan":
      return "say" in event.plan ? "" : `Planned ${event.plan.steps.length} step${event.plan.steps.length === 1 ? "" : "s"}`
    case "running":
      return `Running: ${event.steps.map((step) => step.ref).join(" → ")}`
  }
}

// The client the conversation was last about: the newest one a run added, renamed or opened.
export function lastClientIn(messages: ChatMessage[]): string | undefined {
  for (const message of [...messages].reverse()) {
    if (message.role !== "assistant") continue
    for (const step of [...message.done].reverse()) {
      const value = step.args?.[0]
      if (step.action === "setValue" && step.ref === "Client name" && typeof value === "string" && value.trim()) return value.trim()
      // Rows of the client list; an invoice's row is named by its number, or as a draft.
      const row = /^Actions for (?!INV-|draft for )(.+)$/.exec(step.ref)?.[1]
      if (step.action === "press" && step.of !== "record" && row && (value === "Edit" || value === "Open")) return row
    }
  }
  return undefined
}

function readHistory(): ChatMessage[] {
  try {
    const saved = JSON.parse(readKept(historyKey) ?? "[]") as ChatMessage[]
    if (!Array.isArray(saved)) return []
    // A run can't outlive the page; one that was going when the page closed stopped there.
    return saved.map((message) =>
      message.role === "assistant" && message.status === "working"
        ? { ...message, status: "stopped", text: "Stopped when the page reloaded." }
        : message,
    )
  } catch {
    return []
  }
}

let ids = 0
const newId = () => `${Date.now().toString(36)}-${(ids++).toString(36)}`

export function createChat({
  model,
  bridge,
  path = () => window.location.pathname,
}: {
  model: Model
  bridge: Bridge
  path?: () => string
}) {
  let state: ChatState = {
    messages: readHistory(),
    busy: false,
    open: readKept(openKey) === "open",
    unread: false,
  }
  let abort: AbortController | null = null
  const listeners = new Set<() => void>()

  const set = (next: Partial<ChatState>) => {
    state = { ...state, ...next }
    if ("messages" in next) {
      const settled = state.messages.slice(-HISTORY_MAX)
      try {
        localStorage.setItem(historyKey, JSON.stringify(settled))
      } catch {
        // Storage full or blocked: the chat still works for this visit.
      }
    }
    listeners.forEach((listener) => listener())
  }

  const update = (id: string, change: Partial<AssistantMessage>) =>
    set({
      messages: state.messages.map((message) =>
        message.id === id && message.role === "assistant" ? { ...message, ...change } : message,
      ),
    })

  async function send(input: string) {
    const text = input.trim()
    if (!text || state.busy || tooLong(text)) return false
    const reply: AssistantMessage = { id: newId(), role: "assistant", status: "working", text: "", done: [], replies: [] }
    const lastClient = lastClientIn(state.messages)
    const asked: UserMessage = { id: newId(), role: "user", text, page: path() }
    set({ busy: true, messages: [...state.messages, asked, reply].slice(-HISTORY_MAX) })
    const controller = new AbortController()
    abort = controller
    const started = performance.now()
    model.takeLog()
    // Stopping during planning must not let the plan run afterwards.
    const planner: Planner = async (...args) => {
      const planned = await model.planner(...args)
      if (controller.signal.aborted) throw new DOMException("Stopped", "AbortError")
      return planned
    }

    try {
      const result = await runCommand(text, {
        bridge,
        planner,
        path,
        signal: controller.signal,
        lastClient,
        onEvent: (event) => {
          if (controller.signal.aborted) return
          const line = progressLine(event, model.getState().status === "ready", model.name)
          if (line) update(reply.id, { text: line })
          if (event.kind === "plan" && !("say" in event.plan)) update(reply.id, { planned: event.plan.steps.length })
        },
      })
      if (controller.signal.aborted) return true
      const log = model.takeLog()
      update(reply.id, {
        status: result.status,
        text: result.message,
        done: result.done,
        reason: result.reason,
        replies: result.replies,
        seconds: (performance.now() - started) / 1000,
        cost: costLine(log),
        ...plannedWith(result.by),
      })
      if (import.meta.env.DEV) console.info("Assistant run", { model: model.name, command: text, replyLog: log, ...result })
    } catch (error) {
      if (!controller.signal.aborted) {
        const known = error instanceof PlanError
        update(reply.id, {
          status: "failed",
          text: known ? error.message : `Something went wrong: ${String(error)}`,
          cost: costLine(model.takeLog()),
          ...(known ? plannedWith(error.by) : {}),
        })
      }
    } finally {
      if (abort === controller) {
        abort = null
        set({ busy: false, unread: !state.open })
      }
    }
    return true
  }

  function stop() {
    if (!abort) return
    abort.abort()
    abort = null
    const working = state.messages.findLast(
      (message): message is AssistantMessage => message.role === "assistant" && message.status === "working",
    )
    if (working) update(working.id, { status: "stopped", text: "Stopped." })
    set({ busy: false })
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    send,
    stop,
    clear() {
      stop()
      set({ messages: [] })
    },
    setOpen(open: boolean) {
      keep(openKey, open ? "open" : "closed")
      set({ open, unread: open ? false : state.unread })
    },
  }
}

export type Chat = ReturnType<typeof createChat>

const planner = createPlanner({
  choice: assistantChoice,
  needle: {
    planner: (...args) => assistantModel.planner(...args),
    ready: () => assistantModel.getState().status === "ready",
    downloaded: () => assistantModel.checkDownloaded(),
  },
  provider: providerName,
})

export const assistantChat = createChat({
  model: {
    name: assistantModel.name,
    planner,
    getState: () => assistantModel.getState(),
    takeLog: () => assistantModel.takeLog(),
  },
  bridge: agent as unknown as Bridge,
})
