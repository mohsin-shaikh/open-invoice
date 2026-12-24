import { COMMAND_MAX } from "@open-invoice/shared"
import { Button } from "@ui-sdk/react/button"
import { Textarea } from "@ui-sdk/react/textarea"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { ChatIcon, ChevronRightIcon, SendIcon } from "../shared/icons"
import { assistantChat, tooLong, type AssistantMessage, type Chat } from "./chat"
import { assistantChoice, type Choice } from "./choice"
import { ChooseModel } from "./ChooseModel"
import { providerName, type HostedCause } from "./hosted"
import { assistantModel, type ModelState } from "./model"
import type { PlanStep } from "./plan"

function modelLine(state: ModelState, name: string, size: string) {
  switch (state.status) {
    case "idle":
      return `${name} loads in the background (about ${size} the first time).`
    case "loading":
      return `Getting ${name} ready, ${state.percent}%`
    case "warming":
      return `Warming up ${name}…`
    case "ready":
      return `${name} on ${deviceName(state)}. Loaded in ${(state.loadMs / 1000).toFixed(1)} s, warmed up in ${(state.warmMs / 1000).toFixed(1)} s.`
    case "failed":
      return `${name} couldn't load: ${state.error}`
  }
}

function deviceName(state: Extract<ModelState, { status: "ready" }>) {
  if (state.device !== "wasm") return "WebGPU"
  const isolation = state.isolated ? "cross-origin isolated" : "not cross-origin isolated"
  return `the CPU, ${state.threads} thread${state.threads === 1 ? "" : "s"} (${isolation})`
}

function stepText(step: PlanStep) {
  const args = step.args?.length ? ` ${step.args.map((arg) => JSON.stringify(arg)).join(", ")}` : ""
  return `${step.action} ${step.ref}${args}`
}

function detailsLabel(message: AssistantMessage) {
  if (message.done.length) return `Ran ${message.done.length} step${message.done.length === 1 ? "" : "s"}`
  return message.status === "failed" ? "Why" : "Details"
}

const causes: Record<HostedCause, string> = {
  offline: "You're offline",
  unreachable: "The server couldn't be reached",
  timeout: "The online model took too long",
  access: "Your access code wasn't accepted",
  version: "The app and the server are different versions",
  limit: "You've reached the limit for online commands",
  server: "The server had a problem",
  reply: "The server's answer couldn't be used",
}

function modelNote({ by, provider }: AssistantMessage) {
  if (by === "online") return `Planned by ${provider ?? "the online model"}`
  if (by === "device") return "Planned on this computer"
  return by === "none" ? "No model needed" : ""
}

function fallbackNote({ by, fallback }: AssistantMessage) {
  if (!fallback) return ""
  const took = by === "device" ? ", so the on-device model did this" : ""
  const fix = fallback === "access" ? " Check it in Settings → Assistant." : ""
  return `${causes[fallback]}${took}.${fix}`
}

// The on-device model can get a quantity or a price wrong and still finish, so its invoices get a warning.
function needsChecking({ by, status, done }: AssistantMessage) {
  if (by !== "device") return false
  if (done.some((step) => /^Line \d+ > (Quantity|Unit price)$|^Totals > Discount$/.test(step.ref))) return true
  return status === "done" && done.some((step) => step.ref === "New invoice")
}

function Reply({ message }: { message: AssistantMessage }) {
  const settled = message.status !== "working"
  const hasDetails = settled && (message.done.length > 0 || message.reason || message.replies.length > 0 || message.cost)
  return (
    <div className="assistant-msg" data-role="assistant" data-status={message.status}>
      <p>{message.text || "Working on it…"}</p>
      {needsChecking(message) && <p>Check the amounts before you issue it.</p>}
      {message.fallback && <p>{fallbackNote(message)}</p>}
      {message.fallback === "version" && (
        <Button className="assistant-reload" onClick={() => window.location.reload()}>
          Reload
        </Button>
      )}
      {message.by && <p className="assistant-by">{modelNote(message)}</p>}
      {hasDetails && (
        <details className="assistant-details" open={message.status === "failed" && Boolean(message.reason)}>
          <summary>{detailsLabel(message)}</summary>
          {message.done.length > 0 && (
            <ol className="assistant-steps">
              {message.done.map((step, index) => (
                <li key={`${index}-${step.ref}`}>{stepText(step)}</li>
              ))}
            </ol>
          )}
          {message.planned !== undefined && message.planned > message.done.length && (
            <p>
              {message.planned - message.done.length} of {message.planned} planned steps didn't run.
            </p>
          )}
          {message.reason && <p>Why the reply couldn't be used: {message.reason}</p>}
          {message.seconds !== undefined && (
            <p className="muted">
              {message.seconds.toFixed(1)} s in all{message.cost ? `; ${message.cost}` : ""}
            </p>
          )}
          {message.replies.map((reply, index) => (
            <pre key={index}>{`Turn ${index + 1}: ${reply}`}</pre>
          ))}
        </details>
      )}
    </div>
  )
}

// A chat docked on the right of every page. Root renders it outside the routed page, and the
// conversation and the model live in module stores, so changing pages or collapsing loses nothing.
// It's marked data-agent-hidden: the model plans from the page, never from its own chat.
function AssistantPanel({
  chat = assistantChat,
  model = assistantModel,
  choice = assistantChoice,
}: {
  chat?: Chat
  model?: typeof assistantModel
  choice?: Choice
}) {
  const { messages, busy, open, unread } = useSyncExternalStore(chat.subscribe, chat.getState)
  const modelState = useSyncExternalStore(model.subscribe, model.getState)
  const { model: chosen } = useSyncExternalStore(choice.subscribe, choice.getState)
  const [provider, setProvider] = useState<string | null>(null)
  const [draft, setDraft] = useState("")
  const [problem, setProblem] = useState("")
  const panel = useRef<HTMLElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  // Online leaves the on-device model alone until it's needed, and so does not having chosen.
  useEffect(() => {
    if (chosen === "device") return model.loadWhenIdle()
  }, [model, chosen])

  useEffect(() => {
    if (chosen !== "online" || !open) return
    let live = true
    void providerName().then((name) => live && setProvider(name))
    return () => {
      live = false
    }
  }, [chosen, open])

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    if (!open) launcher.current?.focus()
    // The choice comes first, and its radios are disabled until the server has answered.
    else (input.current ?? panel.current)?.focus()
  }, [open, chosen])

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, open])

  const setOpen = (next: boolean) => {
    moveFocus.current = true
    chat.setOpen(next)
  }

  const submit = () => {
    if (busy || !draft.trim()) return
    if (tooLong(draft)) return setProblem(`That's too long. Keep it to ${COMMAND_MAX} characters.`)
    void chat.send(draft)
    setDraft("")
  }

  if (!open) {
    return (
      <Button
        ref={launcher}
        className="assistant-launcher"
        aria-label={busy ? "Open assistant (working)" : unread ? "Open assistant (new reply)" : "Open assistant"}
        aria-expanded="false"
        aria-controls="assistant-panel"
        data-agent-hidden
        data-busy={busy || undefined}
        data-unread={unread || undefined}
        onClick={() => setOpen(true)}
      >
        <ChatIcon />
      </Button>
    )
  }

  const needle = modelLine(modelState, model.name, model.size)
  // With Online on, the on-device model is only worth a word while it's standing in and not ready.
  const standingIn = modelState.status !== "idle" && modelState.status !== "ready"
  const inUse =
    chosen === "online"
      ? `Using the online model${provider ? ` (${provider})` : ""}.${standingIn ? ` ${needle}` : ""}`
      : `Using the on-device model. ${needle}`

  return (
    <aside
      ref={panel}
      tabIndex={-1}
      id="assistant-panel"
      className="assistant-panel"
      aria-label="Assistant"
      data-agent-hidden
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented) return
        event.preventDefault()
        setOpen(false)
      }}
    >
      <header className="assistant-head">
        <h2>Assistant</h2>
        <Button className="assistant-new" disabled={!messages.length} onClick={() => chat.clear()}>
          New chat
        </Button>
        <Button aria-label="Collapse assistant" aria-expanded="true" aria-controls="assistant-panel" onClick={() => setOpen(false)}>
          <ChevronRightIcon />
        </Button>
      </header>

      {!chosen ? (
        <div className="assistant-first">
          <p>Which model should plan your commands? You can change this in Settings → Assistant.</p>
          <ChooseModel
            choice={choice}
            size={model.size}
            onChosen={() => {
              moveFocus.current = true
            }}
          />
        </div>
      ) : (
        <>
        <div ref={log} className="assistant-log" role="log" aria-label="Conversation" tabIndex={0}>
          {messages.length === 0 ? (
            <div className="assistant-empty muted">
              <p>Tell me what to do, on any page. I'll plan it, then run it on the page for you.</p>
              <p>Try: "make an invoice for Acme, logo design at 5000" or "add a client called Acme".</p>
            </div>
          ) : (
            messages.map((message) =>
              message.role === "user" ? (
                <div key={message.id} className="assistant-msg" data-role="user">
                  <p>{message.text}</p>
                </div>
              ) : (
                <Reply key={message.id} message={message} />
              ),
            )
          )}
        </div>

        <form
          className="assistant-compose"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <Textarea
            ref={input}
            autoResize
            rows={1}
            submitShortcut="enter"
            aria-label="Message the assistant"
            placeholder="Tell the assistant what to do"
            value={draft}
            onValueChange={(value) => {
              setDraft(value)
              setProblem("")
            }}
            onFocus={() => {
              if (chosen === "device") model.load()
            }}
          />
          {busy ? (
            <Button type="button" onClick={() => chat.stop()}>
              Stop
            </Button>
          ) : (
            <Button type="submit" aria-label="Send" disabled={!draft.trim()}>
              <SendIcon />
            </Button>
          )}
        </form>
        <p className="assistant-problem" role="alert">
          {problem}
        </p>
        <p className="assistant-model muted" aria-live="polite">
          {inUse}
        </p>
        </>
      )}
    </aside>
  )
}

export default AssistantPanel
