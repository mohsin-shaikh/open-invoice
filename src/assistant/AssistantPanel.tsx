import { Button } from "@ui-sdk/react/button"
import { Textarea } from "@ui-sdk/react/textarea"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import { ChatIcon, ChevronRightIcon, SendIcon } from "../shared/icons"
import { assistantChat, type AssistantMessage, type Chat } from "./chat"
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

function Reply({ message }: { message: AssistantMessage }) {
  const settled = message.status !== "working"
  const hasDetails = settled && (message.done.length > 0 || message.reason || message.replies.length > 0 || message.cost)
  return (
    <div className="assistant-msg" data-role="assistant" data-status={message.status}>
      <p>{message.text || "Working on it…"}</p>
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
function AssistantPanel({ chat = assistantChat, model = assistantModel }: { chat?: Chat; model?: typeof assistantModel }) {
  const { messages, busy, open, unread } = useSyncExternalStore(chat.subscribe, chat.getState)
  const modelState = useSyncExternalStore(model.subscribe, model.getState)
  const [draft, setDraft] = useState("")
  const input = useRef<HTMLTextAreaElement>(null)
  const launcher = useRef<HTMLButtonElement>(null)
  const log = useRef<HTMLDivElement>(null)
  const moveFocus = useRef(false)

  useEffect(() => model.loadWhenIdle(), [model])

  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    if (open) input.current?.focus()
    else launcher.current?.focus()
  }, [open])

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, open])

  const setOpen = (next: boolean) => {
    moveFocus.current = true
    chat.setOpen(next)
  }

  const submit = () => {
    if (busy || !draft.trim()) return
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

  return (
    <aside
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
          onValueChange={setDraft}
          onFocus={() => model.load()}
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
      <p className="assistant-model muted" aria-live="polite">
        {modelLine(modelState, model.name, model.size)}
      </p>
    </aside>
  )
}

export default AssistantPanel
