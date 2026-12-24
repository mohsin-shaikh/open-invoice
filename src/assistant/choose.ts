// Which model plans a command: the one the person chose, with the on-device model standing in when
// the online one can't answer. It only plans, so a step that fails on the page never comes back here.

import type { Choice, ChoiceState } from "./choice"
import { askServer, HostedError, planWithHosted, type AskHosted, type HostedCause } from "./hosted"
import { pageAskedFor } from "./needle/tools"
import { isNewApp } from "./page"
import type { PlannedWith, Planner } from "./runner"

export const PAUSE_MS = 60_000

export type PlannerParts = {
  choice: Choice
  needle: {
    planner: Planner
    ready: () => boolean
    // Whether its files are on this computer.
    downloaded: () => Promise<boolean>
  }
  // The provider's name, from the server.
  provider: () => Promise<string | null>
  ask?: (code: string, signal?: AbortSignal) => AskHosted
  now?: () => number
}

// A command that couldn't be planned, with words to show as they are.
export class PlanError extends Error {
  readonly by?: PlannedWith

  constructor(message: string, by?: PlannedWith) {
    super(message)
    this.name = "PlanError"
    this.by = by
  }
}

const askDefault = (code: string, signal?: AbortSignal) => askServer(code, { signal })

export function createPlanner({ choice, needle, provider, ask = askDefault, now = Date.now }: PlannerParts): Planner {
  let pause: { until: number; cause: HostedCause } | null = null
  const keyOf = ({ model, code }: ChoiceState) => JSON.stringify([model, code])
  let chosen = keyOf(choice.getState())
  const notice = () => {
    const next = keyOf(choice.getState())
    if (next !== chosen) pause = null
    chosen = next
  }
  choice.subscribe(notice)

  const onDevice = async (args: Parameters<Planner>, fallback?: HostedCause) => {
    const [command, page, options] = args
    options.signal?.throwIfAborted()
    const by: PlannedWith = { model: "device", ...(fallback ? { fallback } : {}) }
    if (!needle.ready() && navigator.onLine === false && !(await needle.downloaded())) {
      throw new PlanError(
        "The offline model isn't on this computer, and you're offline. See Settings → Assistant.",
        { model: "device", ...(fallback && fallback !== "offline" ? { fallback } : {}) },
      )
    }
    options.onEvent({ kind: "thinking", by: "device" })
    const onEvent: typeof options.onEvent = (event) => {
      if (event.kind !== "thinking") options.onEvent(event)
    }
    try {
      return { ...(await needle.planner(command, page, { ...options, onEvent })), by }
    } catch (error) {
      throw new PlanError(`The on-device model couldn't do this. ${String(error)}`, by)
    }
  }

  return async (...args) => {
    const [command, page, { today, signal, onEvent, lastClient }] = args
    notice()
    const { model, code } = choice.getState()
    if (!model) throw new PlanError("Choose which model to use first, in Settings → Assistant.")

    // These need no model at all.
    if (!isNewApp(page.path) || pageAskedFor(command)) {
      const planned = await planWithHosted(command, page, async () => [], { today, lastClient })
      return { ...planned, replies: [], generateMs: [], by: { model: "none" } }
    }

    if (model === "device") return onDevice(args)
    if (pause && now() < pause.until) return onDevice(args, pause.cause)
    pause = null

    const started = now()
    onEvent({ kind: "thinking", by: "online" })
    const asked = chosen
    try {
      // With no code there's nothing the server would accept, so the command isn't sent.
      const send: AskHosted = code ? ask(code, signal) : () => Promise.reject(new HostedError("access"))
      const planned = await planWithHosted(command, page, send, { today, lastClient })
      const generateMs = [Math.round(now() - started)]
      const name = (await provider().catch(() => null)) ?? undefined
      signal?.throwIfAborted()
      return { ...planned, replies: [], generateMs, by: { model: "online", provider: name } }
    } catch (error) {
      if (!(error instanceof HostedError) || signal?.aborted) throw error
      notice()
      // Being offline fails at once, so there's no wait to save, and reconnecting should be noticed.
      if (chosen === asked && error.reason !== "offline") {
        const wait = Math.max(PAUSE_MS, (error.retryAfter ?? 0) * 1000)
        pause = { until: now() + wait, cause: error.reason }
      }
      return onDevice(args, error.reason)
    }
  }
}
