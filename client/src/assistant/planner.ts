// Plans a command with the online model, once the assistant is turned on. It only plans, so a step
// that fails on the page never comes back here.

import { pageAskedFor } from "./callSteps"
import { askServer, HostedError, planWithHosted, type AskHosted, type HostedCause } from "./hosted"
import type { Planner } from "./runner"
import type { Setup } from "./setup"

export type PlannerParts = {
  setup: Setup
  // The provider's name, from the server.
  provider: () => Promise<string | null>
  ask?: (code: string, signal?: AbortSignal) => AskHosted
}

// A command that couldn't be planned, with words to show as they are. Nothing on the page changed.
export class PlanError extends Error {
  // Why the server's answer didn't arrive, when it was asked.
  readonly reason?: HostedCause

  constructor(message: string, reason?: HostedCause) {
    super(message)
    this.name = "PlanError"
    this.reason = reason
  }
}

// "in 30 seconds", "in 5 minutes" or "in 2 hours", rounded up so that it's never too soon.
function wait(seconds: number) {
  const [count, unit] =
    seconds < 60 ? [seconds, "second"] : seconds < 3600 ? [seconds / 60, "minute"] : [seconds / 3600, "hour"]
  const whole = Math.ceil(count)
  return `in ${whole} ${unit}${whole === 1 ? "" : "s"}`
}

const messages: Record<Exclude<HostedCause, "limit">, string> = {
  offline: "You're offline, so the assistant isn't available. The rest of the app still works.",
  unreachable: "The assistant's server can't be reached. Try again in a moment.",
  timeout: "The assistant took too long to answer. Try again.",
  access: "Your access code wasn't accepted. Check it in Settings → Assistant.",
  version: "The app and the server are different versions. Reload the page, then try again.",
  off: "The assistant is turned off on this server.",
  server: "The assistant's server had a problem. Try again in a moment.",
  reply: "The assistant's answer couldn't be used. Try saying it another way.",
}

const unanswered = ({ reason, retryAfter }: HostedError) =>
  reason === "limit"
    ? `You've reached the assistant's limit. Try again ${retryAfter ? wait(retryAfter) : "later"}.`
    : messages[reason]

const askDefault = (code: string, signal?: AbortSignal) => askServer(code, { signal })

export function createPlanner({ setup, provider, ask = askDefault }: PlannerParts): Planner {
  return async (command, page, { today, signal, onEvent, lastClient }) => {
    const { on, code } = setup.getState()
    if (!on) throw new PlanError("Turn on the assistant first, in Settings → Assistant.")

    // Only asking for a page needs no model at all.
    if (pageAskedFor(command)) {
      const planned = await planWithHosted(command, page, async () => [], { today, lastClient })
      return { ...planned, by: { model: "none" } }
    }

    onEvent({ kind: "thinking" })
    try {
      const planned = await planWithHosted(command, page, ask(code, signal), { today, lastClient })
      const name = (await provider().catch(() => null)) ?? undefined
      signal?.throwIfAborted()
      return { ...planned, by: { model: "online", provider: name } }
    } catch (error) {
      if (!(error instanceof HostedError) || signal?.aborted) throw error
      throw new PlanError(unanswered(error), error.reason)
    }
  }
}
